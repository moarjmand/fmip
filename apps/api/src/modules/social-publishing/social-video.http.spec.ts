import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import type { ModelProbabilities } from '@fmip/contracts';
import { SOCIAL_VIDEO_EXAMPLE_RESULT } from '@fmip/contracts/console';
import { PostgresSocialUsageStore } from './internal/social-usage-store';

const MEASURE = { render_ms: 40_123, cpu_ms: 61_500, peak_memory_bytes: 734_003_200 };
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { CONSOLE_OPTIONS } from '../agents-console/agents-console.controller';
import { MODEL_CLIENT, ModelClient } from '../forecast/forecast.service';
import { PostgresForecastStore } from '../forecast/internal/forecast-store';
import { DEFAULT_IDENTITY_OPTIONS, IDENTITY_OPTIONS } from '../identity/identity.service';
import { CaptureMailer, MAILER } from '../identity/internal/mailer';
import { IngestRunsService } from '../ingestion/ingest-runs.service';
import { NewsHeadlines } from '../news/news-headlines.service';
import { PostgresSocialPostStore } from './internal/social-post-store';
import { PostgresSocialVideoStore } from './internal/social-video-store';
import { StandInVideoRenderer } from './internal/stand-in-video-renderer';
import {
  VIDEO_PREVIEW_LEAD_MS,
  VIDEO_RENDER_GIVE_UP_MS,
  cardDueMeanwhile,
  propsIdentity,
  videoDeadline,
  videoPlan,
} from './internal/video-facts';
import { SocialPublishingModule } from './social-publishing.module';
import { EvaluationService } from '../forecast/evaluation.service';
import {
  SOCIAL_OPTIONS,
  SocialPublishingService,
  consolePost,
  recentIsoWeeks,
} from './social-publishing.service';
import { VIDEO_RENDERER } from './video-renderer.port';
import { LANGUAGE_MODEL } from '../intelligence/intelligence.port';

const directorCalls: string[] = [];

