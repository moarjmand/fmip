import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';

/** An act of the plan, taken: its row says `running`, and nobody else takes it. */
export interface TakenAct {
  id: string;
  /** Which of the crew, by its name on the list, and its account. */
  name: string;
  user_id: string;
  persona_version: number;
  persona: Record<string, unknown>;
  act: string;
  /** Ids only: the match, the group, the member, the post answered. */
  target: Record<string, unknown>;
  seed: string;
}

/** What it wrote, and with what. */
export interface CrewWords {
  said: string;
  model: string;
  prompt_version: string;
  tokens_in: number | null;
  tokens_out: number | null;
}

/** How an act ended. `route` is the template, never an address with somebody's name in it. */
export type ActEnd = { words?: CrewWords } & (
  | { status: 'skipped'; reason: string }
  | {
      status: 'done';
      route: string;
      http_status: number;
      took_ms: number;
      made: Record<string, string> | null;
      /** Whether a second look found it; null when nothing was looked for. */
      seen: boolean | null;
    }
  | {
      status: 'refused';
      route: string;
      http_status: number;
      took_ms: number;
      refusal: string | null;
      /** Whether the act knew it could be refused so. */
      expected: boolean;
    }
  | {
      status: 'failed';
      route: string | null;
      http_status: number | null;
      took_ms: number | null;
      refusal: string | null;
      reason: string;
    }
);

/**
 * What the journal says an act was about, or made: ids, and short words of the
 * code's own. Anything else is refused, so no member's words can come to stand
 * in it (D-658 point 6).
 */
export function ids(of: Readonly<Record<string, string>>): string {
  for (const [key, value] of Object.entries(of))
    if (typeof value !== 'string' || !/^[\w-]{1,64}$/.test(value))
      throw new Error(`the crew's journal keeps no words: ${key}`);
  return JSON.stringify(of);
}

/** SQL for the crew's journal (T-2454, D-658). The rows are final once ended, by the database. */
@Injectable()
export class CrewJournalStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** The oldest act due of one that acts, taken; null when there is none. */
  async take(): Promise<TakenAct | null> {
    const { rows } = await this.pool.query<TakenAct>(
      `UPDATE crew_action a
          SET status = 'running', started_at = now()
         FROM crew_member c, crew_persona p
        WHERE a.id = (
                SELECT due.id FROM crew_action due JOIN crew_member m ON m.name = due.name
                 WHERE due.status = 'planned' AND due.planned_for <= now() AND m.acting
                 ORDER BY due.planned_for, due.name, due.number
                 LIMIT 1 FOR UPDATE OF due SKIP LOCKED)
          AND c.name = a.name AND p.name = a.name AND p.version = a.persona_version
       RETURNING a.id, a.name, c.user_id, a.persona_version, p.persona, a.act, a.target, a.seed`,
    );
    return rows[0] ?? null;
  }

  /**
   * Whether it still acts. The row is asked for with a lock that waits for a
   * stop under way: a stop locks it first and ends the sessions after, so a
   * request that passed here was made with a session the stop can see.
   */
  async acts(name: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ acting: boolean }>(
      'SELECT acting FROM crew_member WHERE name = $1 FOR SHARE',
      [name],
    );
    return rows[0]?.acting === true;
  }

  async finish(id: string, end: ActEnd): Promise<void> {
    const asked = end.status === 'skipped' ? null : end;
    const { rowCount } = await this.pool.query(
      `UPDATE crew_action
          SET status = $2, finished_at = now(), reason = $3, route = $4, http_status = $5,
              took_ms = $6, refusal = $7, expected = $8, made = $9, seen = $10,
              said = $11, model = $12, prompt_version = $13, tokens_in = $14, tokens_out = $15
        WHERE id = $1 AND status = 'running'`,
      [
        id,
        end.status,
        end.status === 'skipped' || end.status === 'failed' ? end.reason : null,
        asked?.route ?? null,
        asked?.http_status ?? null,
        asked?.took_ms ?? null,
        end.status === 'refused' || end.status === 'failed' ? end.refusal : null,
        end.status === 'refused' ? end.expected : null,
        end.status === 'done' && end.made !== null ? ids(end.made) : null,
        end.status === 'done' ? end.seen : null,
        end.words?.said ?? null,
        end.words?.model ?? null,
        end.words?.prompt_version ?? null,
        end.words?.tokens_in ?? null,
        end.words?.tokens_out ?? null,
      ],
    );
    if (rowCount !== 1) throw new Error(`crew act ${id} is not under way`);
  }
}
