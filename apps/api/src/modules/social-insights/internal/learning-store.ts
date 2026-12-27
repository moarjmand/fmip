import { Inject, Injectable } from '@nestjs/common';
import type {
  SocialExperimentStart,
  SocialFollowerCount,
  SocialFollowersChange,
  SocialMark,
  SocialMarkAbout,
  SocialMarkVerdict,
} from '@fmip/contracts';
import { SOCIAL_EXPERIMENT_SHOWN_DAYS, SOCIAL_FOLLOWERS_SHOWN_DAYS } from '@fmip/contracts/console';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { ConsoleAudit } from '../../agents-console/console-audit.service';
import { overCeiling } from '../../console-acting/console-acting.service';
import { type MarkGiven, addDays, londonDay } from './learning-rules';

/** The `rate_limit` row of what a person writes here in a clock hour, and the actions it counts. */
export const LEARNING_CEILING = 'console_social_learning';
const LEARNING_ACTIONS = [
  'social_learning.mark',
  'social_learning.unmark',
  'social_learning.experiment_start',
  'social_learning.experiment_end',
  'social_learning.followers',
] as const;
type LearningAction = (typeof LEARNING_ACTIONS)[number];

/** Why, as the audit keeps it: the act is its own reason, and what was typed is in the row. */
const REASONS: Record<LearningAction, string> = {
  'social_learning.mark': 'post marked on the analytics page',
  'social_learning.unmark': 'mark taken back',
  'social_learning.experiment_start': 'experiment written down before it starts',
  'social_learning.experiment_end': 'experiment ended with its conclusion',
  'social_learning.followers': "read off the network's page",
};

export interface Person {
  id: string;
  name: string;
}

export type LearningOutcome =
  | { kind: 'done' }
  | { kind: 'missing' }
  | { kind: 'conflict'; message: string }
  | { kind: 'limited'; retryAfterSeconds: number };

export interface StoredExperiment extends SocialExperimentStart {
  id: string;
  by: string;
  created_at: Date;
  ended_at: Date | null;
  ended_by: string | null;
  conclusion: string | null;
}

type Written = { target: string; previous: unknown; next: unknown };

/**
 * What the console's people write down about the posts (T-2333, D-602): the
 * only writer of `social_post_mark`, `social_experiment` and
 * `social_follower_count`. Each write is one transaction with its audit row,
 * counted against the person's hour. Nothing here touches a post, a setting
 * or a queue.
 */
