import { Inject, Injectable } from '@nestjs/common';
import type {
  ConsoleCrewAct,
  ConsoleCrewChoice,
  ConsoleCrewContact,
  ConsoleCrewDay,
  ConsoleCrewMark,
  ConsoleCrewMember,
  ConsoleCrewOutcome,
  ConsoleCrewPersona,
  ConsoleCrewRemoval,
  ConsoleCrewTrouble,
  CrewFace,
} from '@fmip/contracts';
import {
  CONSOLE_CREW_ACTS_PAGE,
  CONSOLE_CREW_SLOW_MS,
  CONSOLE_CREW_TROUBLE_DAYS,
  CONSOLE_CREW_TROUBLES,
} from '@fmip/contracts/console';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { type Persona, readPersona } from './persona';

/** What a change did, or why it did nothing. */
export type CrewChange =
  | { kind: 'done'; changed: string[] }
  /** Nobody of that name on this deployment, or it has no account. */
  | { kind: 'missing' }
  /** Every one named stands so already. */
  | { kind: 'already' }
  /** One of them was switched after the page was read. */
  | { kind: 'stale' }
  /** What one of them did is being taken away now. */
  | { kind: 'removing' };

export type ContactChange =
  | { kind: 'done' | 'already'; username: string }
  /** No active member of that name. */
  | { kind: 'missing' };

/** One by its name on the list, or null for all of them. */
export type WhichCrew = string | null;

/** Who asks for a change: the administrator's own account, and why. */
export interface By {
  actorId: string;
  reason: string;
}

interface Standing {
  name: string;
  id: string;
  acting: boolean;
  status: string;
}

const TODAY = `(now() AT TIME ZONE 'UTC')::date`;
/** An id out of an act's target, by its key; compared as one, so that the table's own index finds it. */
const UUID_OF = (key: string): string =>
  `(CASE WHEN a.target ->> '${key}' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
         THEN (a.target ->> '${key}')::uuid END)`;
const OUTCOME = `CASE WHEN a.status IN ('planned', 'running') THEN 'waiting' ELSE a.status END`;
const DAY_OF = (where: string): string => `(
  SELECT jsonb_build_object(
           'waiting', count(*) FILTER (WHERE a.status IN ('planned', 'running')),
           'done', count(*) FILTER (WHERE a.status = 'done'),
           'refused', count(*) FILTER (WHERE a.status = 'refused'),
           'failed', count(*) FILTER (WHERE a.status = 'failed'),
           'skipped', count(*) FILTER (WHERE a.status = 'skipped'))
    FROM crew_action a WHERE a.day = ${TODAY}${where})`;

const LANGUAGES = ['en', 'fa'] as const;
/** As many members as one form offers to choose from; the username of another is typed. */
const CHOICES_MAX = 200;

function wholePersona(name: string, stored: Record<string, unknown>): Persona | null {
  try {
    return readPersona(name, stored);
  } catch {
    return null;
  }
}

const iso = (at: Date | null): string | null => at?.toISOString() ?? null;

/**
 * The crew as the team sees it (T-2464, D-658 point 10): who they are, what
 * their journal says, and the switches. It counts nothing for a member, and
 * shows no member's words, for there are none in the journal; what it wrote to
 * one member alone, and in a group that is not public, is for a reader with `all`.
 */
