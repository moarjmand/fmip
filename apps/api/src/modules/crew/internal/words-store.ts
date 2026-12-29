import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import type { ModelUse } from './rules';

/** How many of its own texts, and of the whole crew's, a new one is held against. */
const OWN_LATELY = 50;
const CREW_LATELY = 30;

/** What the writer asks the database (T-2456, D-658). */
@Injectable()
export class CrewWordsStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** The crew's calls to the model since midnight UTC: a refused text cost as much as a good one. */
  async modelUse(): Promise<ModelUse> {
    const { rows } = await this.pool.query<{
      calls: number;
      tokens: number;
      failures: number;
      since: number | null;
    }>(
      `WITH today AS (
         SELECT id, at, outcome, input_tokens + output_tokens AS tokens FROM llm_call
          WHERE purpose = 'crew' AND at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
       SELECT count(*)::int AS calls, coalesce(sum(tokens), 0)::int AS tokens,
              count(*) FILTER (
                WHERE id > coalesce((SELECT max(id) FROM today WHERE outcome = 'completed'), 0)
              )::int AS failures,
              (SELECT extract(epoch FROM clock_timestamp() - max(at))::float8 FROM llm_call
                WHERE at > clock_timestamp() - interval '1 hour') AS since
         FROM today`,
    );
    return rows[0]!;
  }

  /** What it and the others of the crew wrote lately. */
  async lately(name: string): Promise<string[]> {
    const { rows } = await this.pool.query<{ said: string }>(
      `(SELECT said FROM crew_action WHERE name = $1 AND said IS NOT NULL
         ORDER BY finished_at DESC LIMIT $2)
       UNION
       (SELECT said FROM crew_action WHERE said IS NOT NULL ORDER BY finished_at DESC LIMIT $3)`,
      [name, OWN_LATELY, CREW_LATELY],
    );
    return rows.map((row) => row.said);
  }

  /**
   * Whose words may reach the model when this one writes: the crew's, and those
   * of active members on the list that it is not blocked with.
   */
  async heard(name: string): Promise<{ crew: ReadonlySet<string>; contact: ReadonlySet<string> }> {
    const { rows } = await this.pool.query<{ id: string; crew: boolean }>(
      `SELECT user_id AS id, true AS crew FROM crew_member WHERE user_id IS NOT NULL
       UNION ALL
       SELECT c.member_id, false FROM crew_contact c
         JOIN person_account p ON p.id = c.member_id AND p.status = 'active'
        WHERE NOT EXISTS (SELECT 1 FROM crew_member m
                           WHERE m.name = $1 AND users_blocked(c.member_id, m.user_id))`,
      [name],
    );
    const of = (crew: boolean) =>
      new Set(rows.filter((row) => row.crew === crew).map((row) => row.id));
    return { crew: of(true), contact: of(false) };
  }
}
