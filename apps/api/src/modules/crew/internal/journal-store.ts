import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { blocked } from './blocked';
import type { Known } from './moment';
import { type ActName, ANSWERS, type PlannedAct, TOUCHES } from './plan';
import type { Person } from './rules';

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

/** How long an act may be under way before it is taken for one that a restart cut off. */
const CUT_OFF = '15 minutes';
/** How late an act may be and still be done: past it, a day's plan has moved on. */
const TOO_LATE = '2 hours';

/**
 * An act that counts: done, or perhaps done. The site may have finished what it
 * did not answer in time, or what a restart cut off, so a ceiling counts both.
 */
const COUNTS = `(status = 'done' OR reason IN ('no_answer', 'cut_off'))`;

/**
 * What the journal says an act was about, or made: ids, and short words of the
 * code's own. Anything else is refused, so no member's words can come to stand
 * in it (D-658 point 6). `q` alone is words: what it searched for, which are the
 * code's or the names it likes.
 */
export function ids(of: Readonly<Record<string, string>>): string {
  for (const [key, value] of Object.entries(of))
    if (typeof value !== 'string' || (key !== 'q' && !/^[\w-]{1,64}$/.test(value)))
      throw new Error(`the crew's journal keeps no words: ${key}`);
  return JSON.stringify(of);
}