/**
 * T-1938 against the real schema (D-454): with the video path on, a match's
 * forecast and result wait for their clips; a rendered clip's post is drafted
 * with its video, a failed or late one's card instead, never both; a clip is
 * frozen when it is stored; every change of a clip's state is audited.
 *
 * The matches are on 2045-03-14 in a competition and season of this run's
 * own, and the job is run "at" 13:00 London that day. The renderer is the
 * stand-in (no queue, no Remotion): the spec decides what each render becomes.
 *
 * The day is before `social-publishing.http.spec.ts`'s (2046-06-10), which may
 * run beside this file: the job expires every post past its validity by the
 * clock it is given, so this file's clock must never pass that file's posts.
 * That file's clock passes this one's, so nothing here asserts that a post is
 * still waiting: only which post a match has, and with which clip.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const MODEL = `sv-${RUN}@1.0.0`;
const at = (hhmm: string): string => `2045-03-14T${hhmm}:00Z`; // London is on GMT
const NOW = new Date(at('13:00'));
const later = (minutes: number): Date => new Date(NOW.getTime() + minutes * 60_000);
const ORIGIN = 'https://stadiomind.test';

describe('a clip from a card payload', () => {
  const forecast = {
    kind: 'forecast_pre_match' as const,
    fixture_id: '6f1c2a34-9b7d-4e21-8c55-0a1b2c3d4e5f',
    competition: { id: 'c', name: 'Social League' },
    round: null,
    kick_off: at('18:00'),
    home: { id: 'h', name: 'Ashvale', short_name: 'Ashvale', code: 'ASH', colour: '#7a263a' },
    away: { id: 'a', name: 'Brookmoor', short_name: null, code: null, colour: null },
    model: {
      name: 'The Stadiomind model' as const,
      version: 'dixon-coles-elo@0.7.0',
      forecast_id: 'f',
      computed_at: at('11:00'),
    },
    percent: { home: 40, draw: 30, away: 30 },
  };

  it('is the preview of a forecast card: the stored figures, the model named, no id of a team', () => {
    const plan = videoPlan(forecast, 'Ashvale v Brookmoor', NOW)!;
    expect(plan.format).toBe('matchday-preview');
    expect(plan.props).toEqual({
      format: 'matchday-preview',
      locale: 'en',
      fixture_id: forecast.fixture_id,
      competition: { name: { en: 'Social League' }, round: null },
      home: { name: { en: 'Ashvale' }, code: 'ASH', colour: '#7a263a' },
      away: { name: { en: 'Brookmoor' }, code: null },
      kickoff_at: at('18:00'),
      as_of: NOW.toISOString(),
      prediction: {
        product: 'statistical_model',
        // The frame writes `<name>@<version>`: the name and the whole stored version, as the card.
        model: {
          name: 'The Stadiomind model · dixon-coles-elo',
          version: '0.7.0',
          computed_at: at('11:00'),
        },
        percent: { home: 40, draw: 30, away: 30 },
      },
    });
    expect(plan.script).toEqual({
      variant: 'fixed',
      scenes: ['fixture', 'probabilities', 'model'],
      emphasis: null,
      caption: 'Ashvale v Brookmoor',
    });
    expect(plan.facts).toMatchObject({
      coverage: 'available',
      product: 'statistical_model',
      forecast: { id: 'f', model_version: 'dixon-coles-elo@0.7.0', percent: forecast.percent },
    });
  });

  it('has no preview once kick-off has come, or of a forecast from its own future', () => {
    expect(videoPlan(forecast, 'x', new Date(at('18:00')))).toBeNull();
    expect(videoPlan(forecast, 'x', new Date(at('10:59')))).toBeNull();
  });

  it('draws the timeline only when the card lists every goal, and has no clip for a verdict', () => {
    const result = {
      kind: 'result' as const,
      fixture_id: forecast.fixture_id,
      competition: forecast.competition,
      round: null,
      kick_off: at('09:00'),
      home: forecast.home,
      away: forecast.away,
      score: { home: 2, away: 1 },
      after_extra_time: false,
      penalties: null,
      half_time: null,
      goals: null,
    };
    expect(videoPlan(result, 'x', NOW)!.script.scenes).toEqual(['fixture', 'score']);
    const listed = videoPlan(
      {
        ...result,
        goals: [{ side: 'home', player: 'A. One', minute: 12, added: null, kind: 'goal' }],
      },
      'x',
      NOW,
    )!;
    expect(listed.script.scenes).toEqual(['fixture', 'score', 'timeline']);
    expect(listed.props).toMatchObject({
      goals: [{ side: 'home', player: { en: 'A. One' }, minute: 12, added: null, kind: 'goal' }],
    });
    expect(videoPlan({ ...forecast, kind: 'model_verdict' } as never, 'x', NOW)).toBeNull();
  });

  it('compares two plans by their props, whatever the instant and the order of the keys', () => {
    const a = videoPlan(forecast, 'x', NOW)!.props;
    const b = videoPlan(forecast, 'x', later(30))!.props;
    expect(propsIdentity(a)).toBe(propsIdentity(b));
    expect(propsIdentity(JSON.parse(JSON.stringify(a, Object.keys(a).reverse())))).not.toBe('');
    const moved = videoPlan({ ...forecast, percent: { home: 41, draw: 29, away: 30 } }, 'x', NOW)!;
    expect(propsIdentity(moved.props)).not.toBe(propsIdentity(a));
  });
});

describe('how long a clip is waited for (T-2283, D-571)', () => {
  it('ends a result at the close of the next London morning window, whenever it was played', () => {
    const until = (kickOff: string) => videoDeadline('full-time-result', kickOff).toISOString();
    expect(until('2026-12-24T11:30:00Z')).toBe('2026-12-25T08:15:00.000Z');
    // Kicked off at 23:30 on the 24th: the morning of the 25th.
    expect(until('2026-12-24T23:30:00Z')).toBe('2026-12-25T08:15:00.000Z');
    // The clocks go forward in the night of 28 to 29 March 2026: 08:15 is 07:15 UTC.
    expect(until('2026-03-28T19:45:00Z')).toBe('2026-03-29T07:15:00.000Z');
  });

  it('leaves the preview as it was, ninety minutes before kick-off', () => {
    expect(videoDeadline('matchday-preview', '2026-12-24T11:30:00Z').toISOString()).toBe(
      '2026-12-24T10:00:00.000Z',
    );
  });

  it('lets a result’s card be drafted after two hours, and never a preview’s before its deadline', () => {
    expect(cardDueMeanwhile('full-time-result', NOW, later(119))).toBe(false);
    expect(cardDueMeanwhile('full-time-result', NOW, later(120))).toBe(true);
    expect(cardDueMeanwhile('matchday-preview', NOW, later(600))).toBe(false);
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'social videos: the API’s path',
  () => {
    let moduleRef: TestingModule;
    let pool: Pool;
    let social: SocialPublishingService;
    const live = { inPlay: 0 as number | null };
    const renderer = new StandInVideoRenderer(() => Promise.resolve(live.inPlay));
    const competition = randomUUID();
    const season = randomUUID();
    const [ash, brook] = [randomUUID(), randomUUID()];
    const f = {
      preview: randomUUID(),
      result: randomUUID(),
      noForecast: randomUUID(),
      soon: randomUUID(),
      busy: randomUUID(),
      edited: randomUUID(),
      late: randomUUID(),
    };
    const fixtures = Object.values(f);
    const AB: [string, string] = [ash, brook];

    interface ClipRow {
      id: string;
      format: string;
      aspect: string;
      state: string;
      props: Record<string, unknown>;
      error: string | null;
    }
    const clips = async (fixture: string): Promise<ClipRow[]> =>
      (
        await pool.query<ClipRow>(
          `SELECT id, format, aspect, state, props, error FROM social_video
            WHERE fixture_id = $1 ORDER BY created_at, aspect`,
          [fixture],
        )
      ).rows;
    const posts = async (fixture: string) =>
      (
        await pool.query<{
          id: string;
          kind: string;
          network: string;
          state: string;
          video_id: string | null;
          body: string;
          inputs: Record<string, unknown>;
        }>(
          `SELECT id, kind, network, state, video_id, body, inputs FROM social_post
            WHERE fixture_id = $1 ORDER BY created_at, network`,
          [fixture],
        )
      ).rows;
    const actions = async (target: string): Promise<string[]> =>
      (
        await pool.query<{ action: string; actor_name: string; actor_id: string | null }>(
          `SELECT action, actor_name, actor_id FROM console_audit
            WHERE target_type = 'social_video' AND target_id = $1 ORDER BY created_at, id`,
          [target],
        )
      ).rows.map((r) => {
        expect(r.actor_name).toBe('automation');
        expect(r.actor_id).toBeNull();
        return r.action;
      });

    /**
     * The two waits of T-2283 end with posts still waiting, which the later clock of
     * `social-publishing.http.spec.ts` would expire: they are in 2047, past both files' clocks.
     */
    /** A console person of this run's own, who decides on a card (T-2283). */
    const actor = { id: randomUUID(), name: `sv-person-${RUN}` };
    const expiry = async (id: string): Promise<string> =>
      (
        await pool.query<{ expires_at: Date }>(`SELECT expires_at FROM social_post WHERE id = $1`, [
          id,
        ])
      ).rows[0]!.expires_at.toISOString();
    async function fixture(
      id: string,
      status: string,
      kickoff: string,
      score: [number, number] | null,
    ): Promise<void> {
      await pool.query(
        `INSERT INTO fixture (id, season_id, round, kickoff_at, status, updated_at)
         VALUES ($1, $2, 'Video test', $3, $4, $5)`,
        [id, season, kickoff, status, at('11:30')],
      );
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
        [id, AB[0], AB[1]],
      );
      if (score !== null) {
        await pool.query(
          `INSERT INTO fixture_score (fixture_id, kind, home, away, updated_at)
           VALUES ($1, 'current', $2, $3, $4), ($1, 'full_time', $2, $3, $4)`,
          [id, score[0], score[1], at('11:30')],
        );
      }
    }
    async function forecast(id: string, kickoff: string, computed: string, p: ModelProbabilities) {
      await new PostgresForecastStore(pool).record({
        fixtureId: id,
        kind: 'early',
        role: 'published',
        modelId: MODEL,
        request: {
          fixture_id: id,
          home_team_id: ash,
          away_team_id: brook,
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
            fit_date: '2045-03-01',
            matches_used: 100,
            elo_used: true,
            history_from: '2042-03-01',
            data_completeness: 'available',
          },
        },
        unavailable: null,
      });
    }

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
        .useValue({ secret: 'social-video-secret-'.repeat(3), cookieSecure: false })
        .overrideProvider(MODEL_CLIENT)
        .useValue(
          new ModelClient({
            baseUrl: 'http://model.test',
            fetchImpl: () => Promise.reject(new Error('unused')),
          }),
        )
        .overrideProvider(SOCIAL_OPTIONS)
        .useValue({
          origin: ORIGIN,
          shortlist: 10,
        })
        .overrideProvider(VIDEO_RENDERER)
        .useValue(renderer)
        // The clips' director's model (T-1939): adds one plain line to the template's caption.
        .overrideProvider(LANGUAGE_MODEL)
        .useValue({
          model: {
            provider: 'scripted',
            model: 'scripted-director',
            complete: async (request: { prompt: string }) => {
              directorCalls.push(request.prompt);
              const template = request.prompt.split('Template caption:\n')[1] ?? '';
              return {
                text: JSON.stringify({ caption: `${template}\nBig night ahead.` }),
                model: 'scripted-director',
                stop: 'end_turn',
                input_tokens: 300,
                output_tokens: 80,
              };
            },
          },
        })
        .compile();
      await moduleRef.init();
      social = moduleRef.get(SocialPublishingService);
      // This file's clock is in 2045: it would expire the posts of every file running beside it,
      // and fail on one whose forecast that file is taking away. No test here is about expiry.
      vi.spyOn(moduleRef.get(PostgresSocialPostStore), 'expireDue').mockResolvedValue(0);
      // The fixtures list read in full an hour before "now": forecast posts are fresh.
      vi.spyOn(moduleRef.get(IngestRunsService), 'lastGlobalRead').mockResolvedValue({
        at: new Date(at('12:00')),
        heldFixtureIds: [],
      });
      // No headline touches these matches: nothing is sensitive.
      vi.spyOn(moduleRef.get(NewsHeadlines), 'recent').mockResolvedValue([]);
      pool = new Pool({ connectionString: DATABASE_URL });

      await pool.query(
        `INSERT INTO console_user (id, username, display_name, password_hash)
         VALUES ($1, $2, 'Person', 'h')`,
        [actor.id, actor.name],
      );
      await pool.query(
        `INSERT INTO competition (id, country_id, name, kind, scope, gender)
         VALUES ($1, NULL, $2, 'league', 'international', 'men')`,
        [competition, `Video League ${RUN}`],
      );
      await pool.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
         VALUES ($1, $2, '2044/45', DATE '2044-08-01', DATE '2045-07-31', false)`,
        [season, competition],
      );
      await pool.query(
        `INSERT INTO coverage_profile (season_id, module, state, provider, note)
         VALUES ($1, 'scores', 'available', 'api_football', 'social videos test')`,
        [season],
      );
      await pool.query(
        `INSERT INTO team (id, name, short_name, code, kind, gender) VALUES
         ($1, $3, 'Ashvale', NULL, 'club', 'men'), ($2, $4, 'Brookmoor', NULL, 'club', 'men')`,
        [ash, brook, `Ashvale ${RUN}`, `Brookmoor ${RUN}`],
      );
      await fixture(f.preview, 'scheduled', at('18:00'), null);
      await fixture(f.result, 'finished', at('09:00'), [2, 1]);
      await fixture(f.noForecast, 'scheduled', at('18:30'), null);
      // Kicks off in an hour: too late for a clip, its card goes out at once.
      await fixture(f.soon, 'scheduled', at('14:00'), null);
      await forecast(f.preview, at('18:00'), at('11:00'), { home: 0.4, draw: 0.3, away: 0.3 });
      await forecast(f.soon, at('14:00'), at('11:00'), { home: 0.5, draw: 0.3, away: 0.2 });
    });

    afterAll(async () => {
      if (pool === undefined) return;
      const videos = await pool.query<{ id: string }>(
        `SELECT id::text FROM social_video WHERE fixture_id = ANY($1::uuid[])`,
        [fixtures],
      );
      const drafted = await pool.query<{ id: string }>(
        `SELECT id::text FROM social_post WHERE fixture_id = ANY($1::uuid[])`,
        [fixtures],
      );
      await withTriggersOff(pool, async (c) => {
        await c.query(`DELETE FROM console_audit WHERE target_id = ANY($1::text[])`, [
          [...videos.rows, ...drafted.rows].map((r) => r.id),
        ]);
        await c.query(`DELETE FROM social_post WHERE fixture_id = ANY($1::uuid[])`, [fixtures]);
        await c.query(`DELETE FROM social_video WHERE fixture_id = ANY($1::uuid[])`, [fixtures]);
        for (const id of fixtures) {
          await c.query(`DELETE FROM forecast WHERE fixture_id = $1`, [id]);
          await c.query(`DELETE FROM input_snapshot WHERE fixture_id = $1`, [id]);
        }
        await c.query(`DELETE FROM model_version WHERE model_id = $1`, [MODEL]);
      });
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures]);
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [[ash, brook]]);
      await pool.query(`DELETE FROM season WHERE id = $1`, [season]);
      await pool.query(`DELETE FROM competition WHERE id = $1`, [competition]);
      await pool.query(`DELETE FROM console_user WHERE id = $1`, [actor.id]);
      await pool.end();
      await moduleRef.close();
    });

    it('queues a clip per network for what is available, and drafts no post while it waits', async () => {
      const report = await social.draftCandidates(NOW);
      expect(report.videos).toEqual({ queued: 4, waiting: 4 });

      // The preview and the result each wait for two clips: Instagram's 9:16 and X's 4:5.
      for (const [fixture, format] of [
        [f.preview, 'matchday-preview'],
        [f.result, 'full-time-result'],
      ] as const) {
        const stored = await clips(fixture);
        expect(stored.map((c) => [c.format, c.aspect, c.state])).toEqual([
          [format, '4:5', 'queued'],
          [format, '9:16', 'queued'],
        ]);
        expect(await posts(fixture)).toEqual([]);
        expect(await actions(stored[0]!.id)).toEqual(['social.video_queue']);
      }
      // No forecast is shown for this match: its gate fails, so no clip is queued for it.
      expect(await clips(f.noForecast)).toEqual([]);
      expect(report.skipped).toContainEqual({
        fixture_id: f.noForecast,
        kind: 'forecast_pre_match',
        reason: expect.stringMatching(/^gates:/) as string,
      });
      // Too close to kick-off for a clip: the card is drafted at once, and nothing is queued.
      expect(await clips(f.soon)).toEqual([]);
      expect((await posts(f.soon)).map((p) => [p.kind, p.network, p.video_id]).sort()).toEqual([
        ['forecast_pre_match', 'instagram', null],
        ['forecast_pre_match', 'x', null],
      ]);

      // Running it again queues nothing new.
      const again = await social.draftCandidates(later(1));
      expect(again.videos).toEqual({ queued: 0, waiting: 4 });
      expect(await clips(f.preview)).toHaveLength(2);
    });

    it('hands the renderer one clip at a time, only in the quiet window, with the stored props', async () => {
      live.inPlay = 2;
      const held = await social.advanceVideos(later(2));
      expect(held).toMatchObject({ started: null, refused: 'outside_window: match_in_play' });
      expect(renderer.started).toEqual([]);

      live.inPlay = 0;
      const first = await social.advanceVideos(later(3));
      expect(first!.started).not.toBeNull();
      expect(renderer.started).toHaveLength(1);
      const job = renderer.started[0]!;
      const row = (
        await pool.query<{
          state: string;
          props: Record<string, unknown>;
          format: string;
          aspect: string;
        }>(`SELECT state, props, format, aspect FROM social_video WHERE id = $1`, [job.videoId])
      ).rows[0]!;
      expect(row.state).toBe('rendering');
      // The job is the stored row and nothing else, so rendering it again renders the same clip.
      expect(job.props).toEqual(row.props);
      expect([job.composition, job.aspect]).toEqual([row.format, row.aspect]);

      // While it renders nothing else is handed over.
      const second = await social.advanceVideos(later(4));
      expect(second).toMatchObject({ started: null, rendered: 0 });
      expect(renderer.started).toHaveLength(1);
      expect(await actions(job.videoId)).toEqual(['social.video_queue', 'social.video_start']);
    });

    it('drafts the video post once its clip is rendered, and never the card beside it', async () => {
      const job = renderer.started[0]!;
      const fixture = (job.props as { fixture_id: string }).fixture_id;
      const network = job.aspect === '9:16' ? 'instagram' : 'x';
      // The worker's measure of its container (T-2146) is stored with the outcome.
      renderer.finish(job.videoId, { ...SOCIAL_VIDEO_EXAMPLE_RESULT, measure: MEASURE });
      const advanced = await social.advanceVideos(later(6));
      expect(advanced).toMatchObject({ rendered: 1 });
      expect(
        (await pool.query(`SELECT measure FROM social_video WHERE id = $1`, [job.videoId])).rows[0],
      ).toEqual({ measure: MEASURE });
      // What the desk used today (London), as the console shows it: this clip counted and
      // measured, its file on the disk, its cost summed. Other files' rows may add to it.
      const usage = await moduleRef.get(PostgresSocialUsageStore).usage(new Date());
      expect(usage.days).toHaveLength(30);
      const today = usage.days[0]!;
      expect(today.clips.rendered).toBeGreaterThanOrEqual(1);
      expect(today.clips.measured).toBeGreaterThanOrEqual(1);
      expect(today.render_ms).toBeGreaterThanOrEqual(MEASURE.render_ms);
      expect(today.cpu_ms).toBeGreaterThanOrEqual(MEASURE.cpu_ms);
      expect(today.peak_memory_bytes).toBeGreaterThanOrEqual(MEASURE.peak_memory_bytes);
      expect(usage.disk.files).toBeGreaterThanOrEqual(1);
      expect(usage.disk.bytes).toBeGreaterThanOrEqual(SOCIAL_VIDEO_EXAMPLE_RESULT.bytes);
      expect(usage.measured_since).not.toBeNull();
      // A day with nothing recorded counts zeros, and an unmeasured cost is null, not zero.
      const quiet = usage.days[29]!;
      expect(quiet.posts).toEqual({ card: 0, clip: 0 });
      expect(quiet.render_ms).toBeNull();
      // The server's language-model calls (T-2150), by purpose, today.
      const { rows: inserted } = await pool.query<{ id: string }>(
        `INSERT INTO llm_call (purpose, provider, model, outcome, input_tokens, output_tokens, duration_ms)
         VALUES ('social_script', 'mistral', 'ministral-14b-latest', 'completed', 700, 90, 1200),
                ('social_script', 'mistral', 'ministral-14b-latest', 'failed', 0, 0, 300)
         RETURNING id`,
      );
      try {
        const withLlm = await moduleRef.get(PostgresSocialUsageStore).usage(new Date());
        expect(withLlm.llm!.since).not.toBeNull();
        expect(withLlm.llm!.days).toHaveLength(30);
        const script = withLlm.llm!.days[0]!.purposes.find((u) => u.purpose === 'social_script')!;
        expect(script.calls).toBeGreaterThanOrEqual(2);
        expect(script.failed).toBeGreaterThanOrEqual(1);
        expect(script.input_tokens).toBeGreaterThanOrEqual(700);
        expect(script.output_tokens).toBeGreaterThanOrEqual(90);
      } finally {
        await pool.query(`DELETE FROM llm_call WHERE id = ANY($1::bigint[])`, [
          inserted.map((r) => r.id),
        ]);
      }
      expect(advanced!.started).not.toBeNull(); // the next clip takes its turn
      expect(await actions(job.videoId)).toEqual([
        'social.video_queue',
        'social.video_start',
        'social.video_rendered',
      ]);

      await social.draftCandidates(later(6));
      const drafted = (await posts(fixture)).filter((p) => p.network === network);
      expect(drafted).toHaveLength(1);
      const post = drafted[0]!;
      expect(post.video_id).toBe(job.videoId);
      expect(post.kind).toBe(`video_${job.composition.replaceAll('-', '_')}`);
      expect(post.inputs['video']).toEqual({
        id: job.videoId,
        sha256: SOCIAL_VIDEO_EXAMPLE_RESULT.sha256,
      });
      // Its caption is the one frozen with the clip.
      const script = (
        await pool.query<{ script: { caption: string } }>(
          `SELECT script FROM social_video WHERE id = $1`,
          [job.videoId],
        )
      ).rows[0]!.script;
      expect(post.body).toBe(script.caption);

      // What the publisher would send for it (T-1941): the clip's public address on our
      // own origin, and the frame of its network (Instagram 9:16, X 4:5).
      expect(await social.clipMedium({ video_id: job.videoId })).toEqual({
        kind: 'video',
        url: `${ORIGIN}/social-videos/${job.videoId}/video.mp4`,
        posterUrl: `${ORIGIN}/social-videos/${job.videoId}/poster.png`,
        durationMs: SOCIAL_VIDEO_EXAMPLE_RESULT.duration_ms,
        bytes: SOCIAL_VIDEO_EXAMPLE_RESULT.bytes,
        width: 1080,
        height: network === 'instagram' ? 1920 : 1350,
      });
      expect(await social.clipMedium({ video_id: null })).toBeNull();

      // Drafted once: another run adds neither a second video post nor the card.
      await social.draftCandidates(later(7));
      expect((await posts(fixture)).filter((p) => p.network === network)).toHaveLength(1);
    });

    it('drafts the card post instead when the render fails, and never the video post', async () => {
      const job = renderer.started[1]!;
      const fixture = (job.props as { fixture_id: string }).fixture_id;
      const network = job.aspect === '9:16' ? 'instagram' : 'x';
      const cardKind = job.composition === 'matchday-preview' ? 'forecast_pre_match' : 'result';
      renderer.fail(job.videoId, 'Render timed out after 180 s');
      expect(await social.advanceVideos(later(8))).toMatchObject({ failed: 1 });
      const failed = (await clips(fixture)).find((c) => c.id === job.videoId)!;
      expect([failed.state, failed.error]).toEqual(['failed', 'Render timed out after 180 s']);
      expect(await actions(job.videoId)).toEqual([
        'social.video_queue',
        'social.video_start',
        'social.video_fail',
      ]);

      await social.draftCandidates(later(8));
      const drafted = (await posts(fixture)).filter((p) => p.network === network);
      expect(drafted.map((p) => [p.kind, p.video_id])).toEqual([[cardKind, null]]);
      // And no new clip is queued for a card that already stands.
      await social.draftCandidates(later(9));
      expect((await clips(fixture)).filter((c) => c.aspect === job.aspect)).toHaveLength(1);
    });

    it('keeps a stored clip as it was when the forecast changes, and plans a new one', async () => {
      // One of the preview's clips is with the renderer by now, the other still queued.
      const before = (await clips(f.preview)).filter((c) => c.state === 'queued');
      expect(before.length).toBeGreaterThan(0);
      const frozen = before[0]!;

      await forecast(f.preview, at('18:00'), at('13:05'), { home: 0.6, draw: 0.25, away: 0.15 });
      await social.draftCandidates(later(11));

      const after = await clips(f.preview);
      const old = after.find((c) => c.id === frozen.id)!;
      // The stored row was not rewritten: its props are the first forecast's.
      expect(old.props).toEqual(frozen.props);
      expect(old.state).toBe('discarded');
      expect((old.props['prediction'] as { percent: unknown }).percent).toEqual({
        home: 40,
        draw: 30,
        away: 30,
      });
      const renewed = after.find((c) => c.aspect === frozen.aspect && c.state === 'queued')!;
      expect(renewed.id).not.toBe(frozen.id);
      expect((renewed.props['prediction'] as { percent: unknown }).percent).toEqual({
        home: 60,
        draw: 25,
        away: 15,
      });
      expect(await actions(frozen.id)).toEqual(['social.video_queue', 'social.video_discard']);
      // The database itself refuses a change of the stored props.
      await expect(
        pool.query(
          `UPDATE social_video SET props = jsonb_set(props, '{locale}', '"fa"') WHERE id = $1`,
          [renewed.id],
        ),
      ).rejects.toThrow(/frozen once stored/);
    });

    it('gives up a clip that is late, or whose render never answers, and its card goes out', async () => {
      // A render handed over and never answered is given up after ten minutes.
      // The render of the discarded clip ends at the renderer; nothing of it is recorded.
      for (const job of renderer.started.slice(2)) renderer.fail(job.videoId, 'scripted');
      const started = renderer.started.length;
      const handed = await social.advanceVideos(later(12));
      expect(handed!.started).not.toBeNull();
      expect(renderer.started).toHaveLength(started + 1);
      const silent = renderer.started[started]!;
      const gaveUp = await social.advanceVideos(
        new Date(later(12).getTime() + VIDEO_RENDER_GIVE_UP_MS + 60_000),
      );
      expect(gaveUp!.late).toBeGreaterThanOrEqual(1);
      expect((await clips(f.preview)).find((c) => c.id === silent.videoId)!.state).toBe('failed');

      // Ninety minutes before kick-off the preview's other clip is late too.
      const deadline = new Date(Date.parse(at('18:00')) - VIDEO_PREVIEW_LEAD_MS);
      live.inPlay = 5; // nothing can be handed over meanwhile
      await social.advanceVideos(deadline);
      const left = (await clips(f.preview)).filter((c) =>
        ['queued', 'rendering'].includes(c.state),
      );
      expect(left).toEqual([]);
      const late = (await clips(f.preview)).filter((c) => c.error?.startsWith('late:'));
      expect(late.length).toBeGreaterThanOrEqual(2);

      await social.draftCandidates(deadline);
      const drafted = await posts(f.preview);
      // Each network has its post, a clip's or the card's, and never both.
      expect(drafted.map((p) => p.network).sort()).toEqual(['instagram', 'x']);
      live.inPlay = 0;
    });

    it('shows a clip’s post in the console’s queue with its clip: what it is, its script and its facts (T-1940)', async () => {
      const video = (
        await pool.query<{ id: string; video_id: string }>(
          `SELECT id, video_id FROM social_post
            WHERE fixture_id = ANY($1::uuid[]) AND video_id IS NOT NULL`,
          [fixtures],
        )
      ).rows;
      expect(video.length).toBeGreaterThan(0);
      const store = moduleRef.get(PostgresSocialPostStore);
      const listed = [...(await store.consoleQueue()), ...(await store.consoleHistory(500))];
      for (const post of video) {
        const row = listed.find((p) => p.id === post.id)!;
        expect(row.video_id).toBe(post.video_id);
        const clip = (await moduleRef.get(PostgresSocialVideoStore).byIds([post.video_id]))[0]!;
        const shown = consolePost(row, clip);
        expect(shown.video).toMatchObject({
          id: post.video_id,
          origin: 'template',
          duration_ms: SOCIAL_VIDEO_EXAMPLE_RESULT.duration_ms,
          bytes: SOCIAL_VIDEO_EXAMPLE_RESULT.bytes,
          file_deleted: false,
        });
        expect(shown.video!.script.caption).toBe(shown.body);
        expect(shown.video!.facts).toMatchObject({ coverage: 'available' });
        expect(shown.kind).toMatch(/^video_/);
      }
      // Every kind has its level for the console: the cards' first, then the clips'.
      expect((await store.automation()).map((a) => a.kind)).toEqual([
        'forecast_pre_match',
        'model_verdict',
        'result',
        'video_full_time_result',
        'video_matchday_preview',
        'video_weekly_model_check',
      ]);
    });

    it('draws a clip again when its post awaits a person and an older template drew it (T-2143)', async () => {
      // A clip's post of this file, awaiting a person (the other file's runs may have
      // expired it by now: it is put back, valid long after this file's clock).
      const post = (
        await pool.query<{
          id: string;
          video_id: string;
          fixture_id: string;
          network: string;
          template_version: string;
        }>(
          `SELECT id, video_id, fixture_id, network, template_version FROM social_post
            WHERE fixture_id = ANY($1::uuid[]) AND video_id IS NOT NULL
            ORDER BY created_at LIMIT 1`,
          [fixtures],
        )
      ).rows[0]!;
      const set = async (template: string) =>
        withTriggersOff(pool, async (c) => {
          await c.query(
            `UPDATE social_post SET state = 'pending_approval', expires_at = '2099-01-01T00:00:00Z',
                    template_version = $2
              WHERE id = $1`,
            [post.id, template],
          );
        });
      const stateOf = async (table: 'social_post' | 'social_video', id: string) =>
        (await pool.query<{ state: string }>(`SELECT state FROM ${table} WHERE id = $1`, [id]))
          .rows[0]!.state;

      // The format's current template: another run keeps it.
      await set(post.template_version);
      await social.draftCandidates(later(8));
      expect(await stateOf('social_post', post.id)).toBe('pending_approval');

      // Another template than the format's current one drew it (the number is the format's own).
      await set(post.template_version.replace(/@\d+$/, '@99'));
      await social.draftCandidates(later(9));
      expect(
        (await pool.query(`SELECT state, last_error FROM social_post WHERE id = $1`, [post.id]))
          .rows[0],
      ).toEqual({ state: 'superseded', last_error: "the clip's template changed" });
      expect(await stateOf('social_video', post.video_id)).toBe('discarded');
      // A new clip is planned in its place, and nothing is drafted while it waits.
      const aspect = post.network === 'x' ? '4:5' : '9:16';
      const again = (await clips(post.fixture_id)).filter(
        (c) => c.id !== post.video_id && c.state === 'queued' && c.aspect === aspect,
      );
      expect(again).toHaveLength(1);
      const standing = (await posts(post.fixture_id)).filter(
        (p) => p.network === post.network && p.state !== 'superseded' && p.state !== 'expired',
      );
      expect(standing).toHaveLength(0);
    });

    it('lets the director rewrite a new clip’s caption when it is switched on, stored whole and kept stable (T-1939)', async () => {
      // A match whose clip of one frame is still alive (queued, rendering or rendered).
      const { fixture_id: fixture, aspect } = (
        await pool.query<{ fixture_id: string; aspect: string }>(
          `SELECT fixture_id, aspect FROM social_video WHERE fixture_id = ANY($1::uuid[])
             AND state IN ('queued', 'rendering', 'rendered') ORDER BY created_at LIMIT 1`,
          [fixtures],
        )
      ).rows[0]!;
      const network = aspect === '9:16' ? 'instagram' : 'x';
      const before = (await pool.query(`SELECT llm_captions FROM social_generation`)).rows[0];
      // That clip and its network's post set aside, so the next run plans a new clip.
      await withTriggersOff(pool, async (c) => {
        await c.query(
          `UPDATE social_video SET state = 'discarded'
            WHERE fixture_id = $1 AND aspect = $2 AND state IN ('queued', 'rendering', 'rendered')`,
          [fixture, aspect],
        );
        await c.query(
          `UPDATE social_post SET state = 'superseded', slot = NULL, post_day = NULL, claimed_at = NULL
            WHERE fixture_id = $1 AND network = $2 AND state NOT IN ('rejected', 'expired', 'superseded')`,
          [fixture, network],
        );
        await c.query(`UPDATE social_generation SET llm_captions = true`);
      });
      try {
        directorCalls.length = 0;
        await social.draftCandidates(later(10));
        const [clip] = (await clips(fixture)).filter(
          (c) => c.aspect === aspect && c.state === 'queued',
        );
        expect(clip, 'a new clip is planned').toBeDefined();
        const row = (
          await pool.query<{
            origin: string;
            script: { caption: string };
            generation: Record<string, unknown>;
          }>(`SELECT origin, script, generation FROM social_video WHERE id = $1`, [clip!.id])
        ).rows[0]!;
        expect(row.origin).toBe('llm');
        expect(row.script.caption.endsWith('\nBig night ahead.')).toBe(true);
        // The stored call reads back whole: the request, the answer, the model, the template.
        expect(row.generation).toMatchObject({
          prompt_version: 'director-2',
          provider_model: 'scripted-director',
          input_tokens: 300,
          output_tokens: 80,
          template_caption: row.script.caption.replace('\nBig night ahead.', ''),
        });
        expect(String(row.generation['answer'])).toContain('Big night ahead.');
        expect(directorCalls.length).toBeGreaterThanOrEqual(1);
        // Its tokens are recorded as the posts' own (T-2150).
        expect(
          (
            await pool.query(
              `SELECT count(*)::int AS n FROM llm_call WHERE model = 'scripted-director' AND purpose = 'social_script'`,
            )
          ).rows[0].n,
        ).toBeGreaterThanOrEqual(1);
        // The next run compares it by the template's caption: it is kept, not planned again.
        await social.draftCandidates(later(11));
        expect((await clips(fixture)).find((c) => c.id === clip!.id)!.state).toBe('queued');
      } finally {
        await pool.query(`UPDATE social_generation SET llm_captions = $1`, [before.llm_captions]);
        await pool.query(`DELETE FROM llm_call WHERE model = 'scripted-director'`);
      }
    });

    it('plans the weekly model check from the page’s own week, drafts its post per network with no match, once (T-1937)', async () => {
      // The week before the spec's clock, complete, as `/model/accuracy?period=week` would give it.
      const clock = later(300);
      const [, key] = recentIsoWeeks(clock, 2);
      const monday = new Date(clock);
      monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) - 7);
      const start = monday.toISOString().slice(0, 10);
      const end = new Date(monday.getTime() + 7 * 86_400_000).toISOString().slice(0, 10);
      const week = {
        period: key!,
        period_start: start,
        period_end: end,
        complete: true,
        matches: 120,
        forecasts: 120,
        coverage: 'available',
        log_loss: 1,
        brier: 0.5912,
        rps: 0.2,
        accuracy: 0.525,
        uniform_rps: 0.23,
      };
      const read = vi.spyOn(moduleRef.get(EvaluationService), 'publicAccuracy').mockResolvedValue({
        period: 'week',
        overall: { competition: null, points: [week] },
        versions: [{ model_version: 'dixon-coles-elo@0.7.0', total: week, points: [week] }],
      } as never);
      const videos = moduleRef.get(PostgresSocialVideoStore);
      try {
        await social.draftCandidates(clock);
        expect(read).toHaveBeenCalledWith('week', clock, { calibration: false });
        const planned = await videos.forWeeks([key!]);
        expect(planned.map((c) => [c.aspect, c.state]).sort()).toEqual([
          ['4:5', 'queued'],
          ['9:16', 'queued'],
        ]);
        expect(planned[0]!.props).toMatchObject({
          format: 'weekly-model-check',
          week: { key, from: start },
          record: { matches: 120, hits: 63, misses: 57, brier: 0.591 },
        });
        expect(planned.every((c) => c.fixture_id === null && c.subject_key === key)).toBe(true);
        // Read at most hourly: a second tick does not ask again.
        await social.draftCandidates(later(301));
        expect(read).toHaveBeenCalledTimes(1);

        // Rendered, each clip's post is drafted on its network, of the week and no match.
        for (const clip of planned) {
          await videos.start(clip.id, later(302));
          await videos.rendered(clip.id, SOCIAL_VIDEO_EXAMPLE_RESULT, later(302));
        }
        await social.draftCandidates(later(303));
        const weekly = (
          await pool.query<{
            network: string;
            fixture_id: string | null;
            subject_key: string;
            state: string;
            body: string;
            payload: { kind: string };
          }>(
            `SELECT network, fixture_id, subject_key, state, body, payload FROM social_post
              WHERE kind = 'video_weekly_model_check' AND subject_key = $1 ORDER BY network`,
            [key],
          )
        ).rows;
        expect(weekly.map((p) => p.network)).toEqual(['instagram', 'x']);
        for (const post of weekly) {
          expect(post).toMatchObject({
            fixture_id: null,
            subject_key: key,
            state: 'pending_approval',
          });
          expect(post.payload.kind).toBe('weekly_model_check');
          expect(post.body).toContain('63 of 120 matches (52.5%');
        }
        // Drafted once.
        await social.draftCandidates(later(304));
        expect(
          (
            await pool.query(`SELECT count(*)::int AS n FROM social_post WHERE subject_key = $1`, [
              key,
            ])
          ).rows[0].n,
        ).toBe(2);
        // The console shows it as the week's, with its key.
        const listed = (await moduleRef.get(PostgresSocialPostStore).consoleQueue()).filter(
          (p) => p.subject_key === key,
        );
        expect(listed.map((p) => consolePost(p).subject_key)).toEqual([key, key]);
      } finally {
        read.mockRestore();
        await withTriggersOff(pool, async (c) => {
          await c.query(
            `DELETE FROM social_post_lookup WHERE post_id IN (SELECT id FROM social_post WHERE subject_key = $1)`,
            [key],
          );
          await c.query(`DELETE FROM social_post WHERE subject_key = $1`, [key]);
          await c.query(
            `DELETE FROM console_audit WHERE target_id IN (SELECT id::text FROM social_video WHERE subject_key = $1)`,
            [key],
          );
          await c.query(`DELETE FROM social_video WHERE subject_key = $1`, [key]);
        });
      }
    });

    it(
      'drafts the card after two hours, and lets the morning’s clip take its place unless a person decided (T-2283)',
      { timeout: 20_000 },
      async () => {
        const day = (d: number, hhmm: string): Date => new Date(`2047-03-${d}T${hhmm}:00Z`);
        live.inPlay = 4; // an evening full of matches: no quiet window
        await fixture(f.busy, 'finished', day(20, '15:00').toISOString(), [2, 1]);
        await fixture(f.edited, 'finished', day(20, '15:00').toISOString(), [0, 0]);
        await social.draftCandidates(day(20, '17:30'));
        expect((await clips(f.busy)).map((c) => c.state)).toEqual(['queued', 'queued']);
        expect(await posts(f.busy)).toEqual([]);

        // Two hours on: the cards are drafted, and the clips keep their place in the queue.
        await social.advanceVideos(day(20, '19:35'));
        await social.draftCandidates(day(20, '19:35'));
        expect((await clips(f.busy)).map((c) => c.state)).toEqual(['queued', 'queued']);
        const cards = await posts(f.busy);
        expect(cards.map((p) => [p.kind, p.network, p.state]).sort()).toEqual([
          ['result', 'instagram', 'pending_approval'],
          ['result', 'x', 'pending_approval'],
        ]);
        const cardExpiry = await expiry(cards[0]!.id);

        // A person rejects one match's cards: its clips have nothing left to be rendered for.
        for (const card of await posts(f.edited)) {
          expect((await social.reject(card.id, actor, 'not this one')).ok).toBe(true);
        }
        await social.draftCandidates(day(20, '19:40'));
        expect((await clips(f.edited)).map((c) => c.state)).toEqual(['discarded', 'discarded']);

        // The next morning the window opens whatever is in play, and the clips are rendered.
        const mine = new Set((await clips(f.busy)).map((c) => c.id));
        for (let minute = 0; minute < 60 && mine.size > 0; minute += 5) {
          const now = new Date(day(21, '06:00').getTime() + minute * 60_000);
          await social.advanceVideos(now);
          const job = renderer.started.at(-1)!;
          renderer.finish(job.videoId, SOCIAL_VIDEO_EXAMPLE_RESULT);
          mine.delete(job.videoId);
        }
        expect(mine.size).toBe(0);
        await social.advanceVideos(day(21, '07:05'));
        expect((await clips(f.busy)).map((c) => c.state)).toEqual(['rendered', 'rendered']);

        // A person edited one card meanwhile and it stays; the other makes way for its clip.
        // (Edited, not approved: another file's publisher takes any approved post it finds.)
        const kept = cards.find((p) => p.network === 'instagram')!;
        const words = `${kept.body}\nA fair result.`;
        expect(await social.edit(kept.id, actor, words, 'wording')).toMatchObject({ ok: true });
        // The guard an approval made during the job relies on: a post in another state is not ended.
        const store = moduleRef.get(PostgresSocialPostStore);
        const other = cards.find((p) => p.network === 'x')!;
        expect(
          await store.end(other.id, 'superseded', 'its clip was rendered', 'approved'),
        ).toEqual({
          ok: false,
          refusal: 'not_waiting',
        });
        await social.draftCandidates(day(21, '07:06'));
        const after = await posts(f.busy);
        expect(after.map((p) => [p.kind, p.network, p.state]).sort()).toEqual([
          ['result', 'instagram', 'pending_approval'],
          ['result', 'instagram', 'rejected'],
          ['result', 'x', 'superseded'],
          ['video_full_time_result', 'x', 'pending_approval'],
        ]);
        const clipPost = after.find((p) => p.video_id !== null)!;
        expect(await expiry(clipPost.id)).toBe(cardExpiry);
        // Once: another run drafts nothing more.
        await social.draftCandidates(day(21, '07:10'));
        expect(await posts(f.busy)).toHaveLength(4);
        live.inPlay = 0;
      },
    );

    it('gives a result’s clip up when the morning window closes, and keeps its card (T-2283)', async () => {
      live.inPlay = 4;
      const id = f.late;
      await fixture(id, 'finished', '2047-03-24T15:00:00.000Z', [1, 0]);
      await social.draftCandidates(new Date('2047-03-24T17:30:00Z'));
      await social.draftCandidates(new Date('2047-03-24T19:35:00Z'));
      await social.advanceVideos(new Date('2047-03-25T08:14:00Z'));
      expect((await clips(id)).filter((c) => c.state === 'failed')).toEqual([]);
      // The render handed over in the window's last minute ends; what still waits is given up.
      renderer.finish(renderer.started.at(-1)!.videoId, SOCIAL_VIDEO_EXAMPLE_RESULT);
      await social.advanceVideos(new Date('2047-03-25T08:15:00Z'));
      expect((await clips(id)).map((c) => [c.state, c.error?.slice(0, 5)])).toContainEqual([
        'failed',
        'late:',
      ]);
      expect((await posts(id)).map((p) => [p.kind, p.state])).toEqual([
        ['result', 'pending_approval'],
        ['result', 'pending_approval'],
      ]);
      live.inPlay = 0;
    });
  },
);
