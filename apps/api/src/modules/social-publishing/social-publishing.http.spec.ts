import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { ModelProbabilities, SocialConsoleView, SocialVerdictPayload } from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { OWNER_TURN_MS, holdConsoleOwner } from '../../testing/console-owner';
import { CONSOLE_OPTIONS } from '../agents-console/agents-console.controller';
import { consoleTokenText } from '../agents-console/internal/console-rules';
import { PostgresConsoleStore } from '../agents-console/internal/console-store';
import { EvaluationService } from '../forecast/evaluation.service';
import { MODEL_CLIENT, ModelClient } from '../forecast/forecast.service';
import { PostgresEvaluationStore } from '../forecast/internal/evaluation-store';
import { PostgresForecastStore } from '../forecast/internal/forecast-store';
import {
  DEFAULT_IDENTITY_OPTIONS,
  IDENTITY_OPTIONS,
  hashToken,
  newToken,
} from '../identity/identity.service';
import { CaptureMailer, MAILER } from '../identity/internal/mailer';
import { FixturesService } from '../fixtures/fixtures.service';
import { INGESTION_SOURCES } from '../ingestion/internal/sources';
import { NewsHeadlines } from '../news/news-headlines.service';
import { BufferClient } from './internal/buffer-client';
import type { BufferInsights } from './internal/buffer-insights';
import { BufferPublisher } from './internal/buffer-publisher';
import { SOCIAL_SECRET_BOX, SecretBox, credentialAad } from './internal/secret-box';
import { PostgresSocialDayStore } from './internal/social-day-store';
import {
  PostgresSocialPostStore,
  type SocialActor,
  type SocialPostRecord,
} from './internal/social-post-store';
import { SocialPublishingScheduler } from './social-publishing-scheduler.service';
import { SocialPublishingModule } from './social-publishing.module';
import { SOCIAL_INSIGHTS_SOURCE } from './social-insights-source.port';
import { SOCIAL_PUBLISHER } from './social-publisher.port';
import {
  SOCIAL_OPTIONS,
  SocialPublishingService,
  calledFrom,
  consoleAuditRow,
  consolePost,
  goalsOf,
  sitePercent,
} from './social-publishing.service';

const RECOUNT = join(
  __dirname,
  '../../../../../packages/db/migrations/1765906300000_social-clean-run-recount.sql',
);

/**
 * T-1838 against the real schema: the candidate job drafts the three kinds
 * from seeded fixtures, forecasts and evaluations, frozen as built; the gates,
 * the sensitive-topic check (headlines linked by UUID, a failed read), the
 * one-live-row rule, the slots, the automation run and level, and that every
 * change writes its `console_audit` row in its own transaction.
 *
 * The matches are on 2046-06-10 in a competition and season of this run's
 * own, and the job is run "at" 14:00 London that day. Claims take the
 * database's own day (the CHECK reads the claim's clock), so they use slots 3
 * to 5 only, leaving 1 and 2 to `social-post.schema.spec.ts`, which may run
 * beside this file. The automation tests use the `model_verdict` kind; the
 * schema spec uses `result`. Shared rows (`social_automation`,
 * `social_switch`, the console owner) are put back afterwards.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const MODEL = `sp-${RUN}@1.0.0`;
const NOW = new Date('2046-06-10T13:00:00Z'); // 14:00 London
const at = (hhmm: string): string => `2046-06-10T${hhmm}:00Z`;
const RUNS_PROVIDER = 'highlightly';
/** The console's session secret here: T-1836's routes are called with real console sessions. */
const CONSOLE_SECRET = 'social-secret-'.repeat(3);

// The publisher (T-1837) against a stubbed Buffer: no real call, no real key.
const BOX = new SecretBox('social-publishing-spec-secret-'.repeat(2));
const OTHER_BOX = new SecretBox('another-session-secret-for-the-spec-'.repeat(2));
const KEY = `bf-spec-${RUN}-0123456789`;
const ORIGIN = 'https://stadiomind.test';
/** Every request the stubbed Buffer saw. */
const bufferSeen: { operation: string; variables: Record<string, unknown> }[] = [];
const creates = () => bufferSeen.filter((r) => r.operation === 'FmipCreatePost');
const stubBuffer = (async (_url: unknown, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body)) as {
    query: string;
    variables: Record<string, unknown>;
  };
  const operation = /(?:query|mutation)\s+(\w+)/.exec(body.query)?.[1] ?? '?';
  bufferSeen.push({ operation, variables: body.variables });
  const data =
    operation === 'FmipOrganizations'
      ? { account: { organizations: [{ id: 'org-spec' }] } }
      : operation === 'FmipChannels'
        ? {
            channels: [
              {
                id: 'ch-x',
                service: 'twitter',
                isDisconnected: false,
                isLocked: false,
                isQueuePaused: false,
              },
              {
                id: 'ch-ig',
                service: 'instagram',
                isDisconnected: false,
                isLocked: false,
                isQueuePaused: false,
              },
            ],
          }
        : {
            createPost: {
              __typename: 'PostActionSuccess',
              post: { id: `buf-${RUN}-${creates().length}` },
            },
          };
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}) as typeof fetch;

describe('the card fields the job freezes', () => {
  it("takes the model's pick from the stored evaluation, never from the rounded percentages", () => {
    // 39.951 / 40.049 both round to 40.0: the rounded figures would pick home.
    const near = { home: 0.39951, draw: 0.2, away: 0.40049 };
    expect(sitePercent(near)).toEqual({ home: 40, draw: 20, away: 40 });
    // The away side won: the evaluation says right, so the pick is away.
    expect(calledFrom({ probabilities: near, outcome: 'away', correct: true })).toBe('away');
    // The home side won: the evaluation says wrong, and the raw favourite was away.
    expect(calledFrom({ probabilities: near, outcome: 'home', correct: false })).toBe('away');
    expect(
      calledFrom({
        probabilities: { home: 0.2, draw: 0.5, away: 0.3 },
        outcome: 'away',
        correct: false,
      }),
    ).toBe('draw');
  });

  it('gives percentages with one decimal totalling 100.0, as the site shows them', () => {
    expect(sitePercent({ home: 0.1774, draw: 0.2528, away: 0.5698 })).toEqual({
      home: 17.7,
      draw: 25.3,
      away: 57,
    });
    const p = sitePercent({ home: 1 / 3, draw: 1 / 3, away: 1 / 3 });
    expect(Math.round((p.home + p.draw + p.away) * 10)).toBe(1000);
  });

  it('lists the goals only when the events supply every one, with its scorer', () => {
    const goal = (side: 'home' | 'away', player: string | null, minute: number, kind = 'goal') => ({
      kind: kind as 'goal',
      minute,
      added_time: null,
      side,
      player,
    });
    const card = (incidents: unknown[], score: { home: number; away: number }) =>
      ({ scores: { current: score }, incidents }) as unknown as Parameters<typeof goalsOf>[0];
    expect(
      goalsOf(
        card(
          [
            goal('home', 'A. One', 12),
            { ...goal('away', 'B. Two', 50), kind: 'own_goal' },
            { ...goal('home', 'C. Three', 90, 'penalty_goal'), added_time: 3 },
            { ...goal('home', 'D. Four', 120), in_shootout: true },
            { ...goal('away', 'E. Five', 30), kind: 'red_card' },
          ],
          { home: 2, away: 1 },
        ),
      ),
    ).toEqual([
      { side: 'home', player: 'A. One', minute: 12, added: null, kind: 'goal' },
      { side: 'away', player: 'B. Two', minute: 50, added: null, kind: 'own_goal' },
      { side: 'home', player: 'C. Three', minute: 90, added: 3, kind: 'penalty' },
    ]);
    // One goal missing, or one without its scorer: no list at all.
    expect(goalsOf(card([goal('home', 'A. One', 12)], { home: 2, away: 0 }))).toBeNull();
    expect(goalsOf(card([goal('home', null, 12)], { home: 1, away: 0 }))).toBeNull();
  });
});

