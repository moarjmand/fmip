import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SOCIAL_VIDEO_EXAMPLE_RESULT,
  SOCIAL_VIDEO_EXAMPLES,
  SOCIAL_VIDEO_FORMATS,
  SOCIAL_VIDEO_KINDS,
  SOCIAL_VIDEO_TEMPLATE_VERSIONS,
  socialVideoPropsProblems,
} from '@fmip/contracts/console';
import type { SocialVideoFormat } from '@fmip/contracts';
import { type PoolClient, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * The social videos against the real schema (T-1934, D-454): what migration
 * `1765901934000_social-video.sql` keeps by itself, before any store exists.
 * Everything runs in one transaction that is rolled back, so the clips and the
 * posts, which are never deleted, leave nothing behind. Each refusal runs in a
 * savepoint.
 */
const DATABASE_URL = process.env.DATABASE_URL;

const PL_2025 = '00000000-0000-4000-8000-000000000302';
const REGULAR_SEASON = '00000000-0000-4000-8000-000000000401';
const MIGRATION = readFileSync(
  join(__dirname, '../../../../../packages/db/migrations/1765901934000_social-video.sql'),
  'utf8',
);
const [UP = '', DOWN = ''] = MIGRATION.split('-- Down Migration');
const WEEK = '2026-W50';

type Props = Record<string, unknown>;
const clone = (value: unknown): Props => JSON.parse(JSON.stringify(value)) as Props;
const bag = (value: unknown): Props => value as Props;

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'social videos in the database',
  () => {
    let pool: Pool;
    let db: PoolClient;
    const fixtures = [randomUUID(), randomUUID(), randomUUID()];
    let step = 0;

    const ok = async (sql: string, params: unknown[] = []): Promise<void> => {
      step += 1;
      await db.query(`SAVEPOINT v${step}`);
      try {
        await db.query(sql, params);
      } catch (error) {
        // One failed statement must not abort the transaction the other cases share.
        await db.query(`ROLLBACK TO SAVEPOINT v${step}`);
        throw error;
      }
    };
    async function refuses(sql: string, params: unknown[], pattern: RegExp): Promise<void> {
      step += 1;
      await db.query(`SAVEPOINT v${step}`);
      try {
        await expect(db.query(sql, params)).rejects.toThrow(pattern);
      } finally {
        await db.query(`ROLLBACK TO SAVEPOINT v${step}`);
      }
    }

    /** The example props of a format, of this run's fixture (or week). */
    const propsOf = (format: SocialVideoFormat, fixture: string | null): Props => {
      const props = clone(SOCIAL_VIDEO_EXAMPLES[format]);
      if (fixture !== null && format !== 'weekly-model-check') props['fixture_id'] = fixture;
      return props;
    };
    interface Clip {
      id?: string;
      format?: SocialVideoFormat;
      fixture?: string | null;
      week?: string | null;
      aspect?: string;
      props?: Props;
      origin?: string;
      generation?: unknown;
      state?: string;
      template?: string;
      facts?: unknown;
    }
    const store = (clip: Clip): [string, unknown[]] => {
      const format = clip.format ?? 'full-time-result';
      const week =
        clip.week === undefined ? (format === 'weekly-model-check' ? WEEK : null) : clip.week;
      const fixture =
        clip.fixture === undefined ? (week === null ? fixtures[0]! : null) : clip.fixture;
      return [
        `INSERT INTO social_video (id, format, subject, fixture_id, subject_key, aspect, origin, generation,
                                   template_version, facts, props, script, state)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, '{"variant": "fixed", "scenes": ["score"]}', $12)`,
        [
          clip.id ?? randomUUID(),
          format,
          week === null ? 'fixture' : 'week',
          fixture,
          week,
          clip.aspect ?? '9:16',
          clip.origin ?? 'template',
          clip.generation === undefined ? null : JSON.stringify(clip.generation),
          clip.template ?? `${format}@${SOCIAL_VIDEO_TEMPLATE_VERSIONS[format]}`,
          JSON.stringify(clip.facts ?? { score: { home: 2, away: 1 } }),
          JSON.stringify(clip.props ?? propsOf(format, fixture)),
          clip.state ?? 'queued',
        ],
      ];
    };
    const stored = async (clip: Clip): Promise<string> => {
      const id = clip.id ?? randomUUID();
      await ok(...store({ ...clip, id }));
      return id;
    };
    const start = `UPDATE social_video SET state = 'rendering', started_at = now() WHERE id = $1`;
    const finish = `UPDATE social_video SET state = 'rendered', finished_at = now(), sha256 = $2, bytes = $3,
                           duration_ms = $4, renderer_versions = $5 WHERE id = $1`;
    const outcome = (id: string): unknown[] => [
      id,
      SOCIAL_VIDEO_EXAMPLE_RESULT.sha256,
      SOCIAL_VIDEO_EXAMPLE_RESULT.bytes,
      SOCIAL_VIDEO_EXAMPLE_RESULT.duration_ms,
      JSON.stringify(SOCIAL_VIDEO_EXAMPLE_RESULT.versions),
    ];
    const rendered = async (clip: Clip): Promise<string> => {
      const id = await stored(clip);
      await ok(start, [id]);
      await ok(finish, outcome(id));
      return id;
    };
    interface Post {
      kind: string;
      video?: string | null;
      fixture?: string | null;
      week?: string | null;
      network?: string;
      origin?: string;
      model?: string | null;
    }
    const draft = (post: Post): [string, unknown[]] => {
      const week = post.week ?? null;
      return [
        `INSERT INTO social_post (fixture_id, subject, subject_key, kind, network, origin, template_version, body,
                                  payload, inputs, gates, expires_at, video_id, model_version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'Full time', '{}', '{}', '{}', now() + interval '1 day', $8, $9)`,
        [
          post.fixture === undefined ? (week === null ? fixtures[0]! : null) : post.fixture,
          week === null ? 'fixture' : 'week',
          week,
          post.kind,
          post.network ?? 'instagram',
          post.origin ?? 'template',
          `${post.kind}@1`,
          post.video ?? null,
          post.model ?? null,
        ],
      ];
    };

    beforeAll(async () => {
      pool = new Pool({ connectionString: DATABASE_URL });
      db = await pool.connect();
      await db.query('BEGIN');
      for (const id of fixtures) {
        await db.query(
          `INSERT INTO fixture (id, season_id, stage_id, round, kickoff_at, status)
           VALUES ($1, $2, $3, 'Matchday', now() - interval '3 hours', 'finished')`,
          [id, PL_2025, REGULAR_SEASON],
        );
      }
    });

    afterAll(async () => {
      if (db !== undefined) {
        await db.query('ROLLBACK');
        db.release();
      }
      if (pool !== undefined) await pool.end();
    });

    it('holds no UPDATE of existing social_post rows, and D-427’s migration is not its file', () => {
      // The up section's only UPDATEs are the words of trigger declarations and comments.
      const statements = UP.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''");
      expect(statements).not.toMatch(/\bUPDATE\s+(ONLY\s+)?social_post\b/i);
      expect(statements).not.toMatch(/\bUPDATE\s+(?!OR\b|ON\b|THEN\b)\w/i);
      expect(statements).toMatch(/ADD COLUMN subject text NOT NULL DEFAULT ''/);
    });

    it('takes the contract’s examples, and agrees with the contract’s check on every probe', async () => {
      const probes: [string, SocialVideoFormat, (props: Props) => void][] = [
        ['as it is', 'matchday-preview', () => undefined],
        ['as it is', 'full-time-result', () => undefined],
        ['as it is', 'weekly-model-check', () => undefined],
        ['an image key', 'matchday-preview', (p) => (p['image'] = 'x')],
        ['a key nobody forbade', 'matchday-preview', (p) => (p['badge'] = 'x')],
        ['a crest inside a team', 'full-time-result', (p) => (bag(p['home'])['crest'] = 'ars')],
        [
          'a photo inside a goal',
          'full-time-result',
          (p) => (bag((p['goals'] as unknown[])[0])['photo'] = 'x'),
        ],
        [
          'a second product',
          'matchday-preview',
          (p) => (bag(p['prediction'])['community'] = { home: 1 }),
        ],
        ['a founder figure', 'weekly-model-check', (p) => (bag(p['record'])['founder'] = 3)],
        [
          'another product’s name',
          'matchday-preview',
          (p) => (bag(p['prediction'])['product'] = 'founder_analysis'),
        ],
        ['no product', 'weekly-model-check', (p) => delete bag(p['record'])['product']],
        [
          'a product on the result',
          'full-time-result',
          (p) => (p['prediction'] = { product: 'statistical_model' }),
        ],
        [
          'an address',
          'matchday-preview',
          (p) => (bag(p['home'])['code'] = 'https://example.test/a.png'),
        ],
        [
          'a protocol-relative address',
          'full-time-result',
          (p) => (bag(p['away'])['code'] = '//example.test/a'),
        ],
        [
          'inline data',
          'full-time-result',
          (p) => (bag(bag(p['home'])['name'])['en'] = ' data:image/png;base64,AA'),
        ],
        [
          'an address inside a sentence',
          'weekly-model-check',
          (p) => (bag(bag(p['record'])['model'])['name'] = 'see http://example.test'),
        ],
        [
          'a file address in a list',
          'weekly-model-check',
          (p) => (bag(bag(p['record'])['model'])['versions'] = ['file:///x']),
        ],
        ['a bag in a leaf', 'matchday-preview', (p) => (p['kickoff_at'] = { at: 'x' })],
        ['a list in a leaf', 'matchday-preview', (p) => (p['as_of'] = ['x'])],
        ['a value where a bag belongs', 'full-time-result', (p) => (p['home'] = 'Arsenal')],
        ['a bag where a list belongs', 'full-time-result', (p) => (p['goals'] = { side: 'home' })],
        ['a team colour', 'full-time-result', (p) => (bag(p['home'])['colour'] = '#ef0107')],
        [
          'a team colour that is null',
          'full-time-result',
          (p) => (bag(p['away'])['colour'] = null),
        ],
        ['an upper-case colour', 'matchday-preview', (p) => (bag(p['home'])['colour'] = '#EF0107')],
        ['a colour name', 'matchday-preview', (p) => (bag(p['away'])['colour'] = 'red')],
        ['a short colour', 'full-time-result', (p) => (bag(p['home'])['colour'] = '#fff')],
        ['a number for a colour', 'full-time-result', (p) => (bag(p['away'])['colour'] = 7)],
        [
          'a bag for a colour',
          'matchday-preview',
          (p) => (bag(p['home'])['colour'] = { hex: '#ef0107' }),
        ],
        ['a colour on the week', 'weekly-model-check', (p) => (p['colour'] = '#ef0107')],
        ['no round', 'matchday-preview', (p) => (bag(p['competition'])['round'] = null)],
        ['no timeline', 'full-time-result', (p) => (p['goals'] = null)],
        ['another language', 'full-time-result', (p) => (p['locale'] = 'de')],
        ['no language', 'weekly-model-check', (p) => delete p['locale']],
        ['another format’s name', 'full-time-result', (p) => (p['format'] = 'matchday-preview')],
      ];
      for (const [name, format, change] of probes) {
        const props = clone(SOCIAL_VIDEO_EXAMPLES[format]);
        change(props);
        const { rows } = await db.query<{ ok: boolean }>(
          `SELECT social_video_props_ok($1, $2::jsonb) AS ok`,
          [format, JSON.stringify(props)],
        );
        const contract = socialVideoPropsProblems(format, props).length === 0;
        expect(rows[0]!.ok, `${format}, ${name}: the database and the contract`).toBe(contract);
        expect(contract, `${format}, ${name}`).toBe(
          name === 'as it is' ||
            name.startsWith('no r') ||
            name === 'no timeline' ||
            name.startsWith('a team colour'),
        );
      }
      await refuses(
        ...store({ props: { ...propsOf('full-time-result', fixtures[0]!), logo: 'x' } }),
        /social_video_props_allowed/,
      );
      await refuses(
        ...store({ facts: { source: 'https://example.test/feed' } }),
        /social_video_facts_no_address/,
      );
    });

    it('requires a fixture for a fixture subject and takes a week without one', async () => {
      await refuses(...store({ fixture: null, week: null }), /social_video_\w*subject/);
      await refuses(
        ...store({ format: 'weekly-model-check', week: '2026-50' }),
        /social_video_\w*subject/,
      );
      await refuses(
        ...store({ format: 'weekly-model-check', fixture: fixtures[0]!, week: WEEK }),
        /social_video_\w*subject/,
      );
      // A match format is never of a week, and the weekly check never of a fixture.
      await refuses(...store({ format: 'full-time-result', week: WEEK }), /social_video_/);
      // The props are of the row's own subject.
      await refuses(
        ...store({ props: propsOf('full-time-result', fixtures[1]!) }),
        /social_video_props_subject/,
      );
      await refuses(
        ...store({ format: 'weekly-model-check', week: '2026-W49' }),
        /social_video_props_subject/,
      );
      await refuses(...store({ template: 'matchday-preview@1' }), /social_video_template_version/);
      await refuses(...store({ aspect: '16:9' }), /social_video_aspect/);
      await refuses(...store({ state: 'rendered' }), /stored queued/);

      await stored({ format: 'weekly-model-check' });
      await stored({});
      // One live clip per subject, format, aspect and language; the other aspect is another clip.
      await refuses(...store({}), /social_video_one_live_fixture/);
      await refuses(...store({ format: 'weekly-model-check' }), /social_video_one_live_week/);
      await stored({ aspect: '4:5' });
    });

    it('keeps a directed clip’s generation, and none on a template clip', async () => {
      await refuses(...store({ fixture: fixtures[1]!, origin: 'llm' }), /social_video_generation/);
      await refuses(
        ...store({ fixture: fixtures[1]!, generation: { model: 'm' } }),
        /social_video_generation/,
      );
    });

    it('freezes a stored clip: only the render outcome and the file’s deletion time change', async () => {
      const id = await stored({ fixture: fixtures[1]! });
      for (const change of [
        `props = jsonb_set(props, '{score,home}', '9')`,
        `facts = '{"score": {"home": 9, "away": 9}}'`,
        `script = '{"variant": "other"}'`,
        `format = 'matchday-preview'`,
        `aspect = '4:5'`,
        `origin = 'llm', generation = '{}'`,
        `template_version = 'full-time-result@99'`,
        `fixture_id = '${fixtures[2]!}'`,
        `created_at = now() - interval '1 day'`,
        `id = gen_random_uuid()`,
      ]) {
        await refuses(
          `UPDATE social_video SET ${change} WHERE id = $1`,
          [id],
          /frozen once stored/,
        );
      }
      await refuses(`DELETE FROM social_video WHERE id = $1`, [id], /never deleted/);

      // The outcome, the times and the file's deletion each belong to their own moment.
      await refuses(finish, outcome(id), /not a transition/);
      await refuses(
        `UPDATE social_video SET sha256 = $2, bytes = 1, duration_ms = 1, renderer_versions = '{}' WHERE id = $1`,
        [id, SOCIAL_VIDEO_EXAMPLE_RESULT.sha256],
        /outcome is written only when its render finishes/,
      );
      await refuses(
        `UPDATE social_video SET started_at = now() WHERE id = $1`,
        [id],
        /start is written only/,
      );
      await refuses(
        `UPDATE social_video SET file_deleted_at = now() WHERE id = $1`,
        [id],
        /file is deleted only after/,
      );
      await refuses(
        `UPDATE social_video SET state = 'rendering' WHERE id = $1`,
        [id],
        /social_video_times/,
      );

      await ok(start, [id]);
      // Never two renders at once (D-454 point 3).
      const other = await stored({ fixture: fixtures[2]! });
      await refuses(start, [other], /social_video_one_rendering/);
      await refuses(
        `UPDATE social_video SET state = 'rendered', finished_at = now() WHERE id = $1`,
        [id],
        /social_video_outcome/,
      );
      await refuses(
        finish,
        [id, 'not-a-hash', 1, 1, JSON.stringify(SOCIAL_VIDEO_EXAMPLE_RESULT.versions)],
        /social_video_outcome_values/,
      );
      await refuses(
        finish,
        [id, SOCIAL_VIDEO_EXAMPLE_RESULT.sha256, 1, 1, '{"remotion": "4"}'],
        /social_video_outcome_values/,
      );
      await ok(finish, outcome(id));
      await refuses(
        `UPDATE social_video SET bytes = bytes + 1 WHERE id = $1`,
        [id],
        /outcome is written only when its render finishes/,
      );
      await refuses(
        `UPDATE social_video SET state = 'queued', started_at = NULL WHERE id = $1`,
        [id],
        /not a transition/,
      );

      // The file goes after 30 days and the row keeps its hash; a new render of the same bytes brings it back.
      await ok(`UPDATE social_video SET file_deleted_at = now() WHERE id = $1`, [id]);
      await ok(`UPDATE social_video SET file_deleted_at = NULL WHERE id = $1`, [id]);
      await refuses(
        `UPDATE social_video SET state = 'discarded', file_deleted_at = now() WHERE id = $1`,
        [id],
        /never with a change of state/,
      );
      await ok(`UPDATE social_video SET state = 'discarded' WHERE id = $1`, [id]);
      await ok(`UPDATE social_video SET file_deleted_at = now() WHERE id = $1`, [id]);
      const { rows } = await db.query<{ sha256: string; file_deleted_at: Date | null }>(
        `SELECT sha256, file_deleted_at FROM social_video WHERE id = $1`,
        [id],
      );
      expect(rows[0]!.sha256).toBe(SOCIAL_VIDEO_EXAMPLE_RESULT.sha256);
      expect(rows[0]!.file_deleted_at).not.toBeNull();
      await refuses(
        `UPDATE social_video SET state = 'rendered' WHERE id = $1`,
        [id],
        /not a transition/,
      );

      // A failed render names its error and never changes again.
      await ok(start, [other]);
      await refuses(
        `UPDATE social_video SET state = 'failed', finished_at = now() WHERE id = $1`,
        [other],
        /social_video_error/,
      );
      await ok(
        `UPDATE social_video SET state = 'failed', finished_at = now(), error = 'timed out after 180 s' WHERE id = $1`,
        [other],
      );
      await refuses(
        `UPDATE social_video SET state = 'queued' WHERE id = $1`,
        [other],
        /failed social video never changes/,
      );
      await refuses(
        `UPDATE social_video SET error = 'other' WHERE id = $1`,
        [other],
        /failed social video never changes/,
      );
    });

    it('gives a video kind its clip and a card kind none', async () => {
      const clip = await rendered({ fixture: fixtures[2]! });
      await refuses(
        ...draft({ kind: 'video_full_time_result', fixture: fixtures[2]! }),
        /social_post_video_kind/,
      );
      await refuses(
        ...draft({ kind: 'result', fixture: fixtures[2]!, video: clip }),
        /social_post_video_kind|of its own format and subject/,
      );
      await refuses(
        ...draft({ kind: 'video_goal_of_the_day', fixture: fixtures[2]!, video: clip }),
        /social_post_kind|of its own format and subject/,
      );
      // The clip is of the post's own format and subject, rendered, its file there.
      await refuses(
        ...draft({ kind: 'video_full_time_result', fixture: fixtures[1]!, video: clip }),
        /of its own format and subject/,
      );
      await refuses(
        ...draft({
          kind: 'video_matchday_preview',
          fixture: fixtures[2]!,
          video: clip,
          model: '1.4.0',
        }),
        /social_post_one_product|of its own format and subject/,
      );
      const waiting = await stored({ fixture: fixtures[2]!, aspect: '4:5' });
      await refuses(
        ...draft({ kind: 'video_full_time_result', fixture: fixtures[2]!, video: waiting }),
        /rendered clip whose file exists/,
      );
      await refuses(
        ...draft({ kind: 'video_full_time_result', fixture: fixtures[2]!, video: randomUUID() }),
        /rendered clip whose file exists/,
      );
      // Rule 6: the full-time clip names no product, as the result card.
      await refuses(
        ...draft({
          kind: 'video_full_time_result',
          fixture: fixtures[2]!,
          video: clip,
          model: '1.4.0',
        }),
        /social_post_one_product/,
      );

      await ok(...draft({ kind: 'video_full_time_result', fixture: fixtures[2]!, video: clip }));
      // The clip's post stands in for the result card: never both live on one network.
      await refuses(
        ...draft({ kind: 'result', fixture: fixtures[2]! }),
        /social_post_clip_or_card/,
      );
      await ok(...draft({ kind: 'result', fixture: fixtures[2]!, network: 'x' }));
      await refuses(
        ...draft({
          kind: 'video_full_time_result',
          fixture: fixtures[2]!,
          video: clip,
          network: 'x',
        }),
        /social_post_clip_or_card/,
      );
      // The link is frozen with the rest of the post.
      await refuses(
        `UPDATE social_post SET video_id = NULL WHERE video_id = $1`,
        [clip],
        /frozen once drafted/,
      );
      await refuses(
        `UPDATE social_post SET subject = 'week', subject_key = $2, fixture_id = NULL WHERE video_id = $1`,
        [clip, WEEK],
        /frozen once drafted/,
      );

      // A file that was deleted is not drafted from.
      await ok(`UPDATE social_video SET file_deleted_at = now() WHERE id = $1`, [clip]);
      await refuses(
        ...draft({
          kind: 'video_full_time_result',
          fixture: fixtures[2]!,
          video: clip,
          network: 'x',
        }),
        /rendered clip whose file exists/,
      );
    });

    it('takes a week’s post without a fixture, and still requires a D-427 kind’s fixture', async () => {
      const clip = await rendered({
        format: 'weekly-model-check',
        week: '2026-W49',
        props: {
          ...propsOf('weekly-model-check', null),
          week: { key: '2026-W49', from: '2026-11-30', to: '2026-12-06' },
        },
      });
      const weekly = {
        kind: 'video_weekly_model_check',
        week: '2026-W49',
        video: clip,
        model: '1.4.0',
      };
      await refuses(...draft({ ...weekly, model: null }), /social_post_one_product/);
      await refuses(...draft({ ...weekly, week: WEEK }), /of its own format and subject/);
      await ok(...draft(weekly));
      await refuses(...draft(weekly), /social_post_one_live_week/);
      await ok(...draft({ ...weekly, network: 'x' }));

      for (const kind of ['result', 'forecast_pre_match', 'model_verdict']) {
        // The forecast kinds are refused for their missing forecast first; the result for its fixture alone.
        await refuses(
          ...draft({ kind, fixture: null }),
          kind === 'result' ? /social_post_subject/ : /social_post_(subject|one_product)/,
        );
        await refuses(...draft({ kind, week: WEEK }), /social_post_kind_subject/);
      }
      await refuses(
        ...draft({
          kind: 'video_weekly_model_check',
          fixture: fixtures[0]!,
          video: clip,
          model: '1.4.0',
        }),
        /social_post_kind_subject|of its own format and subject/,
      );
    });

    it('makes a directed clip’s post llm, which automation never approves', async () => {
      const clip = await rendered({
        fixture: fixtures[1]!,
        aspect: '4:5',
        origin: 'llm',
        generation: {
          model: 'm',
          prompt_version: 1,
          request: {},
          answer: {},
          at: '2026-12-13T07:00:00Z',
        },
      });
      await refuses(
        ...draft({ kind: 'video_full_time_result', fixture: fixtures[1]!, video: clip }),
        /directed clip’s post is llm|directed clip's post is llm/,
      );
      await ok(
        ...draft({
          kind: 'video_full_time_result',
          fixture: fixtures[1]!,
          video: clip,
          origin: 'llm',
        }),
      );
      // Even with the kind raised to automatic by the owner, the job's approval is refused.
      await db.query('SAVEPOINT raised');
      const owner = randomUUID();
      await ok(
        `INSERT INTO console_user (id, username, display_name, password_hash) VALUES ($1, $2, 'Owner', 'h')`,
        [owner, `sv${owner.slice(0, 8)}`],
      );
      await ok(`UPDATE console_user SET owner = false WHERE owner`);
      await ok(`UPDATE console_user SET owner = true WHERE id = $1`, [owner]);
      await ok(
        `UPDATE social_switch SET stopped = false, changed_at = NULL, changed_by = NULL, changed_by_name = NULL, reason = NULL`,
      );
      await ok(
        `UPDATE social_automation SET level = 'automatic', clean_run = 14, level_changed_at = now(),
                level_changed_by = $1, level_changed_by_name = 'M', level_reason = 'fourteen clean clips'
          WHERE kind = 'video_full_time_result'`,
        [owner],
      );
      await refuses(
        `UPDATE social_post SET state = 'approved', approved_by_name = 'automation', approved_at = now() WHERE video_id = $1`,
        [clip],
        /social_post_automation_only_clean/,
      );
      await db.query('ROLLBACK TO SAVEPOINT raised');
    });

    it('starts each video kind at approval, beside the card kinds as they were', async () => {
      const { rows } = await db.query<{ kind: string; level: string; clean_run: number }>(
        `SELECT kind, level, clean_run FROM social_automation WHERE kind LIKE 'video\\_%' ORDER BY kind`,
      );
      expect(rows).toEqual(
        [...SOCIAL_VIDEO_KINDS].sort().map((kind) => ({ kind, level: 'approval', clean_run: 0 })),
      );
      expect(SOCIAL_VIDEO_KINDS).toHaveLength(SOCIAL_VIDEO_FORMATS.length);
      const cards = await db.query(
        `SELECT 1 FROM social_automation WHERE kind NOT LIKE 'video\\_%'`,
      );
      expect(cards.rowCount).toBe(3);
      await refuses(
        `INSERT INTO social_automation (kind) VALUES ('video_goal_of_the_day')`,
        [],
        /social_automation_kind/,
      );
    });

    it('refuses the way back while a clip is stored', async () => {
      const refusal = /DO \$\$[\s\S]*?\$\$;/.exec(DOWN)?.[0];
      expect(refusal).toBeDefined();
      await refuses(refusal!, [], /a stored clip is never deleted/);
    });
  },
);
