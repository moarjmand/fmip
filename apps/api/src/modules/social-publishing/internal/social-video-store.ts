import { Inject, Injectable } from '@nestjs/common';
import type {
  SocialVideoAspect,
  SocialVideoFormat,
  SocialVideoProps,
  SocialVideoRenderResult,
  SocialVideoScript,
  SocialVideoState,
} from '@fmip/contracts';
import { SOCIAL_AUTOMATION_ACTOR, SOCIAL_VIDEO_TEMPLATE_VERSIONS } from '@fmip/contracts/console';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { ConsoleAudit } from '../../agents-console/console-audit.service';

/**
 * The clips' table (T-1938, D-454 point 7): the only writer of `social_video`.
 * A clip is stored `queued` with everything it is drawn from; afterwards only
 * its state, its render's outcome and its file's deletion time change, and the
 * database refuses anything else (migration `1765901934000`). Every change is
 * a `console_audit` row by `automation`, written in the same transaction
 * (rule 10; actions `social.video_*`).
 */

/** A clip as the job stores it: everything it is drawn from, frozen. */
export interface NewSocialVideo {
  format: SocialVideoFormat;
  fixtureId: string;
  aspect: SocialVideoAspect;
  facts: Record<string, unknown>;
  props: SocialVideoProps;
  script: SocialVideoScript;
  /** `llm` with the director's stored call when the model wrote the caption (T-1939); `template` otherwise. */
  origin?: 'template' | 'llm';
  generation?: Record<string, unknown> | null;
}

export interface SocialVideoRecord {
  id: string;
  format: SocialVideoFormat;
  fixture_id: string | null;
  subject_key: string | null;
  aspect: SocialVideoAspect;
  origin: 'template' | 'llm';
  state: SocialVideoState;
  facts: Record<string, unknown>;
  props: SocialVideoProps;
  script: SocialVideoScript;
  /** The director's stored call for an `llm` clip (T-1939); null for a template one. */
  generation: Record<string, unknown> | null;
  sha256: string | null;
  bytes: number | null;
  duration_ms: number | null;
  error: string | null;
  started_at: Date | null;
  finished_at: Date | null;
  file_deleted_at: Date | null;
  created_at: Date;
}

const COLUMNS = `id, format, fixture_id, subject_key, aspect, origin, state, facts, props, script,
  generation, sha256, bytes::float8 AS bytes, duration_ms, error, started_at, finished_at, file_deleted_at, created_at`;

/** An error as the row keeps it: one line, no longer than a log line. */
const oneLine = (error: string): string => {
  const text = error.replace(/\s+/g, ' ').trim().slice(0, 500);
  return text === '' ? 'the render failed' : text;
};