/** SQL for the crew's journal (T-2454, D-658). The rows are final once ended, by the database. */
@Injectable()
export class CrewJournalStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Ends what will not be done any more: cut off by a restart, or planned too long ago. */
  async close(): Promise<number> {
    const { rowCount } = await this.pool.query(
      `UPDATE crew_action
          SET status = CASE status WHEN 'running' THEN 'failed' ELSE 'skipped' END,
              reason = CASE status WHEN 'running' THEN 'cut_off' ELSE 'too_late' END,
              finished_at = now()
        WHERE (status = 'running' AND started_at < now() - $1::interval)
           OR (status = 'planned' AND planned_for < now() - $2::interval)`,
      [CUT_OFF, TOO_LATE],
    );
    return rowCount ?? 0;
  }

  /** Who acts and has no act yet on this day, with the newest version of its persona. */
  async unplanned(
    day: string,
  ): Promise<{ name: string; version: number; persona: Record<string, unknown> }[]> {
    const { rows } = await this.pool.query<{
      name: string;
      version: number;
      persona: Record<string, unknown>;
    }>(
      `SELECT DISTINCT ON (m.name) m.name, p.version, p.persona
         FROM crew_member m JOIN crew_persona p ON p.name = m.name
        WHERE m.acting
          AND NOT EXISTS (SELECT 1 FROM crew_action a WHERE a.name = m.name AND a.day = $1)
        ORDER BY m.name, p.version DESC`,
      [day],
    );
    return rows;
  }

  /** Writes a day's plan; the same day a second time writes nothing. */
  async plan(
    who: { name: string; version: number },
    day: string,
    acts: readonly PlannedAct[],
  ): Promise<number> {
    const { rowCount } = await this.pool.query(
      `INSERT INTO crew_action (name, persona_version, day, number, planned_for, act, seed)
       SELECT $1, $2, $3, number, planned_for, act, seed
         FROM unnest($4::int[], $5::timestamptz[], $6::text[], $7::text[])
              AS planned (number, planned_for, act, seed)
       ON CONFLICT ON CONSTRAINT crew_action_once DO NOTHING`,
      [
        who.name,
        who.version,
        day,
        acts.map((one) => one.number),
        acts.map((one) => one.planned_for),
        acts.map((one) => one.act),
        acts.map((one) => one.seed),
      ],
    );
    return rowCount ?? 0;
  }

  /** How many acts are under way; of one of the crew, or of all of it. */
  async underWay(name: string | null): Promise<number> {
    const { rows } = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM crew_action
        WHERE status = 'running' AND ($1::text IS NULL OR name = $1)`,
      [name],
    );
    return rows[0]!.n;
  }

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

  /** The usernames of the others that act, in no order that means anything. */
  async others(name: string): Promise<string[]> {
    const { rows } = await this.pool.query<{ username: string }>(
      `SELECT a.username FROM crew_member m JOIN user_account a ON a.id = m.user_id
        WHERE m.acting AND m.name <> $1 AND a.status = 'active' ORDER BY a.username`,
      [name],
    );
    return rows.map((row) => row.username);
  }

  /**
   * Who these usernames are. A person is counted by what the whole crew did to
   * them since midnight UTC: `target.person` is written before an act is done, and
   * `target.reply` where a private message answers theirs. To `me`, one of the
   * crew, a member it is blocked with is not on the list, wherever they write.
   */
  async know(usernames: readonly string[], me: string): Promise<Map<string, Known>> {
    const { rows } = await this.pool.query<
      { username: string; id: string; crew: boolean } & Person
    >(
      `SELECT a.username, a.id, a.kind = 'crew' AS crew,
              a.status = 'active' AND EXISTS (SELECT 1 FROM crew_contact c WHERE c.member_id = a.id)
                AND NOT ${blocked('a.id', '$4')} AS listed,
              today.touched, today.answered
         FROM user_account a
         LEFT JOIN LATERAL (
           SELECT count(*) FILTER (WHERE act = ANY ($2::text[]) AND NOT target ? 'reply')::int AS touched,
                  count(*) FILTER (WHERE act = ANY ($3::text[]) OR target ? 'reply')::int AS answered
             FROM crew_action
            WHERE target ->> 'person' = a.id::text AND ${COUNTS}
              AND finished_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
         ) today ON true
        WHERE a.username = ANY ($1::text[]) AND a.kind <> 'robot'`,
      [usernames, TOUCHES, ANSWERS, me],
    );
    return new Map(
      rows.map(({ username, id, crew, ...person }) => [
        username,
        crew ? { id, crew } : { id, crew, ...person },
      ]),
    );
  }

  /** How often the whole crew has done an act, or done it about the same; today begins at midnight UTC. */
  async done(
    act: ActName,
    when: 'today' | 'ever',
    about: Record<string, string> = {},
  ): Promise<number> {
    const { rows } = await this.pool.query<{ done: number }>(
      `SELECT count(*)::int AS done FROM crew_action
        WHERE act = $1 AND ${COUNTS} AND target @> $3::jsonb
          AND ($2 OR finished_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`,
      [act, when === 'ever', JSON.stringify(about)],
    );
    return rows[0]!.done;
  }

  /** Whether the crew has ever done an act about the same. */
  async before(act: ActName, about: Record<string, string>): Promise<boolean> {
    const { rows } = await this.pool.query<{ was: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM crew_action
                       WHERE act = $1 AND ${COUNTS} AND target @> $2::jsonb) AS was`,
      [act, JSON.stringify(about)],
    );
    return rows[0]!.was;
  }

  /** The usernames of the active members on the list. */
  async listed(): Promise<string[]> {
    const { rows } = await this.pool.query<{ username: string }>(
      `SELECT p.username FROM crew_contact c
         JOIN person_account p ON p.id = c.member_id AND p.status = 'active' ORDER BY p.username`,
    );
    return rows.map((row) => row.username);
  }

  /** How many people in a group are not on the list, or blocked with `me`. */
  async strangersIn(groupId: string, me: string): Promise<number> {
    const { rows } = await this.pool.query<{ strangers: number }>(
      `SELECT count(*)::int AS strangers
         FROM group_member g JOIN person_account p ON p.id = g.user_id
        WHERE g.group_id = $1
          AND (NOT EXISTS (SELECT 1 FROM crew_contact c WHERE c.member_id = g.user_id)
               OR ${blocked('g.user_id', '$2')})`,
      [groupId, me],
    );
    return rows[0]!.strangers;
  }

  /** What it turned out to be about: written once, before it is done. */
  async aim(id: string, target: Record<string, string>): Promise<void> {
    await this.pool.query('UPDATE crew_action SET target = $2 WHERE id = $1', [id, ids(target)]);
  }

  async finish(id: string, end: ActEnd): Promise<void> {
    const asked = end.status === 'skipped' ? null : end;
    // The server's clock may be set back while an act is under way; it ends no earlier than it began.
    const { rowCount } = await this.pool.query(
      `UPDATE crew_action
          SET status = $2, finished_at = greatest(now(), started_at), reason = $3, route = $4, http_status = $5,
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