@Injectable()
export class CrewDeskStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** For a visitor: a hidden one is not said to exist, and one whose persona is not whole has no word of it. */
  async faces(): Promise<CrewFace[]> {
    const { rows } = await this.pool.query<{
      name: string;
      username: string;
      acting: boolean;
      persona: Record<string, unknown>;
    }>(
      `SELECT c.name, u.username, c.acting, p.persona
         FROM crew_member c
         JOIN user_account u ON u.id = c.user_id AND u.status = 'active'
         JOIN LATERAL (SELECT persona FROM crew_persona
                        WHERE name = c.name ORDER BY version DESC LIMIT 1) p ON true
        ORDER BY u.username`,
    );
    return rows.flatMap(({ name, username, acting, persona }) => {
      const whole = wholePersona(name, persona);
      return whole === null
        ? []
        : [{ username, mission: whole.mission, language: whole.language, acting }];
    });
  }

  async members(which: WhichCrew): Promise<ConsoleCrewMember[]> {
    const { rows } = await this.pool.query<{
      name: string;
      username: string | null;
      persona: Record<string, unknown>;
      version: number;
      acting: boolean;
      shown: boolean;
      today: ConsoleCrewDay;
      next_act: string | null;
      next_at: Date | null;
      last_act_at: Date | null;
      switched_at: Date;
      change: ConsoleCrewMark['change'] | null;
      change_by: string | null;
      change_at: Date | null;
      change_reason: string | null;
    }>(
      `SELECT c.name, u.username, p.persona, p.version, c.acting,
              coalesce(u.status = 'active', false) AS shown,
              ${DAY_OF(' AND a.name = c.name')} AS today,
              next.act AS next_act, next.planned_for AS next_at,
              (SELECT max(a.finished_at) FROM crew_action a
                WHERE a.name = c.name AND a.status NOT IN ('planned', 'running', 'skipped')) AS last_act_at,
              c.updated_at AS switched_at,
              mark.change, mark.change_by, mark.change_at, mark.change_reason
         FROM crew_member c
         JOIN LATERAL (SELECT persona, version FROM crew_persona
                        WHERE name = c.name ORDER BY version DESC LIMIT 1) p ON true
         LEFT JOIN user_account u ON u.id = c.user_id
         LEFT JOIN LATERAL (
           SELECT act, planned_for FROM crew_action
            WHERE name = c.name AND status = 'planned' AND c.acting
            ORDER BY planned_for LIMIT 1) next ON true
         LEFT JOIN LATERAL (
           SELECT substr(a.action, length('crew.') + 1) AS change, coalesce(by.username, '') AS change_by,
                  a.created_at AS change_at, a.reason AS change_reason
             FROM audit_log a LEFT JOIN user_account by ON by.id = a.actor_id
            WHERE a.target_type = 'crew' AND a.target_id = c.user_id::text
            ORDER BY a.created_at DESC, a.id DESC LIMIT 1) mark ON true
        WHERE $1::text IS NULL OR c.name = $1
        ORDER BY c.name`,
      [which],
    );
    return rows.map((row) => {
      // One that is not whole is shown as far as it goes: the stop is on this page too.
      const persona = wholePersona(row.name, row.persona);
      const text = (key: string, or: string): string =>
        typeof row.persona[key] === 'string' ? row.persona[key] : or;
      return {
        name: row.name,
        username: row.username,
        display_name: text('display_name', row.name),
        display_name_fa: text('display_name_fa', row.name),
        whole: persona !== null,
        language: LANGUAGES.find((one) => one === row.persona['language']) ?? null,
        mission: text('mission', ''),
        acting: row.acting,
        shown: row.shown,
        persona_version: row.version,
        today: row.today,
        next: row.next_act === null ? null : { act: row.next_act, at: iso(row.next_at)! },
        last_act_at: iso(row.last_act_at),
        switched_at: iso(row.switched_at)!,
        last_change:
          row.change === null
            ? null
            : {
                change: row.change,
                by: row.change_by!,
                at: iso(row.change_at)!,
                reason: row.change_reason!,
              },
      };
    });
  }

  async persona(name: string): Promise<ConsoleCrewPersona | null> {
    const { rows } = await this.pool.query<{
      version: number;
      persona: Record<string, unknown>;
      created_at: Date;
    }>(
      `SELECT version, persona, created_at FROM crew_persona
        WHERE name = $1 ORDER BY version DESC LIMIT 1`,
      [name],
    );
    const [row] = rows;
    const persona = row === undefined ? null : wholePersona(name, row.persona);
    if (row === undefined || persona === null) return null;
    const { voice, lean, habits, teams, competitions } = persona;
    const since = iso(row.created_at)!;
    return { version: row.version, since, voice, lean, habits, teams, competitions };
  }

  async today(): Promise<{ today: ConsoleCrewDay; written: number; made_at: string | null }> {
    const { rows } = await this.pool.query<{
      today: ConsoleCrewDay;
      written: number;
      made_at: Date | null;
    }>(
      `SELECT ${DAY_OF('')} AS today, (SELECT min(created_at) FROM crew_member) AS made_at,
              (SELECT count(*)::int FROM crew_action
                WHERE day = ${TODAY} AND status = 'done'
                  AND (said IS NOT NULL OR said_gone_at IS NOT NULL)) AS written`,
    );
    return { ...rows[0]!, made_at: iso(rows[0]!.made_at) };
  }

  /**
   * What went wrong lately, one line for the same thing however often. An act a
   * restart cut off is left out: that is ours, at every release.
   */
  async troubles(): Promise<ConsoleCrewTrouble[]> {
    const { rows } = await this.pool.query<
      Omit<ConsoleCrewTrouble, 'first_at' | 'last_at'> & { first_at: Date; last_at: Date }
    >(
      `WITH lately AS (
         SELECT * FROM crew_action
          WHERE day > ${TODAY} - $1::int AND status IN ('done', 'refused', 'failed')
            AND reason IS DISTINCT FROM 'cut_off'),
       met AS (
         SELECT 'refused' AS kind, refusal AS why, * FROM lately WHERE status = 'refused' AND NOT expected
         UNION ALL
         SELECT 'failed', CASE reason WHEN 'site_fault' THEN coalesce(refusal, reason) ELSE reason END, *
           FROM lately WHERE status = 'failed'
         UNION ALL
         SELECT 'not_seen', NULL, * FROM lately WHERE status = 'done' AND seen = false
         UNION ALL
         SELECT 'slow', NULL, * FROM lately WHERE took_ms > $2)
       SELECT kind, act, route, http_status, why, count(*)::int AS times,
              count(DISTINCT name)::int AS members, max(took_ms) AS took_ms,
              min(finished_at) AS first_at, max(finished_at) AS last_at
         FROM met GROUP BY kind, act, route, http_status, why
        ORDER BY times DESC, last_at DESC, kind, act LIMIT ${CONSOLE_CREW_TROUBLES}`,
      [CONSOLE_CREW_TROUBLE_DAYS, CONSOLE_CREW_SLOW_MS],
    );
    return rows.map((row) => ({
      ...row,
      first_at: iso(row.first_at)!,
      last_at: iso(row.last_at)!,
    }));
  }

  async contactCounts(): Promise<{ listed: number; people: number }> {
    const { rows } = await this.pool.query<{ listed: number; people: number }>(
      `SELECT count(*) FILTER (WHERE EXISTS (SELECT 1 FROM crew_contact c WHERE c.member_id = p.id))::int AS listed,
              count(*)::int AS people
         FROM person_account p WHERE p.status = 'active'`,
    );
    return rows[0]!;
  }

  async contacts(): Promise<ConsoleCrewContact[]> {
    const { rows } = await this.pool.query<{
      username: string;
      display_name: string;
      active: boolean;
      by: string;
      at: Date;
      reason: string;
    }>(
      `SELECT p.username, p.display_name, p.status = 'active' AS active,
              coalesce(by.username, '') AS by, c.added_at AS at, c.reason
         FROM crew_contact c JOIN person_account p ON p.id = c.member_id
         LEFT JOIN user_account by ON by.id = c.added_by
        ORDER BY p.username`,
    );
    return rows.map(({ username, display_name, active, by, at, reason }) => ({
      username,
      display_name,
      active,
      added: { by, at: iso(at)!, reason },
    }));
  }

  /** The active members off the list, by username: whom an administrator may put on it. */
  async contactChoices(): Promise<{ members: ConsoleCrewChoice[]; total: number }> {
    const { rows } = await this.pool.query<ConsoleCrewChoice & { total: number }>(
      `SELECT p.username, p.display_name, count(*) OVER ()::int AS total
         FROM person_account p
        WHERE p.status = 'active'
          AND NOT EXISTS (SELECT 1 FROM crew_contact c WHERE c.member_id = p.id)
        ORDER BY p.username LIMIT $1`,
      [CHOICES_MAX],
    );
    return {
      members: rows.map(({ username, display_name }) => ({ username, display_name })),
      total: rows[0]?.total ?? 0,
    };
  }

  /** The removal that runs, else the last one. */
  async removal(): Promise<ConsoleCrewRemoval | null> {
    const { rows } = await this.pool.query<{
      id: string;
      scope: ConsoleCrewRemoval['scope'];
      names: string[];
      by: string;
      asked_at: Date;
      reason: string;
      state: ConsoleCrewRemoval['state'];
      held: string | null;
      total: number;
      gone: ConsoleCrewRemoval['gone'];
      finished_at: Date | null;
    }>(
      `SELECT r.id, r.scope, r.names, coalesce(by.username, '') AS by, r.asked_at, r.reason,
              r.state, r.held, coalesce((r.preview ->> 'total')::int, 0) AS total, r.gone, r.finished_at
         FROM crew_removal r LEFT JOIN user_account by ON by.id = r.asked_by
        ORDER BY r.state = 'running' DESC, r.asked_at DESC LIMIT 1`,
    );
    const [row] = rows;
    if (row === undefined) return null;
    const { by, asked_at, reason, finished_at, ...rest } = row;
    return {
      ...rest,
      asked: { by, at: iso(asked_at)!, reason },
      finished_at: iso(finished_at),
    };
  }

  /**
   * The journal, a page at a time: what was done, the latest first; and what
   * waits, asked for alone, the soonest first.
   */
  async acts(asked: {
    name: WhichCrew;
    outcome: ConsoleCrewOutcome | null;
    act: string | null;
    /** Only those with words of its own. */
    said: boolean;
    page: number;
    /** Whether the reader may see what was between it and one member, or in a group that is not public. */
    all: boolean;
  }): Promise<{ acts: ConsoleCrewAct[]; total: number }> {
    const which = `($1::text IS NULL OR a.name = $1) AND ($2::text IS NULL OR a.act = $2)
      AND CASE WHEN $3::text IS NULL THEN a.status <> 'planned' ELSE ${OUTCOME} = $3 END
      AND (a.said IS NOT NULL OR NOT $4::boolean)`;
    const values = [asked.name, asked.act, asked.outcome, asked.said];
    const order =
      asked.outcome === 'waiting'
        ? 'a.planned_for, a.name, a.number'
        : 'coalesce(a.finished_at, a.started_at) DESC, a.id';
    const [{ rows }, count] = await Promise.all([
      this.pool.query<
        Omit<ConsoleCrewAct, 'planned_for' | 'finished_at' | 'said_gone_at' | 'match'> & {
          planned_for: Date;
          finished_at: Date | null;
          said_gone_at: Date | null;
          fixture_id: string | null;
          home: string | null;
          away: string | null;
        }
      >(
        `WITH page AS (
           SELECT a.*, row_number() OVER (ORDER BY ${order}) AS place FROM crew_action a WHERE ${which}
            ORDER BY ${order} LIMIT ${CONSOLE_CREW_ACTS_PAGE} OFFSET $5)
         SELECT a.id, a.name, a.act, ${OUTCOME} AS outcome, a.planned_for, a.finished_at,
                CASE WHEN a.reason = 'site_fault' THEN coalesce(a.refusal, a.reason)
                     ELSE coalesce(a.reason, a.refusal) END AS why,
                a.expected, a.seen, a.route, a.http_status, a.took_ms, a.said_gone_at,
                f.id AS fixture_id, home.name AS home, away.name AS away, closed.withheld,
                CASE WHEN NOT closed.withheld THEN a.said END AS said,
                CASE WHEN NOT closed.withheld THEN g.name END AS "group",
                CASE WHEN NOT closed.withheld THEN m.username END AS member,
                coalesce(club.name, contest.name, tale.headline, a.target ->> 'q') AS about
           FROM page a
           LEFT JOIN fixture f ON f.id = ${UUID_OF('fixture')}
           LEFT JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
           LEFT JOIN team home ON home.id = h.team_id
           LEFT JOIN fixture_participant w ON w.fixture_id = f.id AND w.side = 'away'
           LEFT JOIN team away ON away.id = w.team_id
           LEFT JOIN team club ON club.id = ${UUID_OF('team')}
           LEFT JOIN competition contest ON contest.id = ${UUID_OF('competition')}
           LEFT JOIN LATERAL (
             SELECT v.headline FROM story s JOIN article_version v ON v.article_id = s.promoted_article_id
              WHERE s.id = ${UUID_OF('story')}
              ORDER BY v.created_at DESC, v.version_number DESC LIMIT 1) tale ON true
           LEFT JOIN user_group g ON g.id = ${UUID_OF('group')}
           LEFT JOIN user_account m ON m.id = coalesce(${UUID_OF('person')}, ${UUID_OF('member')})
                                    OR m.username = a.target ->> 'member'
          -- A group that is gone may have been any: it is taken for one that is not public.
          CROSS JOIN LATERAL (
            SELECT NOT $6::boolean AND (a.act = 'direct_message'
                     OR (a.target ? 'group' AND g.visibility IS DISTINCT FROM 'public')) AS withheld) closed
          ORDER BY a.place`,
        [...values, (asked.page - 1) * CONSOLE_CREW_ACTS_PAGE, asked.all],
      ),
      this.pool.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM crew_action a WHERE ${which}`,
        values,
      ),
    ]);
    return {
      total: count.rows[0]!.total,
      acts: rows.map(({ fixture_id, home, away, ...row }) => ({
        ...row,
        planned_for: iso(row.planned_for)!,
        finished_at: iso(row.finished_at),
        said_gone_at: iso(row.said_gone_at),
        match:
          fixture_id === null || home === null || away === null
            ? null
            : { id: fixture_id, home, away },
      })),
    };
  }

  /** By what names these accounts go now, for a page and never to be kept. */
  async usernames(ids: readonly string[]): Promise<Map<string, string>> {
    const { rows } = await this.pool.query<{ id: string; username: string }>(
      'SELECT id, username FROM user_account WHERE id = ANY ($1::uuid[])',
      [ids],
    );
    return new Map(rows.map((row) => [row.id, row.username]));
  }

  /**
   * Stops one or all, in the caller's transaction: their rows first, since a
   * request that asks whether its member still acts waits for them, and then
   * every open session. Of one that is stopped already too, whose session a
   * fault may have left open.
   */
  async stopWithin(client: PoolClient, which: WhichCrew, by: By): Promise<CrewChange> {
    const all = await this.standing(client, which);
    if (all.length === 0) return { kind: 'missing' };
    const ids = all.map((one) => one.id);
    await client.query(
      'UPDATE crew_member SET acting = false WHERE user_id = ANY ($1) AND acting',
      [ids],
    );
    const { rows } = await client.query<{ user_id: string }>(
      `UPDATE session SET revoked_at = now()
        WHERE user_id = ANY ($1) AND revoked_at IS NULL RETURNING user_id`,
      [ids],
    );
    const ended = new Map<string, number>();
    for (const { user_id: id } of rows) ended.set(id, (ended.get(id) ?? 0) + 1);
    const moved = all.filter((one) => one.acting || ended.has(one.id));
    if (moved.length === 0) return { kind: 'already' };
    for (const one of moved)
      await record(
        client,
        'crew.stopped',
        'crew',
        one.id,
        by,
        { acting: one.acting },
        {
          acting: false,
          sessions_ended: ended.get(one.id) ?? 0,
        },
      );
    return { kind: 'done', changed: moved.map((one) => one.name) };
  }

  /**
   * Starts one or all that have an account, and shows them to visitors. Whether
   * its persona is the newest on the list is the command's to ask: here it
   * starts with the one it has.
   */
  async startWithin(
    client: PoolClient,
    which: WhichCrew,
    by: By,
    seen: string,
  ): Promise<CrewChange> {
    const all = await this.standing(client, which);
    if (all.length === 0) return { kind: 'missing' };
    const moved = all.filter((one) => !one.acting || one.status !== 'active');
    if (moved.length === 0) return { kind: 'already' };
    // The newest on the page, where one whose account was removed stands too.
    const { rows: newest } = await client.query<{ last: Date }>(
      'SELECT max(updated_at) AS last FROM crew_member WHERE $1::text IS NULL OR name = $1',
      [which],
    );
    if (newest[0]!.last.toISOString() !== seen) return { kind: 'stale' };
    const { rowCount: removing } = await client.query(
      "SELECT 1 FROM crew_removal WHERE state = 'running' AND names && $1::text[]",
      [moved.map((one) => one.name)],
    );
    if (removing !== 0) return { kind: 'removing' };
    const ids = moved.map((one) => one.id);
    await client.query(
      `UPDATE user_account SET status = 'active' WHERE id = ANY ($1) AND kind = 'crew'`,
      [ids],
    );
    await client.query('UPDATE crew_member SET acting = true WHERE user_id = ANY ($1)', [ids]);
    for (const one of moved)
      await record(
        client,
        'crew.started',
        'crew',
        one.id,
        by,
        {
          acting: one.acting,
          status: one.status,
        },
        { acting: true, status: 'active' },
      );
    return { kind: 'done', changed: moved.map((one) => one.name) };
  }

  /** The account behind a username of a person, for a list of members that names nobody else. */
  async personOf(username: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ id: string }>(
      'SELECT id FROM person_account WHERE username = $1',
      [username],
    );
    return rows[0]?.id ?? null;
  }

  /**
   * Puts a member on the list, or takes one off. A person alone, and one who is
   * active to be put on. The account is held from its reading on, and of two who
   * do the same at once the second is told that it is done (T-2521).
   */
  async contactWithin(
    client: PoolClient,
    member: string,
    listed: boolean,
    by: By,
  ): Promise<ContactChange> {
    const { rows } = await client.query<{ id: string; username: string; listed: boolean }>(
      `SELECT p.id, p.username, EXISTS (SELECT 1 FROM crew_contact c WHERE c.member_id = p.id) AS listed
         FROM person_account p WHERE p.id = $1 AND (p.status = 'active' OR NOT $2::boolean)
          FOR KEY SHARE OF p`,
      [member, listed],
    );
    const [one] = rows;
    if (one === undefined) return { kind: 'missing' };
    const already: ContactChange = { kind: 'already', username: one.username };
    if (one.listed === listed) return already;
    const { rowCount } = listed
      ? await client.query(
          `INSERT INTO crew_contact (member_id, added_by, reason) VALUES ($1, $2, $3)
           ON CONFLICT (member_id) DO NOTHING`,
          [one.id, by.actorId, by.reason],
        )
      : await client.query('DELETE FROM crew_contact WHERE member_id = $1', [one.id]);
    if (rowCount === 0) return already;
    await record(
      client,
      listed ? 'crew.contact_added' : 'crew.contact_removed',
      'user_account',
      one.id,
      by,
      { crew_contact: !listed },
      { crew_contact: listed },
    );
    return { kind: 'done', username: one.username };
  }

  /** Those with an account, their rows held until the commit. */
  private async standing(client: PoolClient, which: WhichCrew): Promise<Standing[]> {
    const { rows } = await client.query<Standing>(
      `SELECT c.name, c.user_id AS id, c.acting, u.status
         FROM crew_member c JOIN user_account u ON u.id = c.user_id
        WHERE $1::text IS NULL OR c.name = $1
        ORDER BY c.name FOR UPDATE OF c`,
      [which],
    );
    return rows;
  }
}

/** The site's own audit row of a change of the crew (rule 10), under the administrator. */
async function record(
  client: PoolClient,
  action: string,
  type: string,
  id: string,
  { actorId, reason }: By,
  previous: object,
  next: object,
): Promise<void> {
  await client.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [actorId, action, type, id, reason, JSON.stringify(previous), JSON.stringify(next)],
  );
}