describe("the console tab's answer (T-1836)", () => {
  it("shows a post's text, card and decisions, never its stored inputs or the publisher's reference", () => {
    const at = new Date('2026-11-16T10:00:00Z');
    const row = {
      id: 'p1',
      fixture_id: 'f1',
      kind: 'result',
      network: 'x',
      state: 'published',
      origin: 'template',
      template_version: 'result@1',
      body: 'Full time: A 1-0 B',
      payload: { kind: 'result' },
      inputs: { fixture: { round: 'Regular Season - 11' } },
      gates: { checked_at: at.toISOString(), passed: false, failed: ['freshness'] },
      forecast_id: null,
      model_version: null,
      sensitive: true,
      sensitive_reason: 'betting',
      edited_from: null,
      expires_at: at,
      approved_by: 'u1',
      approved_by_name: 'maryam',
      approved_at: at,
      decided_by: null,
      decided_by_name: null,
      decided_at: null,
      decided_reason: null,
      post_day: '2026-11-16',
      slot: 2,
      claimed_at: at,
      provider_ref: 'buf-secret-ref',
      published_at: at,
      last_error: null,
      created_at: at,
      updated_at: at,
    } as unknown as Parameters<typeof consolePost>[0];
    const shown = consolePost(row);
    expect(shown).toMatchObject({
      id: 'p1',
      body: 'Full time: A 1-0 B',
      failed_gates: ['freshness'],
      sensitive: 'betting',
      approved_by: 'maryam',
      slot: 2,
    });
    const text = JSON.stringify(shown);
    expect(text).not.toContain('Regular Season');
    expect(text).not.toContain('buf-secret-ref');
    expect(text).not.toContain('"inputs"');
  });

  it("keeps an audit row's plain previous fields and drops nested or secret ones", () => {
    const base = {
      created_at: new Date('2026-11-16T10:00:00Z'),
      actor_name: 'maryam',
      action: 'social.approve',
      target_type: 'social_post',
      target_id: 'p1',
      reason: 'ok',
    };
    expect(
      consoleAuditRow({
        ...base,
        previous: {
          state: 'pending_approval',
          clean_run: 3,
          gates: { failed: [] },
          ciphertext: 'x',
        },
      }).previous,
    ).toEqual({ state: 'pending_approval', clean_run: 3 });
    expect(consoleAuditRow({ ...base, previous: 'set on 2026 by maryam' })).toMatchObject({
      target: 'social_post:p1',
      previous: { value: 'set on 2026 by maryam' },
    });
    expect(consoleAuditRow({ ...base, previous: null }).previous).toBeNull();
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'social posts: store, service and candidate job',
  () => {
    let moduleRef: TestingModule;
    let pool: Pool;
    let social: SocialPublishingService;
    let headlines: NewsHeadlines;
    let previousOwner: string | null = null;
    const competition = randomUUID();
    const season = randomUUID();
    const [ash, brook, calder, dun] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const f = {
      forecast: randomUUID(),
      noForecast: randomUUID(),
      finished: randomUUID(),
      late: randomUUID(),
      postponed: randomUUID(),
      sensitive: randomUUID(),
      byFixture: randomUUID(),
      unreadable: randomUUID(),
    };
    const fixtures = Object.values(f);
    const owner: SocialActor = { id: randomUUID(), name: `so_${RUN}` };
    const teammate: SocialActor = { id: randomUUID(), name: `st_${RUN}` };
    let source = '';
    const stories: string[] = [];
    const runs: string[] = [];

    /** A `fixtures` ingestion run of this file's provider, finished at `finished`. */
    async function fixturesRun(
      status: 'succeeded' | 'partial' | 'failed',
      finished: string,
      scope: string | null,
      note = 'scripted',
    ): Promise<void> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO ingest_run (provider, job, scope, status, started_at, finished_at, error)
         VALUES ($1, 'fixtures', $2, $3, $4::timestamptz - interval '2 minutes', $4,
                 CASE WHEN $3 = 'succeeded' THEN NULL ELSE $5 END) RETURNING id`,
        [RUNS_PROVIDER, scope, status, finished, note],
      );
      runs.push(rows[0]!.id);
    }
    const clearRuns = async (): Promise<void> => {
      await pool.query(`DELETE FROM ingest_run WHERE id = ANY($1::uuid[])`, [runs]);
    };
    let started = '';
    let automationBefore: Record<string, unknown>[] = [];
    let switchBefore: Record<string, unknown> = {};
    let generationBefore: Record<string, unknown> = {};
    let credentialBefore: Record<string, unknown>[] = [];
    let statesBefore: Record<string, unknown>[] = [];

    const posts = async (fixture: string): Promise<SocialPostRecord[]> => {
      const { rows } = await pool.query<SocialPostRecord>(
        `SELECT *, post_day::text AS post_day FROM social_post WHERE fixture_id = $1 ORDER BY created_at, network`,
        [fixture],
      );
      return rows;
    };
    const live = async (fixture: string, kind: string, network: string) =>
      (await posts(fixture)).find(
        (p) =>
          p.kind === kind &&
          p.network === network &&
          !['rejected', 'expired', 'superseded'].includes(p.state),
      )!;
    const audits = async (target: string) => {
      const { rows } = await pool.query<{
        actor_id: string | null;
        actor_name: string;
        action: string;
        reason: string;
        previous: Record<string, unknown> | null;
        next: Record<string, unknown> | null;
        created_at: Date;
      }>(
        `SELECT actor_id, actor_name, action, reason, previous, next, created_at
           FROM console_audit WHERE target_id = $1 ORDER BY created_at, id`,
        [target],
      );
      return rows;
    };
    const verdictRun = async (): Promise<{ level: string; clean_run: number }> =>
      (
        await pool.query<{ level: string; clean_run: number }>(
          `SELECT level, clean_run FROM social_automation WHERE kind = 'model_verdict'`,
        )
      ).rows[0]!;
    const setVerdictRun = (run: number) =>
      pool.query(`UPDATE social_automation SET clean_run = $1 WHERE kind = 'model_verdict'`, [run]);

    async function fixture(
      id: string,
      status: string,
      kickoff: string,
      updated: string,
      teams: [string, string],
      score: [number, number] | null,
    ): Promise<void> {
      await pool.query(
        `INSERT INTO fixture (id, season_id, round, kickoff_at, status, updated_at)
         VALUES ($1, $2, 'Social test', $3, $4, $5)`,
        [id, season, kickoff, status, updated],
      );
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
        [id, teams[0], teams[1]],
      );
      if (score !== null) {
        await pool.query(
          `INSERT INTO fixture_score (fixture_id, kind, home, away, updated_at)
           VALUES ($1, 'current', $2, $3, $4), ($1, 'full_time', $2, $3, $4)`,
          [id, score[0], score[1], updated],
        );
      }
    }

    async function forecast(
      id: string,
      kickoff: string,
      computed: string,
      p: ModelProbabilities,
      teams: [string, string] = [ash, brook],
    ): Promise<void> {
      await new PostgresForecastStore(pool).record({
        fixtureId: id,
        kind: 'early',
        role: 'published',
        modelId: MODEL,
        request: {
          fixture_id: id,
          home_team_id: teams[0],
          away_team_id: teams[1],
          division: 'E0',
          kickoff_at: kickoff,
        },
        computedAt: new Date(computed),
        available: {
          probabilities: p,
          expectedGoals: { home: 1.4, away: 1.1 },
          mostLikely: [{ home: 1, away: 0, probability: 0.12 }],
          leadingFactors: [],
          inputs: {
            model_version: MODEL,
            fit_date: '2046-06-01',
            matches_used: 100,
            elo_used: true,
            history_from: '2043-06-01',
            data_completeness: 'available',
          },
        },
        unavailable: null,
      });
    }

    async function headline(text: string, link: { type: string; id: string }): Promise<void> {
      const story = await pool.query<{ id: string }>(
        `INSERT INTO story DEFAULT VALUES RETURNING id`,
      );
      stories.push(story.rows[0]!.id);
      const article = await pool.query<{ id: string }>(
        `INSERT INTO article (source_id, story_id, external_id, url) VALUES ($1, $2, $3, $4) RETURNING id`,
        [source, story.rows[0]!.id, `${text}-${RUN}`, `https://scripted.test/${stories.length}`],
      );
      await pool.query(
        `INSERT INTO article_version (article_id, language, version_number, headline, published_at)
         VALUES ($1, 'en', 1, $2, $3)`,
        [article.rows[0]!.id, text, at('03:00')],
      );
      await pool.query(
        `INSERT INTO article_entity (article_id, entity_type, entity_id) VALUES ($1, $2, $3)`,
        [article.rows[0]!.id, link.type, link.id],
      );
    }

    // The owner is one account at a time, and another file names its own (T-2419).
    // Set first, so that it is given back after everything else is put back.
    let giveBackOwner: (() => Promise<void>) | undefined;
    const ownerPool = new Pool({ connectionString: DATABASE_URL });
    beforeAll(async () => {
      giveBackOwner = await holdConsoleOwner(ownerPool);
    }, OWNER_TURN_MS);
    afterAll(async () => {
      await giveBackOwner?.();
      await ownerPool.end();
    });

    beforeAll(async () => {
      moduleRef = await Test.createTestingModule({
        imports: [DatabaseModule, SocialPublishingModule],
      })
        .overrideProvider(MAILER)
        .useValue(new CaptureMailer())
        .overrideProvider(IDENTITY_OPTIONS)
        .useValue({
          ...DEFAULT_IDENTITY_OPTIONS,
          sessionSecret: 'test-secret-'.repeat(4),
          webBaseUrl: 'http://web.test',
          cookieSecure: false,
        })
        .overrideProvider(CONSOLE_OPTIONS)
        .useValue({ secret: CONSOLE_SECRET, cookieSecure: false })
        .overrideProvider(MODEL_CLIENT)
        .useValue(
          new ModelClient({
            baseUrl: 'http://model.test',
            fetchImpl: () => Promise.reject(new Error('unused')),
          }),
        )
        .overrideProvider(SOCIAL_OPTIONS)
        // Seven of the day's eight matches can be posted (one is postponed): the shortlist
        // (T-2125) holds all seven only because the postponed one takes no place.
        .useValue({ origin: ORIGIN, shortlist: 7 })
        .overrideProvider(SOCIAL_SECRET_BOX)
        .useValue(BOX)
        // What is sent and what is read both ask through this one: nothing here reaches Buffer.
        .overrideProvider(BufferClient)
        .useFactory({
          factory: (store: PostgresSocialPostStore) =>
            new BufferClient(store, BOX, stubBuffer, { minGapMs: 0 }),
          inject: [PostgresSocialPostStore],
        })
        // The fixtures job's runs are read as this provider's, which no other spec's
        // fixtures runs use; this file's runs finish in 2046, after anything real.
        .overrideProvider(INGESTION_SOURCES)
        .useValue({ kind: 'live', reason: null, forJob: () => ({ provider: RUNS_PROVIDER }) })
        .compile();
      await moduleRef.init();
      social = moduleRef.get(SocialPublishingService);
      headlines = moduleRef.get(NewsHeadlines);
      pool = new Pool({ connectionString: DATABASE_URL });
      started = (await pool.query<{ now: string }>(`SELECT now()::text AS now`)).rows[0]!.now;
      automationBefore = (await pool.query(`SELECT * FROM social_automation`)).rows;
      switchBefore = (await pool.query(`SELECT * FROM social_switch`)).rows[0];
      generationBefore = (await pool.query(`SELECT * FROM social_generation`)).rows[0];
      credentialBefore = (await pool.query(`SELECT * FROM social_credential`)).rows;
      statesBefore = (await pool.query(`SELECT * FROM social_network_state`)).rows;
      await pool.query(`DELETE FROM social_network_state`);
      // The fixtures list read in full an hour before "now": forecast posts are fresh.
      await fixturesRun('succeeded', at('12:00'), null);

      await pool.query(
        `INSERT INTO console_user (id, username, display_name, password_hash) VALUES
         ($1, $3, 'Owner', 'h'), ($2, $4, 'Teammate', 'h')`,
        [owner.id, teammate.id, owner.name, teammate.name],
      );
      const before = await pool.query<{ id: string }>(`SELECT id FROM console_user WHERE owner`);
      previousOwner = before.rows[0]?.id ?? null;
      await pool.query(`UPDATE console_user SET owner = false WHERE owner`);
      await pool.query(`UPDATE console_user SET owner = true WHERE id = $1`, [owner.id]);

      await pool.query(
        `INSERT INTO competition (id, country_id, name, kind, scope, gender)
         VALUES ($1, NULL, $2, 'league', 'international', 'men')`,
        [competition, `Social League ${RUN}`],
      );
      await pool.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
         VALUES ($1, $2, '2045/46', DATE '2045-08-01', DATE '2046-07-31', false)`,
        [season, competition],
      );
      await pool.query(
        `INSERT INTO coverage_profile (season_id, module, state, provider, note)
         VALUES ($1, 'scores', 'available', 'api_football', 'social posts test')`,
        [season],
      );
      await pool.query(
        `INSERT INTO team (id, name, short_name, code, kind, gender) VALUES
         ($1, $5, 'Ashvale', NULL, 'club', 'men'), ($2, $6, 'Brookmoor', NULL, 'club', 'men'),
         ($3, $7, 'Calderford', NULL, 'club', 'men'), ($4, $8, 'Dunmere', NULL, 'club', 'men')`,
        [
          ash,
          brook,
          calder,
          dun,
          `Ashvale ${RUN}`,
          `Brookmoor ${RUN}`,
          `Calderford ${RUN}`,
          `Dunmere ${RUN}`,
        ],
      );
      // T-2140: one club has a colour (an editor's), the others none.
      await pool.query(
        `UPDATE team SET colour = '#7a263a', colour_source = 'editor' WHERE id = $1`,
        [ash],
      );

      // The feed says Calderford; the site's English pages have a name of their own for it (T-2397).
      await pool.query(
        `INSERT INTO entity_alias (entity_type, entity_id, alias, kind, language, source)
         VALUES ('team', $1, $2, 'name', 'en', 'test')`,
        [calder, `Calder Town ${RUN}`],
      );
      const AB: [string, string] = [ash, brook];
      await fixture(f.forecast, 'scheduled', at('18:00'), at('12:00'), AB, null);
      await fixture(f.noForecast, 'scheduled', at('18:30'), at('12:00'), AB, null);
      await fixture(f.finished, 'finished', at('09:00'), at('11:30'), AB, [2, 1]);
      await fixture(f.late, 'finished', at('09:30'), at('11:30'), AB, [1, 0]);
      await fixture(f.postponed, 'postponed', at('15:00'), at('12:00'), AB, null);
      await fixture(f.sensitive, 'finished', at('08:00'), at('11:00'), [calder, dun], [0, 0]);
      await fixture(f.byFixture, 'finished', at('08:15'), at('11:00'), AB, [3, 1]);
      await fixture(f.unreadable, 'finished', at('08:30'), at('11:00'), AB, [3, 3]);

      const P = { home: 0.554, draw: 0.247, away: 0.199 };
      await forecast(f.forecast, at('18:00'), at('11:00'), { home: 0.4, draw: 0.3, away: 0.3 });
      await forecast(f.finished, at('09:00'), at('08:00'), P);
      await forecast(f.late, at('09:30'), at('08:00'), P);
      await forecast(f.postponed, at('15:00'), at('11:00'), P);
      await forecast(f.sensitive, at('08:00'), at('07:00'), P, [calder, dun]);
      const evaluations = new EvaluationService(new PostgresEvaluationStore(pool));
      await evaluations.evaluateFixture(f.finished);
      await evaluations.evaluateFixture(f.sensitive);

      const src = await pool.query<{ id: string }>(
        `INSERT INTO news_source (name, homepage_url, feed_url, kind, rights, language)
         VALUES ($1, 'https://scripted.test', $2, 'rss', 'headline', 'en') RETURNING id`,
        [`Social ${RUN}`, `https://scripted.test/social-${RUN}.xml`],
      );
      source = src.rows[0]!.id;
      // A death linked to one team; an arrest linked to one match; a football idiom about another team.
      await headline(`Dunmere ${RUN} mourns former captain who dies aged 54`, {
        type: 'team',
        id: dun,
      });
      await headline(`Three arrested after crowd trouble`, { type: 'fixture', id: f.byFixture });
      await headline(`Ashvale ${RUN} crash out of the cup`, { type: 'team', id: ash });
    });

    afterAll(async () => {
      if (pool === undefined) return;
      const targets = await pool.query<{ id: string }>(
        `SELECT id::text FROM social_post WHERE fixture_id = ANY($1::uuid[])`,
        [fixtures],
      );
      await withTriggersOff(pool, async (c) => {
        // The job's lowerings of the verdict kind during this run have no actor id to find them by.
        await c.query(
          `DELETE FROM console_audit
            WHERE target_id = ANY($1::text[]) OR actor_id = ANY($2::uuid[])
               OR (target_type = 'social_automation' AND target_id = 'model_verdict'
                   AND actor_name = 'automation' AND created_at >= $3::timestamptz)`,
          [targets.rows.map((r) => r.id), [owner.id, teammate.id], started],
        );
        await c.query(
          `DELETE FROM social_post_lookup WHERE post_id IN
             (SELECT id FROM social_post WHERE fixture_id = ANY($1::uuid[]))`,
          [fixtures],
        );
        await c.query(`DELETE FROM social_post WHERE fixture_id = ANY($1::uuid[])`, [fixtures]);
        // The shared rows as they were before this file.
        for (const row of automationBefore) {
          await c.query(
            `UPDATE social_automation
                SET level = $2, clean_run = $3, level_changed_at = $4, level_changed_by = $5,
                    level_changed_by_name = $6, level_reason = $7
              WHERE kind = $1`,
            [
              row.kind,
              row.level,
              row.clean_run,
              row.level_changed_at,
              row.level_changed_by,
              row.level_changed_by_name,
              row.level_reason,
            ],
          );
        }
        await c.query(
          `UPDATE social_switch SET stopped = $1, changed_at = $2, changed_by = $3, changed_by_name = $4, reason = $5`,
          [
            switchBefore.stopped,
            switchBefore.changed_at,
            switchBefore.changed_by,
            switchBefore.changed_by_name,
            switchBefore.reason,
          ],
        );
        await c.query(`DELETE FROM social_generation_match WHERE fixture_id = ANY($1::uuid[])`, [
          fixtures,
        ]);
        await c.query(
          `UPDATE social_generation
              SET clips_on = $1, cards_on = $2, pairs_off = $3,
                  changed_at = $4, changed_by = $5, changed_by_name = $6, reason = $7`,
          [
            generationBefore.clips_on,
            generationBefore.cards_on,
            generationBefore.pairs_off,
            generationBefore.changed_at,
            generationBefore.changed_by,
            generationBefore.changed_by_name,
            generationBefore.reason,
          ],
        );
        // The day's limits as the migration seeds them, and the networks as they were (T-2276).
        await c.query(
          `UPDATE social_daily_limit
              SET daily_limit = CASE network WHEN 'x' THEN 4 ELSE 2 END,
                  changed_at = NULL, changed_by = NULL, changed_by_name = NULL, reason = NULL`,
        );
        await c.query(`DELETE FROM social_network_state`);
        for (const row of statesBefore) {
          await c.query(
            `INSERT INTO social_network_state (network, reason, since, checked_at)
             VALUES ($1, $2, $3, $4)`,
            [row.network, row.reason, row.since, row.checked_at],
          );
        }
        // The publisher's key as it was before this file (none, on a test database).
        await c.query(`DELETE FROM social_credential`);
        for (const row of credentialBefore) {
          await c.query(
            `INSERT INTO social_credential (id, provider, ciphertext, iv, tag, set_at, set_by, set_by_name)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              row.id,
              row.provider,
              row.ciphertext,
              row.iv,
              row.tag,
              row.set_at,
              row.set_by,
              row.set_by_name,
            ],
          );
        }
        for (const id of fixtures) {
          await c.query(`DELETE FROM evaluation WHERE fixture_id = $1`, [id]);
          await c.query(`DELETE FROM forecast WHERE fixture_id = $1`, [id]);
          await c.query(`DELETE FROM input_snapshot WHERE fixture_id = $1`, [id]);
        }
        await c.query(`DELETE FROM model_version WHERE model_id = $1`, [MODEL]);
      });
      await pool.query(`DELETE FROM ingest_run WHERE id = ANY($1::uuid[])`, [runs]);
      await pool.query(`DELETE FROM news_source WHERE id = $1`, [source]);
      if (stories.length > 0) {
        await pool.query(`DELETE FROM story WHERE id = ANY($1::uuid[])`, [stories]);
      }
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures]);
      await pool.query(`DELETE FROM entity_alias WHERE entity_id = $1`, [calder]);
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [[ash, brook, calder, dun]]);
      await pool.query(`DELETE FROM season WHERE id = $1`, [season]);
      await pool.query(`DELETE FROM competition WHERE id = $1`, [competition]);
      await pool.query(`UPDATE console_user SET owner = false WHERE id = $1`, [owner.id]);
      if (previousOwner !== null) {
        await pool.query(`UPDATE console_user SET owner = true WHERE id = $1`, [previousOwner]);
      }
      await pool.query(`DELETE FROM console_user WHERE id = ANY($1::uuid[])`, [
        [owner.id, teammate.id],
      ]);
      await pool.end();
      await moduleRef.close();
    });

    it('posts and reads through one client: one queue and one pause for the account (T-2330)', () => {
      const client = moduleRef.get(BufferClient);
      expect(moduleRef.get<BufferPublisher>(SOCIAL_PUBLISHER)['client']).toBe(client);
      expect(moduleRef.get<BufferInsights>(SOCIAL_INSIGHTS_SOURCE)['client']).toBe(client);
    });

    it('drafts each kind from our own data, frozen as built, and nothing a gate refuses', async () => {
      const spy = vi.spyOn(headlines, 'recent');
      spy.mockImplementation(async (ids, since) => {
        if (ids.includes(f.unreadable)) throw new Error('news store down');
        return NewsHeadlines.prototype.recent.call(headlines, ids, since);
      });
      const report = await social.draftCandidates(NOW);
      spy.mockRestore();

      // The forecast: one post a network, the model named with its version, link only on X.
      const [fx, fi] = [
        await live(f.forecast, 'forecast_pre_match', 'x'),
        await live(f.forecast, 'forecast_pre_match', 'instagram'),
      ];
      const version = (
        await pool.query<{ id: string }>(`SELECT id FROM forecast WHERE fixture_id = $1`, [
          f.forecast,
        ])
      ).rows[0]!.id;
      expect(fx).toMatchObject({
        state: 'pending_approval',
        origin: 'template',
        template_version: 'forecast_pre_match@2',
        forecast_id: version,
        model_version: MODEL,
        sensitive: false,
      });
      expect(fx.payload).toMatchObject({
        kind: 'forecast_pre_match',
        model: { name: 'The Stadiomind model', version: MODEL, forecast_id: version },
        percent: { home: 40, draw: 30, away: 30 },
        // Never the provider's raw round (the contract, after PR #894): left out.
        round: null,
        // The club's own colour frozen with the post (T-2140); none held is null, never a guess.
        home: {
          id: ash,
          name: `Ashvale ${RUN}`,
          short_name: 'Ashvale',
          code: null,
          colour: '#7a263a',
        },
        away: { colour: null },
      });
      expect(fx.body).toContain(`https://stadiomind.test/en/match/${f.forecast}`);
      expect(fi.body).not.toContain('https://');
      expect(fx.gates).toMatchObject({ passed: true, failed: [] });
      expect(fx.inputs).toMatchObject({
        // The freshness as checked: when the fixtures list was last read in full.
        fixture: {
          status: 'scheduled',
          coverage: 'available',
          list_read_at: new Date(at('12:00')).toISOString(),
        },
        forecast: { id: version, version: MODEL, status: 'available' },
      });
      // A forecast is valid until kick-off.
      expect(fx.expires_at.toISOString()).toBe(new Date(at('18:00')).toISOString());

      // The verdict: the stored evaluation's own `correct`, the 90-minute score it judged.
      const verdict = await live(f.finished, 'model_verdict', 'x');
      const evaluation = (
        await pool.query<{ forecast_id: string; correct: boolean }>(
          `SELECT forecast_id, correct FROM evaluation WHERE fixture_id = $1`,
          [f.finished],
        )
      ).rows[0]!;
      expect(verdict.forecast_id).toBe(evaluation.forecast_id);
      expect(verdict.payload as SocialVerdictPayload).toMatchObject({
        score: { home: 2, away: 1 },
        after_extra_time: false,
        called: 'home',
        called_percent: 55.4,
        percent: { home: 55.4, draw: 24.7, away: 19.9 },
        correct: evaluation.correct,
      });
      expect(verdict.body).toContain('Yes: it got this one right.');
      // The result: no forecast, no model.
      const result = await live(f.finished, 'result', 'instagram');
      expect(result).toMatchObject({
        forecast_id: null,
        model_version: null,
        template_version: 'result@2',
      });
      expect(result.body).toContain(`Full time: Ashvale ${RUN} 2–1 Brookmoor ${RUN}`);
      // No goal events were stored: no scorers rather than some (rule 3).
      expect(result.payload).toMatchObject({ half_time: null, goals: null });
      // Valid until 16:30 London the day after it was drafted.
      expect(result.expires_at.toISOString()).toBe('2046-06-11T15:30:00.000Z');

      // No forecast post without an available forecast; no verdict without a stored evaluation;
      // nothing for a postponed match.
      expect(await posts(f.noForecast)).toEqual([]);
      expect((await posts(f.late)).map((p) => p.kind)).toEqual(['result', 'result']);
      expect(await posts(f.postponed)).toEqual([]);
      expect(report.skipped).toEqual(
        expect.arrayContaining([
          { fixture_id: f.noForecast, kind: 'forecast_pre_match', reason: 'gates:forecast_shown' },
          { fixture_id: f.late, kind: 'model_verdict', reason: 'gates:evaluation_stored' },
        ]),
      );

      // Sensitive: a headline linked to a team, one linked to the match, and an unreadable read.
      for (const p of await posts(f.sensitive)) {
        expect(p).toMatchObject({
          sensitive: true,
          sensitive_reason: 'death',
          state: 'pending_approval',
        });
      }
      for (const p of await posts(f.byFixture)) expect(p.sensitive_reason).toBe('violence');
      for (const p of await posts(f.unreadable)) {
        expect(p.sensitive_reason).toBe('headlines_unreadable');
      }
      // "crash out" is football, not an accident.
      expect((await posts(f.finished)).every((p) => !p.sensitive)).toBe(true);
      // Nothing was the job's to approve: every kind is at `approval`.
      expect(report.automatic).toBe(0);
      expect(report.drafted).toBe(2 + 4 + 2 + 4 + 2 + 2);
      expect(report.not_shortlisted).toBe(0);
    });

    it('names a club as the match page does, on the card and in the words (T-2397)', async () => {
      const drafted = await posts(f.sensitive);
      expect(drafted.length).toBeGreaterThan(0);
      for (const p of drafted) {
        expect(p.payload).toMatchObject({
          home: { id: calder, name: `Calder Town ${RUN}` },
          away: { id: dun, name: `Dunmere ${RUN}` },
        });
        expect(p.body).toContain(`Calder Town ${RUN}`);
        expect(p.body).not.toContain('Calderford');
      }
    });

    it("takes the feed's spelling of a match's names out of a headline too (T-2397)", async () => {
      const own = (await social['candidates'](NOW)).find((c) => c.card.id === f.sensitive)!;
      // The short name as well, which a card given another name no longer has.
      expect(own.card.home.short_name ?? null).toBeNull();
      expect(own.feedNames).toEqual(
        expect.arrayContaining([`Calderford ${RUN}`, 'Calderford', `Dunmere ${RUN}`]),
      );
      const spy = vi.spyOn(headlines, 'recent').mockResolvedValue(['Military Stars win again']);
      try {
        expect(await social['sensitivityOf'](own, NOW)).toBe('politics');
        expect(
          await social['sensitivityOf']({ card: own.card, feedNames: ['Military Stars'] }, NOW),
        ).toBeNull();
      } finally {
        spy.mockRestore();
      }
    });

    it('drafts once: a second run, and a second live row by hand, are refused', async () => {
      const again = await social.draftCandidates(NOW);
      expect(again.drafted).toBe(0);
      expect(again.existing).toBe(16);
      const standing = await live(f.finished, 'result', 'x');
      await expect(
        pool.query(
          `INSERT INTO social_post (fixture_id, kind, network, template_version, body, payload, inputs, gates, expires_at)
           SELECT fixture_id, kind, network, template_version, body, payload, inputs, gates, expires_at
             FROM social_post WHERE id = $1`,
          [standing.id],
        ),
      ).rejects.toThrow(/social_post_one_live/);
    });

    it('audits every change in its own transaction, and a refused change writes nothing', async () => {
      const post = await live(f.finished, 'result', 'x');
      // A rejection without a reason: refused, no audit row, the post unchanged.
      expect(await social.reject(post.id, teammate, '  ')).toEqual({
        ok: false,
        refusal: 'reason_required',
      });
      expect(await audits(post.id)).toEqual([]);
      expect((await social.get(post.id))!.state).toBe('pending_approval');

      expect(await social.approve(post.id, teammate, NOW)).toEqual({ ok: true, value: null });
      const [approval] = await audits(post.id);
      expect(approval).toMatchObject({
        actor_id: teammate.id,
        actor_name: teammate.name,
        action: 'social.approve',
        previous: { state: 'pending_approval' },
        next: { state: 'approved' },
      });
      expect(approval!.reason).not.toBe('');
      // Approving twice: refused, and still one row.
      expect(await social.approve(post.id, owner, NOW)).toMatchObject({
        ok: false,
        refusal: 'not_waiting',
      });
      expect(await audits(post.id)).toHaveLength(1);

      // A gate that fails now names itself: the forecast match has not finished, so its
      // forecast post's gates are checked at a time after kick-off.
      const forecastPost = await live(f.forecast, 'forecast_pre_match', 'instagram');
      expect(await social.approve(forecastPost.id, owner, new Date(at('18:30')))).toMatchObject({
        ok: false,
        refusal: 'gates_failed',
        gates: ['fixture_status', 'freshness'],
      });
      expect(await audits(forecastPost.id)).toEqual([]);
    });

    it('takes a slot once: a race for one slot, a taken slot and a sixth slot are refused', async () => {
      const a = await live(f.finished, 'result', 'x'); // approved above
      const b = await live(f.byFixture, 'result', 'x');
      expect((await social.approve(b.id, owner, NOW)).ok).toBe(true);

      const raced = await Promise.all([social.claim(a.id, 3), social.claim(b.id, 3)]);
      expect(raced.filter((r) => r.ok)).toHaveLength(1);
      expect(raced.filter((r) => !r.ok)).toEqual([{ ok: false, refusal: 'slot_taken' }]);
      const loser = raced[0]!.ok ? b : a;
      const winner = raced[0]!.ok ? a : b;
      // The loser stays approved, with no audit row of a claim.
      expect((await social.get(loser.id))!.state).toBe('approved');
      expect((await audits(loser.id)).map((r) => r.action)).toEqual(['social.approve']);
      // The same post is never claimed twice.
      expect(await social.claim(winner.id, 4)).toEqual({ ok: false, refusal: 'not_claimable' });
      // A sixth slot does not exist.
      expect(await social.claim(loser.id, 6)).toEqual({ ok: false, refusal: 'no_such_slot' });
      const claimed = await social.get(winner.id);
      expect(claimed).toMatchObject({ state: 'publishing', slot: 3 });
      expect(claimed!.post_day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect((await audits(winner.id)).at(-1)).toMatchObject({
        actor_id: null,
        actor_name: 'automation',
        action: 'social.claim',
        previous: { state: 'approved' },
      });
      expect(
        (await social.finish(winner.id, { state: 'published', providerRef: `ref-${RUN}-1` })).ok,
      ).toBe(true);
    });

    it('counts clean posts to 14 (eligible, not automatic); an edit, a rejection or an error resets the run', async () => {
      const x = await live(f.finished, 'model_verdict', 'x');
      expect((await social.approve(x.id, owner, NOW)).ok).toBe(true);
      await setVerdictRun(13);
      expect((await social.claim(x.id, 4)).ok).toBe(true);
      expect(
        (await social.finish(x.id, { state: 'published', providerRef: `ref-${RUN}-2` })).ok,
      ).toBe(true);
      expect(await verdictRun()).toEqual({ level: 'approval', clean_run: 14 });
      expect((await social.automation()).find((a) => a.kind === 'model_verdict')).toMatchObject({
        level: 'approval',
        clean_run: 14,
        eligible: true,
      });

      // A rejection resets it.
      const sens = await live(f.sensitive, 'model_verdict', 'x');
      expect((await social.reject(sens.id, teammate, 'not today')).ok).toBe(true);
      expect((await verdictRun()).clean_run).toBe(0);
      // The rejection's audit row keeps the run it reset (rule 10: the previous value).
      expect((await audits(sens.id)).at(-1)).toMatchObject({
        action: 'social.reject',
        previous: { state: 'pending_approval', clean_run: 14 },
        next: { state: 'rejected', clean_run: 0 },
      });

      // A person edits the caption only: a changed figure, the model's line, the verdict,
      // a new figure, another product, a sensitive word or blank text are refused, writing nothing.
      await setVerdictRun(5);
      const ig = await live(f.finished, 'model_verdict', 'instagram');
      const swap = (from: string, to: string) => ig.body.replace(from, to);
      for (const [body, refusal] of [
        [swap('55.4%', '75.4%'), 'figures_changed'],
        [swap(MODEL, 'sp-other@9.9.9'), 'figures_changed'],
        [swap('Yes: it got this one right.', 'No: it got this one wrong.'), 'figures_changed'],
        [`${ig.body}\nOur tipsters say 3-0 next time`, 'figures_changed'],
        [`${ig.body}\nThe founder agrees.`, 'other_product'],
        [`${ig.body}\nA minute's silence before kick-off.`, 'sensitive_text'],
        ['   ', 'text_blank'],
        [`${ig.body}\n${'x'.repeat(2200)}`, 'too_long'],
      ] as const) {
        expect(await social.edit(ig.id, owner, body, 'wording')).toEqual({ ok: false, refusal });
      }
      expect(await audits(ig.id)).toEqual([]);
      expect((await verdictRun()).clean_run).toBe(5);

      // An edit of the words resets the run: the old row rejected ("edited: ..."), a new
      // one waiting with the same card, naming the old.
      const words = swap('Did the model get it right?', 'So, did the model call it?');
      const edited = await social.edit(ig.id, owner, words, 'wording');
      expect(edited.ok).toBe(true);
      expect((await verdictRun()).clean_run).toBe(0);
      const old = (await social.get(ig.id))!;
      expect(old).toMatchObject({ state: 'rejected', decided_reason: 'edited: wording' });
      const fresh = (await social.get(edited.ok ? edited.value : ''))!;
      expect(fresh).toMatchObject({
        state: 'pending_approval',
        edited_from: ig.id,
        forecast_id: ig.forecast_id,
        model_version: ig.model_version,
        body: words,
      });
      expect(fresh.payload).toEqual(ig.payload);
      expect(await audits(ig.id)).toMatchObject([
        {
          action: 'social.edit',
          previous: { clean_run: 5 },
          next: { id: fresh.id, body: words, clean_run: 0 },
        },
      ]);

      // T-2109: the person who edited the caption does not approve it; the other does.
      expect(await social.approve(fresh.id, owner, NOW)).toEqual({
        ok: false,
        refusal: 'second_person_required',
      });
      expect((await social.get(fresh.id))!.state).toBe('pending_approval');

      // A publishing error resets it: refused gives the slot back.
      await setVerdictRun(5);
      expect((await social.approve(fresh.id, teammate, NOW)).ok).toBe(true);
      expect((await social.claim(fresh.id, 5)).ok).toBe(true);
      expect((await social.finish(fresh.id, { state: 'refused', error: '400 rejected' })).ok).toBe(
        true,
      );
      expect((await verdictRun()).clean_run).toBe(0);
      expect(await social.get(fresh.id)).toMatchObject({
        state: 'refused',
        slot: null,
        post_day: null,
      });
    });

    it('lets only the owner change a level, raising from 14 with a reason of its own; a second owner is refused', async () => {
      await setVerdictRun(13);
      expect(await social.setLevel(teammate, 'model_verdict', 'automatic', 'go')).toEqual({
        ok: false,
        refusal: 'not_owner',
      });
      expect(await social.setLevel(owner, 'model_verdict', 'automatic', 'go')).toEqual({
        ok: false,
        refusal: 'not_eligible',
      });
      // The database refuses the same raise by itself.
      await expect(
        pool.query(
          `UPDATE social_automation SET level = 'automatic', level_changed_at = now(), level_changed_by = $1,
                  level_changed_by_name = 'x', level_reason = 'by hand' WHERE kind = 'model_verdict'`,
          [owner.id],
        ),
      ).rejects.toThrow(/14 clean posts/);
      await expect(
        pool.query(`UPDATE console_user SET owner = true WHERE id = $1`, [teammate.id]),
      ).rejects.toThrow(/console_user_one_owner/);
      expect((await audits('model_verdict')).filter((r) => r.actor_id === owner.id)).toEqual([]);

      await setVerdictRun(14);
      expect(
        (await social.setLevel(owner, 'model_verdict', 'automatic', 'fourteen clean')).ok,
      ).toBe(true);
      expect(await verdictRun()).toEqual({ level: 'automatic', clean_run: 14 });
      const [raise] = (await audits('model_verdict')).filter((r) => r.action === 'social.level');
      expect(raise).toMatchObject({
        actor_id: owner.id,
        reason: 'fourteen clean',
        previous: { level: 'approval', clean_run: 14 },
      });
    });

    it('refuses the job approving a sensitive, LLM or edited post by the CHECK', async () => {
      // The kind is automatic and publishing runs, so only the CHECK stands in the way.
      const sensitive = await posts(f.sensitive);
      const waiting = sensitive.find(
        (p) => p.kind === 'model_verdict' && p.state === 'pending_approval',
      )!;
      await expect(
        pool.query(
          `UPDATE social_post SET state = 'approved', approved_by_name = 'automation', approved_at = now() WHERE id = $1`,
          [waiting.id],
        ),
      ).rejects.toThrow(/social_post_automation_only_clean/);
      const edited = (await posts(f.finished)).find((p) => p.edited_from !== null)!;
      expect(edited.state).toBe('refused');
      await expect(
        pool.query(
          `UPDATE social_post SET state = 'pending_approval', approved_by = NULL, approved_by_name = NULL, approved_at = NULL WHERE id = $1`,
          [edited.id],
        ),
      ).resolves.toBeDefined();
      await expect(
        pool.query(
          `UPDATE social_post SET state = 'approved', approved_by_name = 'automation', approved_at = now() WHERE id = $1`,
          [edited.id],
        ),
      ).rejects.toThrow(/social_post_automation_only_clean/);
      // An LLM's text, for a match with no post yet (the postponed one has a forecast).
      await expect(
        pool.query(
          `INSERT INTO social_post (fixture_id, kind, network, state, origin, template_version, body, payload,
                                    inputs, gates, forecast_id, model_version, expires_at, approved_by_name, approved_at)
           SELECT $2, kind, 'x', 'approved', 'llm', template_version, body, payload, inputs, gates,
                  (SELECT id FROM forecast WHERE fixture_id = $2), model_version, expires_at, 'automation', now()
             FROM social_post WHERE id = $1`,
          [edited.id, f.postponed],
        ),
      ).rejects.toThrow(/social_post_automation_only_clean/);
    });

    it("lets the job approve an automatic kind's clean post; one unanswered for an hour lowers the kind as automation, audited", async () => {
      // The late match's evaluation arrives: its verdict is now due, and the kind is automatic.
      await new EvaluationService(new PostgresEvaluationStore(pool)).evaluateFixture(f.late);
      const report = await social.draftCandidates(NOW);
      // Only the late verdicts: a rejected, edited or published post is not drafted again.
      expect(report).toMatchObject({ drafted: 2, automatic: 2 });
      const auto = await live(f.late, 'model_verdict', 'instagram');
      expect(auto).toMatchObject({
        state: 'approved',
        approved_by: null,
        approved_by_name: 'automation',
      });
      expect(await audits(auto.id)).toMatchObject([
        { actor_id: null, actor_name: 'automation', action: 'social.approve' },
      ]);

      // No answer from the network: `unknown`, the slot kept, and the run waits (D-660).
      expect((await social.claim(auto.id, 3)).ok).toBe(true);
      expect((await social.finish(auto.id, { state: 'unknown', error: 'timeout' })).ok).toBe(true);
      expect(await verdictRun()).toEqual({ level: 'automatic', clean_run: 14 });
      const store = moduleRef.get(PostgresSocialPostStore);
      await store.unansweredTooLong(new Date(Date.now() - 3_600_000));
      expect(await verdictRun()).toEqual({ level: 'automatic', clean_run: 14 });
      // Nobody knows after an hour: an error, once, and the kind is lowered by `automation`.
      const hourLater = new Date(Date.now() + 60_000);
      expect(await store.unansweredTooLong(hourLater)).toBeGreaterThanOrEqual(1);
      expect(await verdictRun()).toEqual({ level: 'approval', clean_run: 0 });
      expect((await audits(auto.id)).at(-1)).toMatchObject({
        actor_id: null,
        actor_name: 'automation',
        action: 'social.unanswered',
        previous: { state: 'unknown', clean_run: 14 },
        next: { state: 'unknown', clean_run: 0 },
      });
      const before = (await audits(auto.id)).length;
      await store.unansweredTooLong(hourLater);
      expect(await audits(auto.id)).toHaveLength(before);
      // Sent again after that, it is a claim of its own.
      await withTriggersOff(pool, async (c) => {
        await c.query(
          `UPDATE social_post SET claimed_at = clock_timestamp() + interval '30 seconds' WHERE id = $1`,
          [auto.id],
        );
      });
      await store.unansweredTooLong(hourLater);
      expect(await audits(auto.id)).toHaveLength(before + 1);
      const lowering = (await audits('model_verdict')).at(-1)!;
      expect(lowering).toMatchObject({
        actor_id: null,
        actor_name: 'automation',
        action: 'social.level',
        reason: 'publishing error',
        previous: { level: 'automatic', clean_run: 14 },
        next: { level: 'approval', clean_run: 0 },
      });
      // The job's other approved verdict goes back to a person.
      const other = await live(f.late, 'model_verdict', 'x');
      expect(other).toMatchObject({ state: 'pending_approval', approved_by_name: null });
      expect((await audits(other.id)).at(-1)).toMatchObject({ action: 'social.withdraw' });
      // A person settles the unknown post from Buffer: it had gone out, so it is clean.
      expect(
        await social.settle(auto.id, teammate, { state: 'published', providerRef: '' }, 'seen'),
      ).toEqual({
        ok: false,
        refusal: 'reference_required',
      });
      expect(
        (
          await social.settle(
            auto.id,
            teammate,
            { state: 'published', providerRef: `ref-${RUN}-3` },
            'seen on Buffer',
          )
        ).ok,
      ).toBe(true);
      expect(await verdictRun()).toEqual({ level: 'approval', clean_run: 1 });
      expect((await audits(auto.id)).at(-1)).toMatchObject({
        actor_id: teammate.id,
        action: 'social.settle',
        previous: { clean_run: 0 },
        next: { state: 'published', clean_run: 1 },
      });

      // The job's other post, unanswered while its kind was lowered, had not gone out: a person's again.
      await withTriggersOff(pool, async (c) => {
        await c.query(
          `UPDATE social_post
              SET state = 'unknown', slot = 5, post_day = '2001-02-03',
                  claimed_at = '2001-02-03T12:00:00Z', approved_by_name = 'automation',
                  approved_at = '2001-02-03T11:00:00Z'
            WHERE id = $1`,
          [other.id],
        );
      });
      expect((await social.settle(other.id, teammate, { state: 'refused' }, 'not there')).ok).toBe(
        true,
      );
      expect(await social.get(other.id)).toMatchObject({
        state: 'pending_approval',
        approved_by_name: null,
        slot: null,
      });
      expect(await verdictRun()).toEqual({ level: 'approval', clean_run: 0 });
    });

    it('the kill switch lowers an automatic kind keeping its run; nothing is claimed while stopped', async () => {
      await setVerdictRun(14);
      // A raise needs a reason of its own, not the last change's.
      const last = (
        await pool.query<{ level_reason: string }>(
          `SELECT level_reason FROM social_automation WHERE kind = 'model_verdict'`,
        )
      ).rows[0]!.level_reason;
      expect(await social.setLevel(owner, 'model_verdict', 'automatic', last)).toEqual({
        ok: false,
        refusal: 'reason_not_fresh',
      });
      expect((await social.setLevel(owner, 'model_verdict', 'automatic', 'again')).ok).toBe(true);

      expect(await social.setSwitch(teammate, true, '')).toEqual({
        ok: false,
        refusal: 'reason_required',
      });
      expect((await social.setSwitch(teammate, true, 'checking a complaint')).ok).toBe(true);
      expect(await verdictRun()).toEqual({ level: 'approval', clean_run: 14 });
      const switchAudit = (await audits('switch')).at(-1)!;
      expect(switchAudit).toMatchObject({
        actor_id: teammate.id,
        action: 'social.kill',
        reason: 'checking a complaint',
        previous: { stopped: false },
      });
      expect((await audits('model_verdict')).at(-1)).toMatchObject({
        actor_name: 'automation',
        reason: 'kill switch',
      });
      // While stopped: no claim, no raise.
      const waiting = await live(f.byFixture, 'result', 'instagram');
      expect((await social.approve(waiting.id, owner, NOW)).ok).toBe(true);
      expect(await social.claim(waiting.id, 4)).toEqual({ ok: false, refusal: 'stopped' });
      expect(await social.setLevel(owner, 'model_verdict', 'automatic', 'once more')).toEqual({
        ok: false,
        refusal: 'stopped',
      });
      // Either account resumes it, with a reason.
      expect((await social.setSwitch(owner, false, 'resolved')).ok).toBe(true);
      expect((await social.setSwitch(owner, false, 'resolved')).ok).toBe(false);
    });

    it("dates a forecast post's freshness by the last full read of the fixtures list, failing closed", async () => {
      const post = await live(f.forecast, 'forecast_pre_match', 'x');
      // The match itself last changed long ago: that no longer matters.
      await withTriggersOff(pool, async (c) => {
        await c.query(`UPDATE fixture SET updated_at = $2 WHERE id = $1`, [
          f.forecast,
          at('00:00'),
        ]);
      });
      const freshness = async () => (await social.gatesNow(post, NOW)).failed.includes('freshness');

      // A succeeded run of global scope within six hours: fresh.
      await clearRuns();
      await fixturesRun('succeeded', at('09:00'), null);
      expect(await social.gatesNow(post, NOW)).toMatchObject({ passed: true, failed: [] });
      // Only an older one: stale.
      await clearRuns();
      await fixturesRun('succeeded', at('06:59'), null);
      expect(await freshness()).toBe(true);
      // Recent runs that were partial, scoped (a schedule pass) or failed do not count.
      await fixturesRun('partial', at('12:30'), null);
      await fixturesRun('succeeded', at('12:30'), 'schedule');
      await fixturesRun('failed', at('12:45'), null);
      expect(await freshness()).toBe(true);
      // A partial run that only held another match for review read the list: fresh (T-2141).
      const held = (id: string) =>
        `2045/46: ${id}: home and away swapped by the provider, ` +
        'and the match already carries forecasts, predictions or detail; left for review';
      const mapped = async (external: string, fixtureId: string) =>
        pool.query(
          `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
           VALUES ($1, 'fixture', $2, $3)`,
          [RUNS_PROVIDER, external, fixtureId],
        );
      try {
        await clearRuns();
        await mapped('t2141-other', f.byFixture);
        await fixturesRun('partial', at('12:30'), null, held('t2141-other'));
        expect(await social.gatesNow(post, NOW)).toMatchObject({ passed: true, failed: [] });
        // The held match is this one: it was not read, so it is not fresh.
        await clearRuns();
        await mapped('t2141-this', f.forecast);
        await fixturesRun('partial', at('12:30'), null, held('t2141-this'));
        expect(await freshness()).toBe(true);
        // A held match we cannot name, or a note that says more: not a read.
        await clearRuns();
        await fixturesRun('partial', at('12:30'), null, held('t2141-unmapped'));
        expect(await freshness()).toBe(true);
        await clearRuns();
        await fixturesRun(
          'partial',
          at('12:30'),
          null,
          `${held('t2141-other')}; 2045/46: provider unavailable`,
        );
        expect(await freshness()).toBe(true);
      } finally {
        await pool.query(
          `DELETE FROM provider_mapping WHERE provider = $1 AND external_id LIKE 't2141-%'`,
          [RUNS_PROVIDER],
        );
      }
      // No run at all: fail closed.
      await clearRuns();
      expect(await freshness()).toBe(true);
    });

    // -----------------------------------------------------------------------
    // The publisher (T-1837): the key, the job's publishing step, the health.
    // These run at 16:45 London (slot 3), on the database's own claim day.
    // -----------------------------------------------------------------------
    const PUBLISH_AT = new Date('2046-06-10T15:45:00Z'); // 16:45 London: slot 3
    const store = () => moduleRef.get(PostgresSocialPostStore);
    const scheduler = () => moduleRef.get(SocialPublishingScheduler);
    const keyAudits = async () =>
      (await audits('buffer')).filter((r) => r.action === 'social.credential');

    it('sets and clears the key sealed, audited by who and when, never the key', async () => {
      await withTriggersOff(pool, async (c) => {
        await c.query(`DELETE FROM social_credential`);
      });
      expect(await social.keyStatus()).toEqual({ state: 'not_set' });
      for (const bad of ['   ', 'two words', `${'k'.repeat(1025)}`]) {
        expect(await social.setKey(owner, bad)).toEqual({ ok: false, refusal: 'key_invalid' });
      }
      expect(await keyAudits()).toEqual([]);

      expect((await social.setKey(owner, `  ${KEY}  `)).ok).toBe(true);
      const row = (
        await pool.query<{ id: string; ciphertext: Buffer; iv: Buffer; tag: Buffer }>(
          `SELECT id, ciphertext, iv, tag FROM social_credential WHERE provider = 'buffer'`,
        )
      ).rows[0]!;
      expect(Buffer.concat([row.ciphertext, row.iv, row.tag]).toString('latin1')).not.toContain(
        KEY,
      );
      // Sealed for this row: it opens with the row's id, and not with another SESSION_SECRET.
      expect(BOX.open(row, credentialAad('buffer', row.id))).toBe(KEY);
      expect(await social.keyStatus()).toMatchObject({ state: 'set', set_by: owner.name });
      expect(await new BufferPublisher(store(), OTHER_BOX, stubBuffer).keyState()).toBe(
        'unreadable',
      );

      expect((await social.setKey(teammate, `${KEY}-2`, 'a new key from Buffer')).ok).toBe(true);
      expect((await social.clearKey(owner, ' ')).ok).toBe(false);
      expect((await social.clearKey(owner, 'rotating')).ok).toBe(true);
      expect(await social.keyStatus()).toEqual({ state: 'not_set' });
      expect(await social.clearKey(owner, 'again')).toEqual({ ok: false, refusal: 'not_set' });

      const rows = await keyAudits();
      expect(rows.map((r) => [r.actor_name, r.previous, r.next])).toEqual([
        [
          owner.name,
          { key: 'not set' },
          { key: expect.stringMatching(new RegExp(`^set on .* by ${owner.name}$`)) },
        ],
        [
          teammate.name,
          { key: expect.stringMatching(new RegExp(`^set on .* by ${owner.name}$`)) },
          { key: expect.stringMatching(new RegExp(`by ${teammate.name}$`)) },
        ],
        [
          owner.name,
          { key: expect.stringMatching(new RegExp(`by ${teammate.name}$`)) },
          { key: 'not set' },
        ],
      ]);
      expect(JSON.stringify(rows)).not.toContain(KEY);
      expect((await social.setKey(owner, KEY)).ok).toBe(true);
      expect(JSON.stringify(await social.keyStatus())).not.toContain(KEY);
    });

    it('publishes nothing while stopped, with no key, or with an unreadable key', async () => {
      // Earlier cases held slots of today's claim day; give this one its own.
      const holding = await pool.query<{ id: string }>(
        `SELECT id::text FROM social_post WHERE fixture_id = ANY($1::uuid[]) AND slot IS NOT NULL`,
        [fixtures],
      );
      await withTriggersOff(pool, async (c) => {
        const ids = holding.rows.map((r) => r.id);
        await c.query(`DELETE FROM console_audit WHERE target_id = ANY($1::text[])`, [ids]);
        await c.query(`DELETE FROM social_post WHERE id = ANY($1::uuid[])`, [ids]);
      });
      const waiting = await live(f.byFixture, 'result', 'instagram');
      expect(waiting.state).toBe('approved');
      const asked = bufferSeen.length;

      expect((await social.setSwitch(teammate, true, 'checking the publisher')).ok).toBe(true);
      expect(await scheduler().publishDue('instagram', PUBLISH_AT)).toEqual({ kind: 'stopped' });
      expect((await social.setSwitch(owner, false, 'checked')).ok).toBe(true);

      expect((await social.clearKey(owner, 'testing no key')).ok).toBe(true);
      expect(await scheduler().publishDue('instagram', PUBLISH_AT)).toEqual({
        kind: 'not_ready',
        reason: 'not_set',
      });
      // A key sealed under another SESSION_SECRET: unreadable, and said so.
      await store().setCredential(
        'buffer',
        owner,
        (id) => OTHER_BOX.seal(KEY, credentialAad('buffer', id)),
        'sealed elsewhere',
      );
      expect(await scheduler().publishDue('instagram', PUBLISH_AT)).toEqual({
        kind: 'not_ready',
        reason: 'unreadable',
      });
      expect((await scheduler().health(PUBLISH_AT)).key).toBe('unreadable');
      expect((await social.keyStatus()).state).toBe('unreadable');
      expect((await social.setKey(owner, KEY)).ok).toBe(true);

      expect(bufferSeen.length).toBe(asked);
      expect((await social.get(waiting.id))!.state).toBe('approved');
    });

    it('publishes a post once when two schedulers race for it, with its card, recording the reference', async () => {
      const post = await live(f.byFixture, 'result', 'instagram');
      const before = creates().length;
      const another = () =>
        new SocialPublishingScheduler(
          social,
          store(),
          new BufferPublisher(store(), BOX, stubBuffer, { minGapMs: 0 }),
          { origin: ORIGIN },
        );
      const outcomes = await Promise.all([
        another().publishDue('instagram', PUBLISH_AT),
        another().publishDue('instagram', PUBLISH_AT),
      ]);
      expect(creates().length - before).toBe(1);
      const published = outcomes.filter((o) => o.kind === 'published');
      expect(published).toEqual([
        { kind: 'published', id: post.id, providerRef: `buf-${RUN}-${before + 1}`, slot: 3 },
      ]);
      expect(creates().at(-1)!.variables).toEqual({
        input: {
          channelId: 'ch-ig',
          text: post.body,
          schedulingType: 'automatic',
          mode: 'shareNow',
          assets: [{ image: { url: `${ORIGIN}/social-card/${post.id}/card.png` } }],
          metadata: { instagram: { type: 'post', shouldShareToFeed: true } },
        },
      });
      expect(await social.get(post.id)).toMatchObject({
        state: 'published',
        provider_ref: `buf-${RUN}-${before + 1}`,
        slot: 3,
      });
      expect((await audits(post.id)).slice(-2)).toMatchObject([
        {
          actor_name: 'automation',
          action: 'social.claim',
          next: { state: 'publishing', slot: 3 },
        },
        { actor_name: 'automation', action: 'social.finish', next: { state: 'published' } },
      ]);
      // A third tick finds nothing to send. (The claim's day is the database's own, not
      // 2046's, so here it is the candidates, not the held slot, that have run out.)
      await scheduler().publishDue('instagram', PUBLISH_AT);
      expect(creates().length - before).toBe(1);
    });

    it('ends a post whose gate fails at publishing, never sending it', async () => {
      const candidates = (await posts(f.finished))
        .concat(await posts(f.byFixture))
        .filter((p) => p.kind === 'result' && p.network === 'x' && p.state === 'approved');
      expect(candidates).toHaveLength(1);
      const post = candidates[0]!;
      // The result changed five minutes ago: not settled, so its freshness gate fails.
      await withTriggersOff(pool, async (c) => {
        await c.query(`UPDATE fixture SET updated_at = $2 WHERE id = $1`, [
          post.fixture_id,
          new Date(PUBLISH_AT.getTime() - 5 * 60 * 1000).toISOString(),
        ]);
      });
      const before = creates().length;
      expect(await scheduler().publishDue('x', PUBLISH_AT)).toEqual({ kind: 'nothing' });
      expect(creates().length).toBe(before);
      expect(await social.get(post.id)).toMatchObject({ state: 'expired' });
      expect((await audits(post.id)).at(-1)).toMatchObject({
        actor_name: 'automation',
        action: 'social.expire',
        reason: expect.stringContaining('freshness'),
      });
    });

    it('says on /health/social whether the key is set, the switch, and the last publication per network', async () => {
      const health = await scheduler().health(PUBLISH_AT);
      expect(health).toMatchObject({
        publisher: 'buffer',
        key: 'set',
        stopped: false,
        scheduled: false,
        paused_until: null,
      });
      const instagram = health.networks.find((n) => n.network === 'instagram')!;
      expect(instagram.last_published_at).not.toBeNull();
      expect(JSON.stringify(health)).not.toContain(KEY);
    });

    it("sends a person's approval back when the post turns sensitive before publishing", async () => {
      const post = await live(f.late, 'result', 'instagram');
      expect(post).toMatchObject({ state: 'pending_approval', sensitive: false });
      expect((await social.approve(post.id, owner, PUBLISH_AT)).ok).toBe(true);
      // After the approval, a death linked to the match.
      await headline(`Supporter dies outside the ground ${RUN}`, { type: 'fixture', id: f.late });
      const before = creates().length;

      expect(await scheduler().publishDue('instagram', PUBLISH_AT)).toEqual({ kind: 'nothing' });
      expect(creates().length).toBe(before);
      expect(await social.get(post.id)).toMatchObject({
        state: 'pending_approval',
        sensitive: true,
        sensitive_reason: 'death',
        approved_by: null,
        approved_by_name: null,
      });
      expect((await audits(post.id)).at(-1)).toMatchObject({
        actor_id: null,
        actor_name: 'automation',
        action: 'social.sensitive',
        reason: 'became sensitive after approval',
        previous: { state: 'approved', approved_by: owner.name },
        next: { state: 'pending_approval', sensitive_reason: 'death' },
      });
      // A fresh approval by a person, seeing the flag, lets it go.
      expect((await social.approve(post.id, teammate, PUBLISH_AT)).ok).toBe(true);
      expect((await social.checkAtPublishing(post.id, PUBLISH_AT)).go).toBe(true);
    });

    it('gives the slot back and keeps the run for a refusal before sending, "stopped" included (T-1839)', async () => {
      const post = await live(f.late, 'model_verdict', 'x');
      expect(post.state).toBe('pending_approval');
      expect((await social.approve(post.id, owner, PUBLISH_AT)).ok).toBe(true);
      await setVerdictRun(9);
      const finishRow = async () => (await audits(post.id)).at(-1)!;

      // Nothing was sent (no channel, unreachable, a 429, too long): slot back, run kept.
      expect((await social.claim(post.id, 4)).ok).toBe(true);
      expect(
        (
          await social.finish(post.id, {
            state: 'refused',
            error: 'no connected, unlocked twitter channel on Buffer',
            notSent: 'not_sent',
          })
        ).ok,
      ).toBe(true);
      expect(await social.get(post.id)).toMatchObject({
        state: 'refused',
        slot: null,
        post_day: null,
      });
      expect(await verdictRun()).toEqual({ level: 'approval', clean_run: 9 });
      expect(await finishRow()).toMatchObject({
        actor_name: 'automation',
        action: 'social.finish',
        reason: 'nothing was sent',
        previous: { state: 'publishing', slot: 4, clean_run: 9 },
        next: { state: 'refused', clean_run: 9 },
      });

      // The same slot is free again; a stop landing after the claim is audited as "stopped".
      expect((await social.claim(post.id, 4)).ok).toBe(true);
      expect(
        (
          await social.finish(post.id, {
            state: 'refused',
            error: 'publishing was stopped before sending',
            notSent: 'stopped',
          })
        ).ok,
      ).toBe(true);
      expect(await verdictRun()).toEqual({ level: 'approval', clean_run: 9 });
      expect(await finishRow()).toMatchObject({ reason: 'stopped', next: { clean_run: 9 } });

      // Buffer refusing the post itself is a publishing error: the run resets.
      expect((await social.claim(post.id, 4)).ok).toBe(true);
      expect(
        (
          await social.finish(post.id, {
            state: 'refused',
            error: 'buffer refused (InvalidInputError)',
          })
        ).ok,
      ).toBe(true);
      expect(await verdictRun()).toEqual({ level: 'approval', clean_run: 0 });
      expect(await finishRow()).toMatchObject({
        reason: 'the network refused it',
        next: { clean_run: 0 },
      });
      expect((await social.get(post.id))!.slot).toBeNull();

      // The job's own post, refused by the network after its kind was lowered: a person's again.
      expect((await social.claim(post.id, 4)).ok).toBe(true);
      await withTriggersOff(pool, async (c) => {
        await c.query(
          `UPDATE social_post
              SET approved_by = NULL, approved_by_name = 'automation'
            WHERE id = $1`,
          [post.id],
        );
      });
      expect(
        (
          await social.finish(post.id, {
            state: 'refused',
            error: 'buffer refused (InvalidInputError)',
          })
        ).ok,
      ).toBe(true);
      expect(await social.get(post.id)).toMatchObject({
        state: 'pending_approval',
        approved_by_name: null,
        slot: null,
      });
      expect(await verdictRun()).toEqual({ level: 'approval', clean_run: 0 });
    });

    it('holds a raise to automatic to a reason of its own in the database too', async () => {
      await setVerdictRun(14);
      const last = (
        await pool.query<{ level_reason: string }>(
          `SELECT level_reason FROM social_automation WHERE kind = 'model_verdict'`,
        )
      ).rows[0]!.level_reason;
      await expect(
        pool.query(
          `UPDATE social_automation SET level = 'automatic', level_changed_at = clock_timestamp(),
                  level_changed_by = $1, level_changed_by_name = $2, level_reason = $3
            WHERE kind = 'model_verdict'`,
          [owner.id, owner.name, last],
        ),
      ).rejects.toThrow(/reason of its own/);
    });

    // T-1836: the console's tab, through its routes, as the two console people.
    it("serves the console's social tab: a session on every route, the owner's level and key, reasons, the failing gate named, never the key", async () => {
      const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      // Not closed here: it shares the testing module, which `afterAll` closes.
      const sessions = moduleRef.get(PostgresConsoleStore);
      const sessionOf = async (person: SocialActor): Promise<string> => {
        const token = newToken();
        await sessions.createSession(person.id, hashToken(consoleTokenText(token), CONSOLE_SECRET));
        return token;
      };
      const cookies = { owner: await sessionOf(owner), mate: await sessionOf(teammate) };
      const seen: string[] = [];
      const call = async (
        method: 'GET' | 'POST',
        url: string,
        who: keyof typeof cookies | null,
        payload?: Record<string, unknown>,
      ) => {
        const response = await app.inject({
          method,
          url,
          headers: who === null ? {} : { cookie: `fmip_console=${cookies[who]}` },
          ...(payload === undefined ? {} : { payload }),
        });
        seen.push(response.body);
        return response;
      };

      // A waiting post whose gate fails now: a copy of a result post on the postponed match.
      const source = (await posts(f.finished)).find((p) => p.kind === 'result')!;
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO social_post (fixture_id, kind, network, template_version, body, payload, inputs, gates, expires_at)
           SELECT $2::uuid, kind, 'x', template_version, body, jsonb_set(payload, '{fixture_id}', to_jsonb($2::uuid::text)),
                  inputs, gates, now() + interval '1 day'
             FROM social_post WHERE id = $1 RETURNING id`,
        [source.id, f.postponed],
      );
      const waiting = rows[0]!.id;
      const id = '00000000-0000-4000-8000-000000000000';

      // Every route refuses without a console session.
      for (const [method, url] of [
        ['GET', '/console/social'],
        ['GET', '/console/social/waiting'],
        ['POST', `/console/social/posts/${id}/approve`],
        ['POST', `/console/social/posts/${id}/reject`],
        ['POST', `/console/social/posts/${id}/edit`],
        ['POST', `/console/social/posts/${id}/settle`],
        ['POST', '/console/social/switch'],
        ['POST', '/console/social/levels/result'],
        ['POST', '/console/social/key'],
        ['POST', '/console/social/key/clear'],
        ['POST', '/console/social/generation'],
        ['POST', '/console/social/daily-limits'],
        ['POST', `/console/social/generation/matches/${id}`],
      ] as const) {
        const response = await call(method, url, null, method === 'POST' ? {} : undefined);
        expect(response.statusCode, url).toBe(401);
        expect(JSON.parse(response.body)).toMatchObject({ error: 'unauthenticated' });
      }

      // The tab: who reads it and whether they own the console; no stored inputs, no reference.
      const view = await call('GET', '/console/social', 'mate');
      expect(view.statusCode).toBe(200);
      const tab = JSON.parse(view.body) as SocialConsoleView;
      expect(tab.viewer).toEqual({ name: 'Teammate', owner: false });
      expect((await call('GET', '/console/social', 'owner')).json()).toMatchObject({
        viewer: { name: 'Owner', owner: true },
      });
      // The overview's line counts what the tab's queue holds, a match and kind once (T-2209).
      // Read again when another spec file drafted or cleared posts between the two reads.
      await vi.waitFor(async () => {
        const read = (await call('GET', '/console/social', 'mate')).json() as SocialConsoleView;
        const live = read.queue.filter(
          (p) => p.state === 'pending_approval' && Date.parse(p.expires_at) > Date.now(),
        );
        expect((await call('GET', '/console/social/waiting', 'mate')).json()).toEqual({
          posts: new Set(live.map((p) => `${p.fixture_id ?? p.subject_key ?? p.id}:${p.kind}`))
            .size,
          deadline: live.map((p) => p.expires_at).sort()[0] ?? null,
        });
      });
      const queued = tab.queue.find((p) => p.id === waiting)!;
      expect(queued).toMatchObject({ state: 'pending_approval', kind: 'result', network: 'x' });
      expect(queued).not.toHaveProperty('inputs');
      expect(view.body).not.toContain('"inputs"');
      expect(view.body).not.toContain('provider_ref');
      expect(view.body).not.toContain('Social test'); // the fixture's raw round label
      // The day's limits as the migration seeds them (T-2276).
      expect(tab.today.networks.map((n) => n.cap)).toEqual([4, 2]);
      // The cards' kinds first, then the clips' (T-1940): each has its own level and run.
      expect(tab.automation.map((a) => a.kind)).toEqual([
        'forecast_pre_match',
        'model_verdict',
        'result',
        'video_full_time_result',
        'video_matchday_preview',
        'video_weekly_model_check',
      ]);

      // An approval whose gate fails now is refused, naming the gate.
      const approved = await call('POST', `/console/social/posts/${waiting}/approve`, 'mate', {});
      expect(approved.statusCode).toBe(409);
      expect(approved.json<{ message: string }>().message).toMatch(
        /^A gate fails now: .*fixture_status/,
      );

      // A rejection needs a reason; with one, one audit row: actor, reason, previous value.
      const blank = await call('POST', `/console/social/posts/${waiting}/reject`, 'mate', {
        reason: '  ',
      });
      expect(blank.statusCode).toBe(400);
      expect(await audits(waiting)).toEqual([]);
      expect(
        (
          await call('POST', `/console/social/posts/${waiting}/reject`, 'mate', {
            reason: 'not ours',
          })
        ).statusCode,
      ).toBe(204);
      expect(await audits(waiting)).toMatchObject([
        {
          actor_id: teammate.id,
          actor_name: teammate.name,
          action: 'social.reject',
          reason: 'not ours',
          previous: { state: 'pending_approval' },
        },
      ]);
      expect(
        (
          await call('POST', `/console/social/posts/${waiting}/settle`, 'mate', {
            state: 'gone',
            reason: 'x',
          })
        ).statusCode,
      ).toBe(400);

      // The kill switch: either account, each with a reason, each audited.
      expect(
        (await call('POST', '/console/social/switch', 'mate', { stop: true })).statusCode,
      ).toBe(400);
      expect(
        (await call('POST', '/console/social/switch', 'mate', { stop: true, reason: 'check' }))
          .statusCode,
      ).toBe(204);
      expect(
        (await call('POST', '/console/social/switch', 'owner', { stop: false, reason: 'checked' }))
          .statusCode,
      ).toBe(204);
      const kills = await audits('switch');
      expect(kills.slice(-2)).toMatchObject([
        { actor_name: teammate.name, action: 'social.kill', previous: { stopped: false } },
        { actor_name: owner.name, action: 'social.kill', previous: { stopped: true } },
      ]);

      // A level: the owner's only (403 for the teammate, whatever the page shows); a reason;
      // a raise before 14 refused (409).
      await setVerdictRun(3);
      const raise = { level: 'automatic', reason: `raise ${RUN}` };
      const byMate = await call('POST', '/console/social/levels/model_verdict', 'mate', raise);
      expect(byMate.statusCode).toBe(403);
      expect(byMate.json()).toMatchObject({ error: 'forbidden' });
      expect(
        (
          await call('POST', '/console/social/levels/model_verdict', 'owner', {
            level: 'automatic',
          })
        ).statusCode,
      ).toBe(400);
      const early = await call('POST', '/console/social/levels/model_verdict', 'owner', raise);
      expect(early.statusCode).toBe(409);
      expect(early.json<{ message: string }>().message).toMatch(/14 clean posts/);
      expect((await verdictRun()).level).toBe('approval');

      // The key: either console person enters or clears it (the maintainer,
      // 2026-11-16: the teammate owns the Buffer account); taken, never given
      // back, never in an audit row.
      const NEW_KEY = `bf-console-${RUN}-9876543210`;
      // Entering or clearing it makes the publisher forget the old key's channels and waits.
      const forgets = vi.spyOn(
        moduleRef.get<{ keyChanged(): void }>(SOCIAL_PUBLISHER),
        'keyChanged',
      );
      const set = await call('POST', '/console/social/key', 'mate', { key: NEW_KEY });
      expect(set.statusCode).toBe(204);
      expect(set.body).toBe('');
      expect(forgets).toHaveBeenCalledTimes(1);
      const after = (await call('GET', '/console/social', 'owner')).json<SocialConsoleView>();
      expect(after.key).toMatchObject({ state: 'set', set_by: teammate.name });
      expect(
        (await call('POST', '/console/social/key/clear', 'owner', { reason: ' ' })).statusCode,
      ).toBe(400);
      expect(forgets).toHaveBeenCalledTimes(1);
      expect(
        (await call('POST', '/console/social/key/clear', 'owner', { reason: 'rotated' }))
          .statusCode,
      ).toBe(204);
      expect(forgets).toHaveBeenCalledTimes(2);
      forgets.mockRestore();
      expect((await call('GET', '/console/social', 'owner')).json()).toMatchObject({
        key: { state: 'not_set' },
      });
      const keyRows = await pool.query<{ row: string }>(
        `SELECT row_to_json(a)::text AS row FROM console_audit a
            WHERE action = 'social.credential' AND actor_id = ANY($1::uuid[])`,
        [[owner.id, teammate.id]],
      );
      expect(keyRows.rows.length).toBeGreaterThanOrEqual(2);
      // The level stays the owner's alone.
      expect(
        (await call('POST', '/console/social/levels/model_verdict', 'mate', raise)).statusCode,
      ).toBe(403);
      for (const text of [...seen, ...keyRows.rows.map((r) => r.row)]) {
        expect(text).not.toContain(NEW_KEY);
      }
    });

    it('makes only what the generation switches, kinds, networks and match choices allow, each change audited (T-2144)', async () => {
      const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      const sessions = moduleRef.get(PostgresConsoleStore);
      const token = newToken();
      await sessions.createSession(teammate.id, hashToken(consoleTokenText(token), CONSOLE_SECRET));
      const post = (url: string, payload: Record<string, unknown>) =>
        app.inject({
          method: 'POST',
          url,
          headers: { cookie: `fmip_console=${token}` },
          payload,
        });
      const view = async () =>
        (
          await app.inject({
            method: 'GET',
            url: '/console/social',
            headers: { cookie: `fmip_console=${token}` },
          })
        ).json<SocialConsoleView>();
      const forget = (fixture: string) =>
        withTriggersOff(pool, async (c) => {
          await c.query(`DELETE FROM social_post WHERE fixture_id = $1`, [fixture]);
          // Settled long before the clock, whatever an earlier case left (its "changed five
          // minutes ago" picks one of two matches by row order: this flaked in CI).
          await c.query(`UPDATE fixture SET updated_at = $2 WHERE id = $1`, [fixture, at('00:00')]);
        });
      const generationAudits = async () =>
        (
          await pool.query<{ action: string; previous: Record<string, unknown>; next: unknown }>(
            `SELECT action, previous, next FROM console_audit
              WHERE action LIKE 'social.generation%' AND actor_id = $1 ORDER BY created_at, id`,
            [teammate.id],
          )
        ).rows;

      // Everything on, and every match of the window listed, by default.
      const before = await view();
      expect(before.generation).toMatchObject({
        clips_on: true,
        cards_on: true,
        pairs_off: [],
        server_video: false,
      });
      // The matches of the spec's own day (the route reads today's, by the clock).
      const matchesAt = async () =>
        (
          await social.consoleView(
            { name: teammate.name, owner: false },
            {} as SocialConsoleView['health'],
            NOW,
          )
        ).matches;
      // Whether it is shortlisted depends on the other files' matches of the same day, run
      // beside this one; every step below therefore adds the match by hand first.
      const finished = (await matchesAt()).find((m) => m.fixture_id === f.finished)!;
      expect(finished).toMatchObject({ choice: null, status: 'finished' });
      expect(typeof finished.shortlisted).toBe('boolean');
      const add = async (reason: string) =>
        expect(
          (
            await post(`/console/social/generation/matches/${f.finished}`, {
              choice: 'add',
              reason,
            })
          ).statusCode,
        ).toBe(204);
      expect((await matchesAt()).some((m) => m.fixture_id === f.postponed)).toBe(false);

      // Refused: no reason, an unknown kind, a non-boolean, nothing changed; none audited.
      expect((await post('/console/social/generation', { cards_on: false })).statusCode).toBe(400);
      expect(
        (await post('/console/social/generation', { pairs_off: ['story:x'], reason: 'x' }))
          .statusCode,
      ).toBe(400);
      expect(
        (await post('/console/social/generation', { clips_on: 'no', reason: 'x' })).statusCode,
      ).toBe(400);
      expect(
        (await post('/console/social/generation', { clips_on: true, reason: 'x' })).statusCode,
      ).toBe(409);
      expect(await generationAudits()).toEqual([]);

      await add('in whatever the shortlist');
      // Only the verdict on Instagram: the results, and the verdict on X, are left out.
      expect(
        (
          await post('/console/social/generation', {
            pairs_off: ['result:x', 'result:instagram', 'model_verdict:x'],
            reason: 'verdicts on Instagram only',
          })
        ).statusCode,
      ).toBe(204);
      await forget(f.finished);
      const onlyVerdicts = await social.draftCandidates(NOW);
      // Said in full when it fails: it has failed once in CI with nothing drafted (2026-12-15).
      const why = JSON.stringify({
        generation: onlyVerdicts.generation ?? null,
        existing: onlyVerdicts.existing,
        not_shortlisted: onlyVerdicts.not_shortlisted,
        skipped: onlyVerdicts.skipped.filter((x) => x.fixture_id === f.finished),
        matches: (await matchesAt()).filter((m) => m.fixture_id === f.finished),
      });
      expect(
        (await posts(f.finished)).map((p) => `${p.kind}:${p.network}`),
        why,
      ).toEqual(['model_verdict:instagram']);

      // A match skipped is not drafted; let back to the list, the list decides again.
      expect(
        (
          await post(`/console/social/generation/matches/${f.finished}`, {
            choice: 'skip',
            reason: 'not this one',
          })
        ).statusCode,
      ).toBe(204);
      expect((await matchesAt()).find((m) => m.fixture_id === f.finished)!.choice).toMatchObject({
        value: 'skip',
        by: teammate.name,
        reason: 'not this one',
      });
      await forget(f.finished);
      const skipped = await social.draftCandidates(NOW);
      expect(await posts(f.finished)).toEqual([]);
      expect(skipped.not_shortlisted).toBeGreaterThanOrEqual(1);
      expect(
        (
          await post(`/console/social/generation/matches/${f.finished}`, {
            choice: 'skip',
            reason: 'again',
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await post(`/console/social/generation/matches/${f.finished}`, {
            choice: 'maybe',
            reason: 'x',
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await post('/console/social/generation/matches/00000000-0000-4000-8000-000000000000', {
            choice: 'add',
            reason: 'x',
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await post(`/console/social/generation/matches/${f.finished}`, {
            choice: null,
            reason: 'back to the list',
          })
        ).statusCode,
      ).toBe(204);

      await add('in again');
      // Stop all: nothing new is drafted, the report says why.
      expect(
        (
          await post('/console/social/generation', {
            clips_on: false,
            cards_on: false,
            reason: 'stop all',
          })
        ).statusCode,
      ).toBe(204);
      await forget(f.finished);
      expect((await social.draftCandidates(NOW)).generation).toBe('stopped');
      expect(await posts(f.finished)).toEqual([]);

      // Cards off with the clips on but no renderer on this server: a card post is not drafted.
      await post('/console/social/generation', {
        clips_on: true,
        pairs_off: [],
        reason: 'clips only',
      });
      const cardsOff = await social.draftCandidates(NOW);
      expect(await posts(f.finished)).toEqual([]);
      expect(
        cardsOff.skipped.some((s) => s.fixture_id === f.finished && s.reason === 'cards_off'),
      ).toBe(true);

      // Every change audited with who, why and the value before (rule 10).
      const rows = await generationAudits();
      expect(rows.map((r) => r.action)).toEqual([
        'social.generation_match',
        'social.generation',
        'social.generation_match',
        'social.generation_match',
        'social.generation_match',
        'social.generation',
        'social.generation',
      ]);
      expect(rows[0]!.previous).toEqual({ choice: null });
      expect(rows[1]!.previous).toMatchObject({ pairs_off: [], cards_on: true });
      expect(rows[2]!.previous).toMatchObject({ choice: 'add', set_by: teammate.name });
      expect(rows[3]!.previous).toMatchObject({ choice: 'skip', set_by: teammate.name });
      expect(rows[4]!.previous).toEqual({ choice: null });
      expect(rows[5]!.previous).toMatchObject({
        pairs_off: ['model_verdict:x', 'result:instagram', 'result:x'],
      });

      // Everything on again: the match is drafted as before.
      await post('/console/social/generation', { cards_on: true, reason: 'all on' });
      await social.draftCandidates(NOW);
      expect((await posts(f.finished)).map((p) => `${p.kind}:${p.network}`).sort()).toEqual([
        'model_verdict:instagram',
        'model_verdict:x',
        'result:instagram',
        'result:x',
      ]);
    });

    it('settles an unknown post from what Buffer lists, by the database’s own rules (T-2149)', async () => {
      const store = moduleRef.get(PostgresSocialPostStore);
      // Two posts left unknown at 13:00 on the spec's day, by hand (the slots of a real claim).
      const [a, b] = [
        await live(f.byFixture, 'result', 'instagram'),
        await live(f.late, 'result', 'x'),
      ];
      await withTriggersOff(pool, async (c) => {
        for (const [post, slot] of [
          [a!, 4],
          [b!, 5],
        ] as const) {
          await c.query(
            `UPDATE social_post
                SET state = 'unknown', approved_by = $4, approved_by_name = $5,
                    approved_at = now(), slot = $2, post_day = DATE '2046-06-10',
                    claimed_at = $3, last_error = 'buffer did not answer', provider_ref = NULL,
                    published_at = NULL
              WHERE id = $1`,
            [post.id, slot, at('13:00'), owner.id, owner.name],
          );
        }
      });
      const pace = {
        since: 48 * 3_600_000,
        every: 300_000,
        slowAfter: 7_200_000,
        slowEvery: 3_600_000,
        limit: 10,
      };
      const due = (when: string) =>
        store
          .toLookUp(new Date(at(when)), pace)
          .then((r) => r.map((p) => p.id).filter((id) => [a!.id, b!.id].includes(id)));
      expect((await due('13:05')).sort()).toEqual([a!.id, b!.id].sort());
      await store.lookedUp(a!.id, new Date(at('13:05')));
      // Looked up a minute ago: not again until five minutes have passed.
      expect(await due('13:06')).toEqual([b!.id]);
      expect((await due('13:10')).sort()).toEqual([a!.id, b!.id].sort());

      const resultRun = async () =>
        (
          await pool.query<{ clean_run: number }>(
            `SELECT clean_run FROM social_automation WHERE kind = 'result'`,
          )
        ).rows[0]!.clean_run;
      await pool.query(`UPDATE social_automation SET clean_run = 6 WHERE kind = 'result'`);
      expect([a!.edited_from, b!.edited_from]).toEqual([null, null]);

      // Sent: published with Buffer's id, address and time, the old error gone, audited as automation.
      expect(
        await store.settleFromProvider(
          a!.id,
          {
            state: 'published',
            providerRef: `buf-${RUN}`,
            url: 'https://www.instagram.com/p/x/',
            at: new Date(at('13:00')),
          },
          new Date(at('13:10')),
        ),
      ).toBe(true);
      expect(await social.get(a!.id)).toMatchObject({
        state: 'published',
        provider_ref: `buf-${RUN}`,
        last_error: null,
      });
      const settled = (await audits(a!.id)).find(
        (r) => r.action === 'social.settle' && r.actor_name === 'automation',
      );
      expect(settled).toMatchObject({
        actor_id: null,
        actor_name: 'automation',
        action: 'social.settle',
        previous: {
          state: 'unknown',
          slot: 4,
          last_error: 'buffer did not answer',
          clean_run: 6,
        },
        next: { state: 'published', clean_run: 7 },
      });
      // A late answer is no error: the post went out unedited, so it is clean (D-660).
      expect(await resultRun()).toBe(7);
      // Settled once: no second time, and no address set again.
      expect(
        await store.settleFromProvider(
          a!.id,
          { state: 'refused', providerRef: 'x' },
          new Date(at('13:15')),
        ),
      ).toBe(false);
      expect(await store.setProviderUrl(a!.id, 'https://www.instagram.com/p/y/')).toBe(false);
      // An address only on a published post, and only https.
      expect(
        (
          await pool.query(`SELECT provider_url FROM social_post_lookup WHERE post_id = $1`, [
            a!.id,
          ])
        ).rows[0],
      ).toEqual({ provider_url: 'https://www.instagram.com/p/x/' });
      await expect(
        pool.query(`UPDATE social_post_lookup SET provider_url = 'http://x' WHERE post_id = $1`, [
          a!.id,
        ]),
      ).rejects.toThrow(/social_post_lookup_url/);

      // Failed: refused, its slot given back; the job's own, its kind lowered since, goes to a person.
      await withTriggersOff(pool, async (c) => {
        await c.query(
          `UPDATE social_post SET approved_by = NULL, approved_by_name = 'automation' WHERE id = $1`,
          [b!.id],
        );
      });
      expect(
        await store.settleFromProvider(
          b!.id,
          { state: 'refused', providerRef: 'buf-err' },
          new Date(at('13:10')),
        ),
      ).toBe(true);
      expect(await social.get(b!.id)).toMatchObject({
        state: 'pending_approval',
        approved_by_name: null,
        slot: null,
        post_day: null,
      });
      // Both rows are of one transaction, so their times are the same.
      const last = (await audits(b!.id)).slice(-2);
      expect(last.map((r) => r.action).sort()).toEqual(['social.settle', 'social.withdraw']);
      expect(last.find((r) => r.action === 'social.settle')).toMatchObject({
        next: { state: 'refused', clean_run: 0 },
      });
      expect(await resultRun()).toBe(0);
    });

    it('the migration gives back the counts late answers cost, once, and never a level (T-2495)', async () => {
      const recount = readFileSync(RECOUNT, 'utf8').split(/^-- Down Migration$/m)[0]!;
      const target = (await live(f.byFixture, 'result', 'instagram')).id;
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const run = async () =>
          (
            await c.query<{ level: string; clean_run: number }>(
              `SELECT level, clean_run FROM social_automation WHERE kind = 'result'`,
            )
          ).rows[0]!;
        const rows = async () =>
          (
            await c.query<{ previous: unknown; next: unknown }>(
              `SELECT previous, next FROM console_audit
                WHERE action = 'social.recount' AND target_id = 'result'`,
            )
          ).rows;
        const act = (day: number, action: string, state: string, reason = 'x', post = target) =>
          c.query(
            `INSERT INTO console_audit (actor_name, action, target_type, target_id, reason, next, created_at)
             VALUES ('automation', $1, 'social_post', $2, $3, $4, $5)`,
            [action, post, reason, { state }, new Date(Date.UTC(2090, 0, day))],
          );
        const before = await rows();
        await c.query(`UPDATE social_automation SET clean_run = 0 WHERE kind = 'result'`);
        const { level } = await run();
        // A clean post, then a refusal by the network: only what follows it counts.
        await act(1, 'social.finish', 'published');
        await act(2, 'social.finish', 'refused', 'the network refused it');
        await act(3, 'social.finish', 'published');
        // Answered late, then found published; and a refusal before anything was sent.
        await act(4, 'social.finish', 'unknown');
        await act(5, 'social.settle', 'published');
        await act(6, 'social.finish', 'refused', 'nothing was sent');
        await c.query(recount);
        expect(await run()).toEqual({ level, clean_run: 2 });
        const after = await rows();
        expect(after).toHaveLength(before.length + 1);
        expect(after).toContainEqual({ previous: { clean_run: 0 }, next: { clean_run: 2 } });
        // Again, or where the count is already higher: nothing.
        await c.query(recount);
        await c.query(`UPDATE social_automation SET clean_run = 9 WHERE kind = 'result'`);
        await c.query(recount);
        expect(await run()).toEqual({ level, clean_run: 9 });
        expect(await rows()).toHaveLength(before.length + 1);
        // A rejection ends it.
        await c.query(`UPDATE social_automation SET clean_run = 0 WHERE kind = 'result'`);
        await act(7, 'social.reject', 'rejected');
        await c.query(recount);
        expect(await run()).toEqual({ level, clean_run: 0 });

        // The two cases left need rows no test makes: written past the triggers, in this transaction only.
        const { rows: others } = await c.query<{ id: string }>(
          `SELECT id FROM social_post WHERE kind = 'result' AND id <> $1 AND edited_from IS NULL LIMIT 1`,
          [target],
        );
        const other = others[0]!.id;
        await c.query(`SET LOCAL session_replication_role = 'replica'`);
        await c.query(
          `DELETE FROM console_audit WHERE target_id IN
             (SELECT id::text FROM social_post WHERE kind = 'result')`,
        );
        const minute = (at: number, action: string, state: string, post: string) =>
          c.query(
            `INSERT INTO console_audit (actor_name, action, target_type, target_id, reason, next, created_at)
             VALUES ('automation', $1, 'social_post', $2, 'x', $3, $4)`,
            [action, post, { state }, new Date(Date.UTC(2001, 1, 3, 12, at))],
          );
        const counted = async () => {
          await c.query(`UPDATE social_automation SET clean_run = 0 WHERE kind = 'result'`);
          await c.query(recount);
          return (await run()).clean_run;
        };
        // An edited post that went out ends the run, as the rule does; a clean one after it counts.
        await c.query(`UPDATE social_post SET edited_from = $2 WHERE id = $1`, [target, other]);
        await minute(-30, 'social.finish', 'published', other);
        await minute(-20, 'social.finish', 'published', target);
        expect(await counted()).toBe(0);
        await minute(-10, 'social.finish', 'published', other);
        expect(await counted()).toBe(1);
        // One nobody settled within the hour ends it; settled late, it counts from there.
        await c.query(
          `UPDATE social_post
              SET edited_from = NULL, state = 'unknown', provider_ref = NULL, published_at = NULL,
                  slot = 5, post_day = '2001-02-03',
                  claimed_at = '2001-02-03T12:00:00Z', approved_by_name = 'automation', sensitive = false,
                  sensitive_reason = NULL, origin = 'template',
                  approved_by = NULL, approved_at = '2001-02-03T11:00:00Z'
            WHERE id = $1`,
          [target],
        );
        await minute(1, 'social.finish', 'unknown', target);
        expect(await counted()).toBe(0);
        await minute(90, 'social.settle', 'published', target);
        expect(await counted()).toBe(1);
        // Settled within it, the run goes on: the clean ones, and this one twice over.
        await minute(30, 'social.settle', 'published', target);
        expect(await counted()).toBeGreaterThan(1);
      } finally {
        await c.query('ROLLBACK');
        c.release();
      }
    });

    it('lets either console person set how many posts a day each network takes, audited; drafts stay (T-2276)', async () => {
      const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      const sessions = moduleRef.get(PostgresConsoleStore);
      const cookieOf = async (person: SocialActor): Promise<string> => {
        const token = newToken();
        await sessions.createSession(person.id, hashToken(consoleTokenText(token), CONSOLE_SECRET));
        return `fmip_console=${token}`;
      };
      const [byOwner, byMate] = [await cookieOf(owner), await cookieOf(teammate)];
      const set = async (cookie: string, payload: Record<string, unknown>) =>
        app.inject({
          method: 'POST',
          url: '/console/social/daily-limits',
          headers: { cookie },
          payload,
        });
      const view = async () =>
        (
          await app.inject({ method: 'GET', url: '/console/social', headers: { cookie: byMate } })
        ).json<SocialConsoleView>();
      const drafts = async () =>
        (await pool.query(`SELECT id, state FROM social_post ORDER BY id`)).rows;
      const before = await drafts();

      expect((await view()).daily_limits).toEqual([
        { network: 'x', limit: 4, changed_at: null, changed_by: null, reason: null },
        { network: 'instagram', limit: 2, changed_at: null, changed_by: null, reason: null },
      ]);
      for (const payload of [
        { limits: { x: 1 }, reason: 'r' },
        { limits: { x: 6 }, reason: 'r' },
        { limits: { x: '3' }, reason: 'r' },
        { limits: { x: 2.5 }, reason: 'r' },
        { limits: { telegram: 3 }, reason: 'r' },
        { limits: [3], reason: 'r' },
        { reason: 'r' },
        { limits: { x: 3 }, reason: ' ' },
      ]) {
        expect((await set(byMate, payload)).statusCode, JSON.stringify(payload)).toBe(400);
      }
      // Nothing to change: refused, and nothing audited.
      expect((await set(byMate, { limits: { x: 4 }, reason: 'same' })).statusCode).toBe(409);
      expect((await set(byMate, { limits: {}, reason: 'none' })).statusCode).toBe(409);
      expect((await audits('x')).filter((r) => r.action === 'social.daily_limit')).toEqual([]);

      expect(
        (await set(byMate, { limits: { x: 2, instagram: 5 }, reason: 'a busy week' })).statusCode,
      ).toBe(204);
      expect((await set(byOwner, { limits: { x: 3 }, reason: 'a little more' })).statusCode).toBe(
        204,
      );
      const after = await view();
      expect(after.daily_limits).toMatchObject([
        { network: 'x', limit: 3, changed_by: owner.name, reason: 'a little more' },
        { network: 'instagram', limit: 5, changed_by: teammate.name, reason: 'a busy week' },
      ]);
      expect(after.today.networks.map((n) => n.cap)).toEqual([3, 5]);
      expect(await social.dailyLimit('x')).toBe(3);
      // A row a network changed: who, why, and the value before with who had set it (rule 10).
      expect((await audits('x')).filter((r) => r.action === 'social.daily_limit')).toMatchObject([
        {
          actor_id: teammate.id,
          reason: 'a busy week',
          previous: { network: 'x', daily_limit: 4, changed_by: null },
          next: { network: 'x', daily_limit: 2 },
        },
        {
          actor_id: owner.id,
          reason: 'a little more',
          previous: { daily_limit: 2, changed_by: teammate.name, reason: 'a busy week' },
          next: { daily_limit: 3 },
        },
      ]);
      expect(await audits('instagram')).toMatchObject([
        { action: 'social.daily_limit', previous: { daily_limit: 2 }, next: { daily_limit: 5 } },
      ]);
      // No draft is deleted or moved by a change of the number, and the database holds the range.
      expect(await drafts()).toEqual(before);
      await expect(
        pool.query(`UPDATE social_daily_limit SET daily_limit = 6 WHERE network = 'x'`),
      ).rejects.toThrow(/social_daily_limit_range/);
    });

    it("freezes a day's order once: the English order, the stage, the English stories; a later match stands after (T-2276)", async () => {
      const days = moduleRef.get(PostgresSocialDayStore);
      const own = async () =>
        new Map(
          (await days.frozen(['2046-06-10']))
            .filter((m) => fixtures.some((id) => id === m.fixture_id))
            .map((m) => [m.fixture_id, m]),
        );
      const since = new Date(at('00:00'));
      const count = async (id: string, teams: [string, string]): Promise<number | undefined> =>
        (await headlines.storiesNaming([{ id, teams }], since)).get(id);

      await pool.query(`DELETE FROM social_day_match WHERE fixture_id = ANY($1::uuid[])`, [
        fixtures,
      ]);
      const ranked = vi.spyOn(moduleRef.get(FixturesService), 'rankedScores');
      await social.draftCandidates(NOW);
      expect(ranked).toHaveBeenCalled();
      for (const call of ranked.mock.calls) expect(call[1]).toBe('en');
      ranked.mockRestore();
      const first = await own();
      // Every match the scores list holds: a postponed one has left it.
      expect([...first.keys()].sort()).toEqual(
        Object.values(f)
          .filter((id) => id !== f.postponed)
          .sort(),
      );
      // One story names Ashvale, one Dunmere; the story linked to a match only is not counted.
      expect(first.get(f.byFixture)).toMatchObject({ stories: 1, knockout: false });
      expect(first.get(f.sensitive)).toMatchObject({ stories: 1 });

      // Stories published during the day: one of two articles, one Persian, one hidden.
      await headline(`Brookmoor ${RUN} sign a striker`, { type: 'team', id: brook });
      const signing = stories.at(-1)!;
      const more = async (story: string, language: string, team: string): Promise<void> => {
        const { rows } = await pool.query<{ id: string }>(
          `INSERT INTO article (source_id, story_id, external_id, url)
           VALUES ($1, $2, $3, 'https://scripted.test/more') RETURNING id`,
          [source, story, randomUUID()],
        );
        await pool.query(
          `INSERT INTO article_version (article_id, language, version_number, headline, published_at)
           VALUES ($1, $2, 1, 'again', $3)`,
          [rows[0]!.id, language, at('04:00')],
        );
        await pool.query(
          `INSERT INTO article_entity (article_id, entity_type, entity_id) VALUES ($1, 'team', $2)`,
          [rows[0]!.id, team],
        );
      };
      await more(signing, 'en', ash);
      const persian = (
        await pool.query<{ id: string }>(`INSERT INTO story DEFAULT VALUES RETURNING id`)
      ).rows[0]!.id;
      stories.push(persian);
      await more(persian, 'fa', ash);
      // A story an editor hid is no news to the reader.
      await headline(`Calderford ${RUN} in talks`, { type: 'team', id: calder });
      await withTriggersOff(pool, async (c) => {
        await c.query(
          `INSERT INTO story_hidden (story_id, hidden_by, reason) VALUES ($1, $2, 'scripted')`,
          [stories.at(-1), randomUUID()],
        );
      });
      // Ashvale's own story and the signing, which names both sides, once.
      expect(await count(f.byFixture, [ash, brook])).toBe(2);
      expect(await count(f.sensitive, [calder, dun])).toBe(1);
      expect(await headlines.storiesNaming([], since)).toEqual(new Map());

      // A match that joins the day after it was frozen is late; the others stay as they were.
      await pool.query(`DELETE FROM social_day_match WHERE fixture_id = $1`, [f.late]);
      await social.draftCandidates(NOW);
      const second = await own();
      expect(second.get(f.byFixture)).toEqual(first.get(f.byFixture));
      expect(second.get(f.late)).toMatchObject({ late: true, stories: 2 });

      // News that cannot be read: the job goes on, and freezes nothing without the count.
      await pool.query(`DELETE FROM social_day_match WHERE fixture_id = $1`, [f.late]);
      const broken = vi.spyOn(headlines, 'storiesNaming').mockRejectedValue(new Error('down'));
      await expect(social.draftCandidates(NOW)).resolves.toMatchObject({
        skipped: expect.any(Array),
      });
      broken.mockRestore();
      expect((await own()).has(f.late)).toBe(false);
    });

    it('owes the verdict of a published forecast on its own network, off the shortlist too (T-2276)', async () => {
      const store = moduleRef.get(PostgresSocialPostStore);
      const forecastId = (
        await pool.query<{ id: string }>(`SELECT id FROM forecast WHERE fixture_id = $1`, [
          f.finished,
        ])
      ).rows[0]!.id;
      // The forecast of the finished match went out on X as a card; nothing on Instagram.
      await pool.query(`DELETE FROM social_generation_match WHERE fixture_id = $1`, [f.finished]);
      await withTriggersOff(pool, async (c) => {
        await c.query(`DELETE FROM social_post WHERE fixture_id = $1`, [f.finished]);
        await c.query(
          `INSERT INTO social_post (fixture_id, kind, network, state, template_version, body, payload,
                                    inputs, gates, forecast_id, model_version, expires_at,
                                    approved_by, approved_by_name, approved_at, post_day, slot,
                                    claimed_at, provider_ref, published_at)
           SELECT $1::uuid, kind, 'x', 'published', template_version, body, payload, inputs, gates,
                  $2::uuid, model_version, $3::timestamptz, $4::uuid, $5::text, $6::timestamptz,
                  DATE '2046-06-10', 1, $6::timestamptz, $7::text, $6::timestamptz
             FROM social_post WHERE fixture_id = $8 AND kind = 'forecast_pre_match' LIMIT 1`,
          [
            f.finished,
            forecastId,
            at('09:00'),
            owner.id,
            owner.name,
            at('07:30'),
            `buf-f-${RUN}`,
            f.forecast,
          ],
        );
        await c.query(`UPDATE fixture SET updated_at = $2 WHERE id = $1`, [
          f.finished,
          at('00:00'),
        ]);
      });
      expect((await posts(f.finished)).map((p) => `${p.kind}:${p.state}`)).toEqual([
        'forecast_pre_match:published',
      ]);

      // Off the day's shortlist: only what it owes is drafted, on X alone.
      const off = vi
        .spyOn(social as unknown as { listed: () => Set<string> }, 'listed')
        .mockReturnValue(new Set());
      await social.draftCandidates(NOW);
      const drafted = (await posts(f.finished)).filter((p) => p.state === 'pending_approval');
      expect(drafted.map((p) => `${p.kind}:${p.network}`)).toEqual(['model_verdict:x']);
      // A person's own "leave this match out" stands.
      await social.chooseMatch(teammate, f.finished, 'skip', 'not this one');
      await withTriggersOff(pool, async (c) => {
        await c.query(`DELETE FROM social_post WHERE id = $1`, [drafted[0]!.id]);
      });
      await social.draftCandidates(NOW);
      expect((await posts(f.finished)).map((p) => p.kind)).toEqual(['forecast_pre_match']);
      off.mockRestore();

      // On the list it is drafted on both networks, and only X's verdict is owed.
      await social.chooseMatch(teammate, f.finished, 'add', 'in again');
      await social.draftCandidates(NOW);
      for (const network of ['x', 'instagram'] as const) {
        const verdict = await live(f.finished, 'model_verdict', network);
        expect((await social.approve(verdict.id, owner, NOW)).ok).toBe(true);
        const row = (await store.publishable(network, NOW)).find((r) => r.id === verdict.id);
        expect(row).toMatchObject({
          announced: network === 'x',
          late: false,
          stories: 1,
          knockout: false,
        });
      }
    });

    it('keeps and logs once that a network cannot be posted to, and the console says so (T-2276)', async () => {
      expect((await social.setKey(owner, KEY)).ok).toBe(true);
      expect((await store().publishable('x', PUBLISH_AT)).some((r) => r.state === 'approved')).toBe(
        true,
      );
      const noX = (async (url: unknown, init?: RequestInit) => {
        if (!String(init?.body).includes('FmipChannels')) {
          return stubBuffer(url as string, init);
        }
        return new Response(
          JSON.stringify({
            data: { channels: [{ id: 'ch-x', service: 'twitter', isDisconnected: true }] },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }) as typeof fetch;
      // Buffer read afresh at each look, by the job's own clock: the record keeps the time of the read.
      let clock = PUBLISH_AT;
      const job = new SocialPublishingScheduler(
        social,
        store(),
        new BufferPublisher(store(), BOX, noX, {
          minGapMs: 0,
          channelsTtlMs: 0,
          clock: () => clock.getTime(),
        }),
        { origin: ORIGIN },
      );
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const later = new Date(PUBLISH_AT.getTime() + 5 * 60_000);
      const before = creates().length;
      for (const when of [PUBLISH_AT, later]) {
        clock = when;
        expect(await job.publishDue('x', when)).toEqual({ kind: 'not_ready', reason: 'channel' });
      }
      const said = warn.mock.calls.filter(
        ([, context]) =>
          (context as { event?: string } | undefined)?.event === 'social.network_not_ready',
      );
      warn.mockRestore();
      expect(said).toHaveLength(1);
      expect(said[0]![1]).toMatchObject({ network: 'x', reason: 'channel_none' });
      expect(creates().length).toBe(before);

      // Since the first time it was seen, looked at again since; Instagram untouched.
      const asked = bufferSeen.length;
      const { networks } = (
        await social.consoleView(
          { name: owner.name, owner: true },
          await scheduler().health(later),
          later,
        )
      ).health;
      expect(networks.find((n) => n.network === 'x')!.readiness).toEqual({
        reason: 'channel_none',
        since: PUBLISH_AT.toISOString(),
        checked_at: later.toISOString(),
      });
      // Reading the page asks Buffer nothing.
      expect(bufferSeen.length).toBe(asked);
    });
  },
);