@Injectable()
export class PostgresSocialVideoStore {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly audit: ConsoleAudit,
  ) {}

  /** Every clip of some fixtures, oldest first: the last of a (fixture, format, aspect) is the one that stands. */
  async forFixtures(fixtureIds: readonly string[]): Promise<SocialVideoRecord[]> {
    if (fixtureIds.length === 0) return [];
    const { rows } = await this.pool.query<SocialVideoRecord>(
      `SELECT ${COLUMNS} FROM social_video WHERE fixture_id = ANY($1::uuid[]) ORDER BY created_at, id`,
      [[...fixtureIds]],
    );
    return rows;
  }

  /** The weekly model check's clips of these ISO weeks (T-1937), oldest first. */
  async forWeeks(keys: readonly string[]): Promise<SocialVideoRecord[]> {
    if (keys.length === 0) return [];
    const { rows } = await this.pool.query<SocialVideoRecord>(
      `SELECT ${COLUMNS} FROM social_video WHERE subject_key = ANY($1::text[]) ORDER BY created_at, id`,
      [[...keys]],
    );
    return rows;
  }

  /**
   * Stores a weekly model check's clip `queued` (T-1937), subject `week`,
   * unless its (week, aspect, language) already has a live one: null then.
   */
  async queueWeek(clip: {
    key: string;
    aspect: SocialVideoAspect;
    facts: Record<string, unknown>;
    props: SocialVideoProps;
    script: SocialVideoScript;
  }): Promise<string | null> {
    return this.tx(async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO social_video (format, subject, subject_key, aspect, origin, template_version,
                                   facts, props, script)
         VALUES ('weekly-model-check', 'week', $1, $2, 'template', $3, $4, $5, $6)
         ON CONFLICT (subject_key, format, aspect, (props ->> 'locale'))
           WHERE subject_key IS NOT NULL AND state NOT IN ('failed', 'discarded')
         DO NOTHING
         RETURNING id`,
        [
          clip.key,
          clip.aspect,
          `weekly-model-check@${SOCIAL_VIDEO_TEMPLATE_VERSIONS['weekly-model-check']}`,
          JSON.stringify(clip.facts),
          JSON.stringify(clip.props),
          JSON.stringify(clip.script),
        ],
      );
      const id = rows[0]?.id;
      if (id === undefined) return null;
      await this.note(
        c,
        id,
        'social.video_queue',
        `weekly-model-check ${clip.aspect} queued`,
        null,
        {
          state: 'queued',
        },
      );
      return id;
    });
  }

  async get(id: string): Promise<SocialVideoRecord | null> {
    const { rows } = await this.pool.query<SocialVideoRecord>(
      `SELECT ${COLUMNS} FROM social_video WHERE id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  /** Some clips by id, for the console's view of their posts (T-1940). */
  async byIds(ids: readonly string[]): Promise<SocialVideoRecord[]> {
    if (ids.length === 0) return [];
    const { rows } = await this.pool.query<SocialVideoRecord>(
      `SELECT ${COLUMNS} FROM social_video WHERE id = ANY($1::uuid[])`,
      [[...ids]],
    );
    return rows;
  }

  /** The clip handed to the renderer, if any: the database lets one row be `rendering`. */
  async rendering(): Promise<SocialVideoRecord | null> {
    const { rows } = await this.pool.query<SocialVideoRecord>(
      `SELECT ${COLUMNS} FROM social_video WHERE state = 'rendering'`,
    );
    return rows[0] ?? null;
  }

  /** The clips waiting for their turn, oldest first. */
  async queued(): Promise<SocialVideoRecord[]> {
    const { rows } = await this.pool.query<SocialVideoRecord>(
      `SELECT ${COLUMNS} FROM social_video WHERE state = 'queued' ORDER BY created_at, id`,
    );
    return rows;
  }

  /**
   * Stores a clip `queued`, unless its (fixture, format, aspect, language)
   * already has a live one: null then, and nothing is written.
   */
  async queue(clip: NewSocialVideo): Promise<string | null> {
    return this.tx(async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO social_video (format, subject, fixture_id, aspect, origin, template_version,
                                   facts, props, script, generation)
         VALUES ($1, 'fixture', $2, $3, $8, $4, $5, $6, $7, $9)
         ON CONFLICT (fixture_id, format, aspect, (props ->> 'locale'))
           WHERE fixture_id IS NOT NULL AND state NOT IN ('failed', 'discarded')
         DO NOTHING
         RETURNING id`,
        [
          clip.format,
          clip.fixtureId,
          clip.aspect,
          `${clip.format}@${SOCIAL_VIDEO_TEMPLATE_VERSIONS[clip.format]}`,
          JSON.stringify(clip.facts),
          JSON.stringify(clip.props),
          JSON.stringify(clip.script),
          clip.origin ?? 'template',
          clip.generation == null ? null : JSON.stringify(clip.generation),
        ],
      );
      const id = rows[0]?.id;
      if (id === undefined) return null;
      await this.note(c, id, 'social.video_queue', `${clip.format} ${clip.aspect} queued`, null, {
        state: 'queued',
      });
      return id;
    });
  }

  /** `queued` to `rendering`: the renderer has taken it. False when it was no longer queued. */
  start(id: string, now: Date = new Date()): Promise<boolean> {
    return this.move(
      id,
      ['queued'],
      `state = 'rendering', started_at = $2`,
      [now.toISOString()],
      'social.video_start',
      'handed to the renderer',
      { state: 'rendering' },
    );
  }

  /** `rendering` to `rendered`, with the worker's outcome. False when it was no longer rendering. */
  rendered(id: string, result: SocialVideoRenderResult, now: Date = new Date()): Promise<boolean> {
    return this.move(
      id,
      ['rendering'],
      `state = 'rendered', finished_at = $6, sha256 = $2, bytes = $3, duration_ms = $4,
       renderer_versions = $5, measure = $7`,
      [
        result.sha256,
        result.bytes,
        result.duration_ms,
        JSON.stringify(result.versions),
        now.toISOString(),
        result.measure === undefined ? null : JSON.stringify(result.measure),
      ],
      'social.video_rendered',
      `rendered: ${result.bytes} bytes, ${result.duration_ms} ms`,
      { state: 'rendered', sha256: result.sha256 },
    );
  }

  /** `queued` or `rendering` to `failed`, for good: the card post goes out instead. */
  fail(id: string, error: string, now: Date = new Date()): Promise<boolean> {
    const text = oneLine(error);
    return this.move(
      id,
      ['queued', 'rendering'],
      `state = 'failed', finished_at = $3, error = $2`,
      [text, now.toISOString()],
      'social.video_fail',
      text,
      { state: 'failed' },
    );
  }

  /** Any live clip to `discarded`: what it shows is no longer what the match page shows. */
  discard(id: string, reason: string): Promise<boolean> {
    return this.move(
      id,
      ['queued', 'rendering', 'rendered'],
      `state = 'discarded'`,
      [],
      'social.video_discard',
      reason,
      { state: 'discarded' },
    );
  }

  /**
   * The clips whose MP4 is due for deletion (T-1942, D-454 point 7): the file
   * exists, no post that carries the clip is still in play, and the last of
   * them (or, with none, the render itself) ended at or before `before`.
   */
  async filesDue(before: Date): Promise<string[]> {
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT v.id
         FROM social_video v
        WHERE v.sha256 IS NOT NULL AND v.file_deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM social_post p
                           WHERE p.video_id = v.id
                             AND p.state NOT IN ('published', 'rejected', 'expired', 'superseded'))
          AND coalesce((SELECT max(p.updated_at) FROM social_post p WHERE p.video_id = v.id),
                       v.finished_at) <= $1
        ORDER BY v.finished_at`,
      [before.toISOString()],
    );
    return rows.map((r) => r.id);
  }

  /** The MP4 was deleted: the row keeps its hash and says when. False when it was already recorded. */
  fileDeleted(id: string, now: Date = new Date()): Promise<boolean> {
    return this.file(
      id,
      true,
      now,
      'social.video_file_delete',
      'the MP4 was deleted, 30 days after its post was final',
    );
  }

  /** A new render of the row gave the same bytes: the MP4 is there again. */
  fileRestored(id: string, now: Date = new Date()): Promise<boolean> {
    return this.file(
      id,
      false,
      now,
      'social.video_file_restore',
      'rendered again from the row: the same bytes',
    );
  }

  private file(
    id: string,
    deleted: boolean,
    now: Date,
    action: string,
    reason: string,
  ): Promise<boolean> {
    return this.tx(async (c) => {
      const before = await c.query<{ file_deleted_at: Date | null; sha256: string | null }>(
        `SELECT file_deleted_at, sha256 FROM social_video WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const row = before.rows[0];
      if (row === undefined || row.sha256 === null) return false;
      if ((row.file_deleted_at !== null) === deleted) return false;
      await c.query(`UPDATE social_video SET file_deleted_at = $2 WHERE id = $1`, [
        id,
        deleted ? now.toISOString() : null,
      ]);
      await this.note(
        c,
        id,
        action,
        reason,
        { file_deleted_at: row.file_deleted_at?.toISOString() ?? null },
        { file_deleted_at: deleted ? now.toISOString() : null },
      );
      return true;
    });
  }

  private async move(
    id: string,
    from: SocialVideoState[],
    set: string,
    values: unknown[],
    action: string,
    reason: string,
    next: Record<string, unknown>,
  ): Promise<boolean> {
    return this.tx(async (c) => {
      const before = await c.query<{ state: SocialVideoState }>(
        `SELECT state FROM social_video WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const state = before.rows[0]?.state;
      if (state === undefined || !from.includes(state)) return false;
      await c.query(`UPDATE social_video SET ${set} WHERE id = $1`, [id, ...values]);
      await this.note(c, id, action, reason, { state }, next);
      return true;
    });
  }

  private note(
    c: PoolClient,
    id: string,
    action: string,
    reason: string,
    previous: Record<string, unknown> | null,
    next: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.write(c, {
      actorId: null,
      actorName: SOCIAL_AUTOMATION_ACTOR,
      action,
      targetType: 'social_video',
      targetId: id,
      reason,
      previous,
      next,
    });
  }

  private async tx<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const value = await work(c);
      await c.query('COMMIT');
      return value;
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }
}