@Injectable()
export class SocialLearningStore {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly audit: ConsoleAudit,
  ) {}

  /** The person's own mark on a published post, given or changed. */
  mark(by: Person, postId: string, mark: MarkGiven): Promise<LearningOutcome> {
    return this.write(by, 'social_learning.mark', async (c) => {
      const before = await this.markOf(c, by, postId);
      if (
        before !== null &&
        before.verdict === mark.verdict &&
        before.about === mark.about &&
        before.note === mark.note
      ) {
        return 'same';
      }
      await c.query(
        `INSERT INTO social_post_mark (post_id, person, person_name, verdict, about, note)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (post_id, person) DO UPDATE
           SET person_name = EXCLUDED.person_name, verdict = EXCLUDED.verdict,
               about = EXCLUDED.about, note = EXCLUDED.note, marked_at = now()`,
        [postId, by.id, by.name, mark.verdict, mark.about, mark.note],
      );
      return { target: postId, previous: before, next: mark };
    });
  }

  /** Takes the person's own mark back; nobody else's. */
  unmark(by: Person, postId: string): Promise<LearningOutcome> {
    return this.write(by, 'social_learning.unmark', async (c) => {
      const before = await this.markOf(c, by, postId);
      if (before === null) return { kind: 'missing' };
      await c.query(`DELETE FROM social_post_mark WHERE post_id = $1 AND person = $2`, [
        postId,
        by.id,
      ]);
      return { target: postId, previous: before, next: null };
    });
  }

  startExperiment(by: Person, start: SocialExperimentStart): Promise<LearningOutcome> {
    return this.write(by, 'social_learning.experiment_start', async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO social_experiment
           (network, title, change, expected, from_day, until_day, started_by, started_by_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (network) WHERE ended_at IS NULL DO NOTHING
         RETURNING id`,
        [
          start.network,
          start.title,
          start.change,
          start.expected,
          start.from,
          start.until,
          by.id,
          by.name,
        ],
      );
      if (rows[0] === undefined) {
        return {
          kind: 'conflict',
          message: 'This network has an experiment that is not ended yet.',
        };
      }
      return { target: rows[0].id, previous: null, next: start };
    });
  }

  endExperiment(by: Person, id: string, conclusion: string): Promise<LearningOutcome> {
    return this.write(by, 'social_learning.experiment_end', async (c) => {
      const { rows } = await c.query<{ ended_at: Date | null }>(
        `SELECT ended_at FROM social_experiment WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (rows[0] === undefined) return { kind: 'missing' };
      if (rows[0].ended_at !== null) {
        return { kind: 'conflict', message: 'This experiment has ended already.' };
      }
      await c.query(
        `UPDATE social_experiment
            SET ended_at = now(), ended_by = $2, ended_by_name = $3, conclusion = $4
          WHERE id = $1`,
        [id, by.id, by.name, conclusion],
      );
      return { target: id, previous: { ended_at: null }, next: { conclusion } };
    });
  }

  /** A network's followers on a day; typed again, the day's count is corrected. */
  countFollowers(by: Person, count: SocialFollowersChange): Promise<LearningOutcome> {
    return this.write(by, 'social_learning.followers', async (c) => {
      // Two people at a day's first count: the second sees what the first wrote.
      await c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
        `social_follower_count ${count.network} ${count.day}`,
      ]);
      const { rows } = await c.query<{ followers: number; typed_by_name: string }>(
        `SELECT followers, typed_by_name FROM social_follower_count
          WHERE network = $1 AND day = $2`,
        [count.network, count.day],
      );
      const before = rows[0] ?? null;
      if (before?.followers === count.followers) return 'same';
      await c.query(
        `INSERT INTO social_follower_count (network, day, followers, typed_by, typed_by_name)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (network, day) DO UPDATE
           SET followers = EXCLUDED.followers, typed_by = EXCLUDED.typed_by,
               typed_by_name = EXCLUDED.typed_by_name, typed_at = now()`,
        [count.network, count.day, count.followers, by.id, by.name],
      );
      return {
        target: `${count.network} ${count.day}`,
        previous:
          before === null ? null : { followers: before.followers, typed_by: before.typed_by_name },
        next: { followers: count.followers },
      };
    });
  }

  // -------------------------------------------------------------------------
  // Read back for the page.
  // -------------------------------------------------------------------------

  /** Each post's marks, the reader's own first. */
  async marksOf(
    posts: readonly { id: string }[],
    reader: string,
  ): Promise<Map<string, SocialMark[]>> {
    const { rows } = await this.pool.query<
      { post_id: string; person: string; person_name: string; marked_at: Date } & MarkGiven
    >(
      `SELECT post_id, person, person_name, verdict, about, note, marked_at
         FROM social_post_mark WHERE post_id = ANY ($1::uuid[])
        ORDER BY person <> $2::uuid, marked_at`,
      [posts.map((p) => p.id), reader],
    );
    const out = new Map<string, SocialMark[]>();
    for (const row of rows) {
      const mark: SocialMark = {
        by: row.person_name,
        mine: row.person === reader,
        verdict: row.verdict,
        about: row.about,
        note: row.note,
        marked_at: row.marked_at.toISOString(),
      };
      out.set(row.post_id, [...(out.get(row.post_id) ?? []), mark]);
    }
    return out;
  }

  /** The open experiments, and those begun lately; the newest first. */
  async experiments(now: Date): Promise<StoredExperiment[]> {
    const { rows } = await this.pool.query<StoredExperiment>(
      `SELECT id, network, title, change, expected, from_day::text AS "from",
              until_day::text AS "until", started_by_name AS by, created_at, ended_at,
              ended_by_name AS ended_by, conclusion
         FROM social_experiment
        WHERE ended_at IS NULL OR from_day >= $1::date
        ORDER BY from_day DESC, created_at DESC`,
      [addDays(londonDay(now), -SOCIAL_EXPERIMENT_SHOWN_DAYS)],
    );
    return rows;
  }

  async followers(now: Date): Promise<SocialFollowerCount[]> {
    const { rows } = await this.pool.query<SocialFollowerCount>(
      `SELECT network, day::text AS day, followers, typed_by_name AS by
         FROM social_follower_count WHERE day >= $1::date ORDER BY day, network`,
      [addDays(londonDay(now), -SOCIAL_FOLLOWERS_SHOWN_DAYS)],
    );
    return rows;
  }

  // -------------------------------------------------------------------------

  private async markOf(c: PoolClient, by: Person, postId: string) {
    const { rows } = await c.query<{
      verdict: SocialMarkVerdict;
      about: SocialMarkAbout;
      note: string | null;
    }>(
      `SELECT verdict, about, note FROM social_post_mark
        WHERE post_id = $1 AND person = $2 FOR UPDATE`,
      [postId, by.id],
    );
    return rows[0] ?? null;
  }

  /**
   * One write with its audit row. The ceiling locks the person first, so two
   * writes of one person never pass it together; its refusal is counted, so it
   * is kept, and everything else that changed nothing is undone.
   */
  private async write(
    by: Person,
    action: LearningAction,
    step: (c: PoolClient) => Promise<Written | 'same' | Exclude<LearningOutcome, { kind: 'done' }>>,
  ): Promise<LearningOutcome> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const wait = await overCeiling(c, by, LEARNING_CEILING, LEARNING_ACTIONS);
      if (wait !== null) {
        await c.query('COMMIT');
        return { kind: 'limited', retryAfterSeconds: wait };
      }
      const done = await step(c);
      if (done === 'same' || 'kind' in done) {
        await c.query('ROLLBACK');
        return done === 'same' ? { kind: 'done' } : done;
      }
      await this.audit.write(c, {
        actorId: by.id,
        actorName: by.name,
        action,
        targetType: TARGETS[action],
        targetId: done.target,
        reason: REASONS[action],
        previous: done.previous,
        next: done.next,
      });
      await c.query('COMMIT');
      return { kind: 'done' };
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }
}

const TARGETS: Record<LearningAction, string> = {
  'social_learning.mark': 'social_post',
  'social_learning.unmark': 'social_post',
  'social_learning.experiment_start': 'social_experiment',
  'social_learning.experiment_end': 'social_experiment',
  'social_learning.followers': 'social_follower_count',
};
