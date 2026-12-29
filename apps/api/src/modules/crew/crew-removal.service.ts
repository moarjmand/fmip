import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool, type PoolClient } from 'pg';
import { PG_JOBS_POOL, PG_POOL } from '../../database/database.module';
import { CrewService } from './crew.service';
import { CrewDeskStore } from './internal/desk-store';
import {
  type OwnedGroup,
  type RemovalScope,
  type RemovalWork,
  type Removed,
  stepsOf,
} from './internal/removal-steps';

/** What people gave to the crew's things, which goes with them. */
export interface PeoplesShare {
  reactions: number;
  votes: number;
  /** Who follows one of them; gone with the accounts only. */
  followers: number;
}

export interface RemovalPreview {
  scope: RemovalScope;
  /** Whose, by name on the list; only one with an account has anything left. */
  names: string[];
  gone: Removed;
  /** Every number of `gone` added up: what the person who asks for it types back. */
  total: number;
  people: PeoplesShare;
  groups: OwnedGroup[];
  /** Open reports that must be decided before the last of it can go. */
  waits: RemovalWork['waits'];
}

export type RemovalCheck =
  | { status: 'ready'; preview: RemovalPreview }
  /** The number typed is not what would go now. */
  | { status: 'changed'; preview: RemovalPreview }
  | { status: 'running' }
  | { status: 'nobody' }
  /** Not counted now: ask again in a moment. */
  | { status: 'busy' }
  /** Too much to count at once: ask for fewer of them. */
  | { status: 'too_much' };

export type RemovalStart =
  /** `acted`: those that acted until now. */
  { status: 'started'; id: string; acted: string[] } | { status: 'running' } | { status: 'nobody' };

export interface RemovalTurn {
  id: string;
  /** Null when it is over; else why it waits. */
  held: string | null;
}

interface Running {
  id: string;
  scope: RemovalScope;
  members: string[];
  names: string[];
  reason: string;
  /** Null when the administrator's own account went meanwhile. */
  by: string | null;
}

/** How long a removal waits for an act that was under way when its member was stopped. */
const QUIET_SECONDS = 90;
/** A step meets a line somebody wrote in that moment: it is looked at again. */
const TRIES = 3;
/** A preview locks what it counts: it gives up soon rather than let a page or a stop wait. */
const PREVIEW_LIMITS = "SET LOCAL lock_timeout = '2s'; SET LOCAL statement_timeout = '5s'";
/** And no step of it begins after this. */
const PREVIEW_MS = 8_000;
/** How long the crew's own words stay in the journal after what they said is gone (D-658 point 9). */
const WORDS_KEPT = '90 days';

/** Another preview is being made, or what it counts is in use: ask again in a moment. */
export class RemovalBusyError extends Error {
  /** `too_much`: it is more than can be counted at once, and fewer of them can. */
  constructor(readonly why: 'busy' | 'too_much' = 'busy') {
    super(why);
  }
}

/**
 * The accounts an earlier removal could only retire, for a line that still named
 * them: a removal of accounts, `$1`, takes what is left of those with it. What
 * one of them said to another, and nobody else, would else be left for ever.
 */
const TRACES = `(SELECT coalesce(array_agg(a.id ORDER BY a.id), '{}') FROM user_account a
   WHERE $1 = 'accounts' AND a.kind = 'crew' AND a.status = 'deleted')`;

/**
 * Taking away what the crew did (T-2463, D-658 point 9): a preview, a start
 * that needs its number typed back, and a run in steps that a restart does not
 * lose. The preview is the removal itself, done and undone in one transaction,
 * so its numbers are the ones that will be true. The database lets these rows go
 * only while the removal runs, and never a person's (T-2462): what somebody
 * wrote cannot go by a mistake made here.
 */
@Injectable()
export class CrewRemovalService {
  private readonly log = new Logger('Crew');
  private left = false;
  private previewing = false;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(PG_JOBS_POOL) private readonly jobs: Pool,
    private readonly crew: CrewService,
    private readonly desk: CrewDeskStore,
  ) {}

  /** The process is going down: the step under way is the last. */
  leaving(): void {
    this.left = true;
  }

  /** What would go, of these or of all; null when one runs already or there is nobody. */
  async preview(
    scope: RemovalScope,
    names: readonly string[] | null,
  ): Promise<RemovalPreview | null> {
    const whose = await this.whose(names);
    if (whose.length === 0) return null;
    // One at a time: each holds a connection the live scores are read over.
    if (this.previewing) throw new RemovalBusyError();
    this.previewing = true;
    const client = await this.jobs.connect().catch((error: unknown) => {
      this.previewing = false;
      throw error;
    });
    try {
      await client.query('BEGIN');
      await client.query(PREVIEW_LIMITS);
      await client.query("SELECT pg_advisory_xact_lock(hashtext('crew-removal-preview'))");
      const { rows } = await client.query<{ id: string; members: string[] }>(
        `INSERT INTO crew_removal (scope, members, names, reason, preview)
         SELECT $1, $2::uuid[] || ${TRACES}, $3, 'preview', '{}'
          WHERE NOT EXISTS (SELECT 1 FROM crew_removal WHERE state = 'running')
         RETURNING id, members`,
        [scope, whose.map((one) => one.id), whose.map((one) => one.name)],
      );
      if (rows[0] === undefined) return null;
      await worksFor(client, rows[0].id);
      const { members } = rows[0];
      const people = await share(client, members, scope);
      const work: RemovalWork = {
        client,
        scope,
        members,
        gone: {},
        groups: [],
        waits: { groups: 0, accounts: 0 },
      };
      const until = Date.now() + PREVIEW_MS;
      for (const [name, step] of stepsOf(scope)) {
        if (Date.now() > until) throw new RemovalBusyError('too_much');
        if (name !== 'accounts' || work.waits.groups === 0) await step(work);
      }
      // The rules that are asked at the end are asked here, where there is none.
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      const { gone, groups, waits } = work;
      const total = Object.values(gone).reduce((sum, n) => sum + n, 0);
      return { scope, names: whose.map((one) => one.name), gone, total, people, groups, waits };
    } catch (error) {
      const why = unfinished(error);
      throw why === null ? error : new RemovalBusyError(why);
    } finally {
      this.previewing = false;
      // Always: a preview changes nothing.
      await client.query('ROLLBACK');
      client.release();
    }
  }

  /**
   * Whether the number typed back is what would go now, asked before the change
   * and outside it: a preview does the whole removal once and takes it back.
   */
  async check(asked: {
    scope: RemovalScope;
    names: readonly string[] | null;
    total: number;
  }): Promise<RemovalCheck> {
    if ((await this.running()) !== null) return { status: 'running' };
    const preview = await this.preview(asked.scope, asked.names).catch((error: unknown) => {
      if (error instanceof RemovalBusyError) return error.why;
      throw error;
    });
    if (preview === 'busy' || preview === 'too_much') return { status: preview };
    if (preview === null) return { status: (await this.running()) !== null ? 'running' : 'nobody' };
    return { status: preview.total === asked.total ? 'ready' : 'changed', preview };
  }

  /**
   * Stops them and opens the removal, in the caller's transaction and under the
   * lock `crew`, which the caller holds: one who starts them, on the server
   * too, and one who removes take turns. The run itself is the queue's (`run`).
   */
  async startWithin(
    client: PoolClient,
    preview: RemovalPreview,
    asked: { reason: string; by: string },
  ): Promise<RemovalStart> {
    await administrator(client, asked.by);
    const { rowCount: runs } = await client.query(
      "SELECT 1 FROM crew_removal WHERE state = 'running'",
    );
    if (runs !== 0) return { status: 'running' };
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO crew_removal (scope, members, names, reason, asked_by, preview)
       SELECT $1, array_agg(m.user_id ORDER BY m.name) || ${TRACES},
              array_agg(m.name ORDER BY m.name), $3, $4, $5
         FROM crew_member m WHERE m.name = ANY ($2) AND m.user_id IS NOT NULL
       HAVING count(*) > 0
       RETURNING id`,
      [preview.scope, preview.names, asked.reason, asked.by, JSON.stringify(preview)],
    );
    const id = rows[0]?.id;
    if (id === undefined) return { status: 'nobody' };
    // As a stop of each, with its own line on the record: what they were before is said there.
    const { rows: acting } = await client.query<{ name: string }>(
      'SELECT name FROM crew_member WHERE name = ANY ($1) AND acting ORDER BY name FOR UPDATE',
      [preview.names],
    );
    for (const name of preview.names)
      await this.desk.stopWithin(client, name, { actorId: asked.by, reason: asked.reason });
    await audit(client, 'crew.removal_started', id, asked, {
      scope: preview.scope,
      names: preview.names,
      total: preview.total,
    });
    return { status: 'started', id, acted: acting.map((one) => one.name) };
  }

  /**
   * Does what is left of the removal that runs, a step a transaction, and says
   * whether it is over. Null when none runs. Safe to ask for at any time and by
   * two at once: each step takes the removal's own row first.
   */
  async run(quietSeconds = QUIET_SECONDS): Promise<RemovalTurn | null> {
    const removal = await this.running();
    if (removal === null) return null;
    for (const name of removal.names)
      if ((await this.crew.quiet(name, quietSeconds)) > 0)
        return this.hold(removal.id, 'act_under_way');
    let held: string | null = null;
    for (const [name, step] of stepsOf(removal.scope)) {
      // Their names stand in what waits for the moderators.
      if (name === 'accounts' && held !== null) break;
      if (this.left) return { id: removal.id, held: 'cut_off' };
      const waits = await this.step(removal, step);
      if (waits === null) return null;
      if (waits.groups + waits.accounts > 0) held = 'open_report';
    }
    if (held !== null) return this.hold(removal.id, held);
    await this.end(removal);
    this.log.log('a removal of the crew is over', { event: 'crew.removal_done', id: removal.id });
    return { id: removal.id, held: null };
  }

  /** Ends one that runs, in the caller's transaction: what went stays gone, the rest stays. */
  async giveUpWithin(
    client: PoolClient,
    asked: { reason: string; by: string },
  ): Promise<{ id: string; gone: Removed } | null> {
    await administrator(client, asked.by);
    const { rows } = await client.query<{ id: string; gone: Removed }>(
      `UPDATE crew_removal SET state = 'given_up', held = NULL, finished_at = now()
        WHERE state = 'running' RETURNING id, gone`,
    );
    const ended = rows[0] ?? null;
    if (ended !== null)
      await audit(client, 'crew.removal_given_up', ended.id, asked, { gone: ended.gone });
    return ended;
  }

  /**
   * The crew's own words, some time after what they said was taken away, and with
   * whom each act was, of an act without words too; how many went. After one that
   * was given up as well: part of what they said is gone by then.
   */
  async forget(): Promise<number> {
    const { rowCount } = await this.jobs.query(
      `UPDATE crew_action a SET said = NULL, said_gone_at = now(), target = '{}', made = NULL
         FROM crew_removal r
        WHERE r.finished_at < now() - $1::interval
          AND a.name = ANY (r.names) AND a.finished_at < r.finished_at AND a.said_gone_at IS NULL
          AND (a.said IS NOT NULL OR a.target <> '{}' OR a.made IS NOT NULL)`,
      [WORDS_KEPT],
    );
    return rowCount ?? 0;
  }

  private async whose(names: readonly string[] | null): Promise<{ id: string; name: string }[]> {
    const { rows } = await this.pool.query<{ id: string; name: string }>(
      `SELECT user_id AS id, name FROM crew_member
        WHERE user_id IS NOT NULL AND ($1::text[] IS NULL OR name = ANY ($1)) ORDER BY name`,
      [names],
    );
    return rows;
  }

  private async running(): Promise<Running | null> {
    const { rows } = await this.pool.query<Running>(
      `SELECT id, scope, members, names, reason, asked_by AS by
         FROM crew_removal WHERE state = 'running'`,
    );
    return rows[0] ?? null;
  }

  private async hold(id: string, held: string): Promise<RemovalTurn> {
    await this.jobs.query(
      "UPDATE crew_removal SET held = $2 WHERE id = $1 AND state = 'running' AND held IS DISTINCT FROM $2",
      [id, held],
    );
    return { id, held };
  }

  /** The end of it, with what went, under the administrator who asked. */
  private async end({ id, reason, by }: Running): Promise<void> {
    const client = await this.jobs.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ gone: Removed }>(
        `UPDATE crew_removal SET state = 'done', held = NULL, finished_at = now()
          WHERE id = $1 AND state = 'running' RETURNING gone`,
        [id],
      );
      if (rows[0] !== undefined && by !== null)
        await audit(client, 'crew.removal_done', id, { by, reason }, { gone: rows[0].gone });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /** One step, whole or not at all; null when the removal was ended meanwhile. */
  private async step(
    { id, scope, members, reason, by }: Running,
    step: (work: RemovalWork) => Promise<void>,
  ): Promise<RemovalWork['waits'] | null> {
    for (let attempt = 1; ; attempt += 1) {
      const client = await this.jobs.connect();
      try {
        await client.query('BEGIN');
        await limits(client);
        const { rows } = await client.query<{ gone: Removed }>(
          "SELECT gone FROM crew_removal WHERE id = $1 AND state = 'running' FOR UPDATE",
          [id],
        );
        if (rows[0] === undefined) {
          await client.query('ROLLBACK');
          return null;
        }
        await worksFor(client, id);
        const work: RemovalWork = {
          client,
          scope,
          members,
          gone: {},
          groups: [],
          waits: { groups: 0, accounts: 0 },
        };
        await step(work);
        const gone: Removed = { ...rows[0].gone };
        for (const [what, n] of Object.entries(work.gone) as [keyof Removed, number][])
          gone[what] = (gone[what] ?? 0) + n;
        await client.query('UPDATE crew_removal SET gone = $2 WHERE id = $1', [
          id,
          JSON.stringify(gone),
        ]);
        // What became of each group is nowhere else once it is done.
        if (work.groups.length > 0 && by !== null)
          await audit(client, 'crew.removal_groups', id, { by, reason }, { groups: work.groups });
        await client.query('COMMIT');
        return work.waits;
      } catch (error) {
        await client.query('ROLLBACK');
        if (attempt >= TRIES || !metSomebody(error)) throw error;
      } finally {
        client.release();
      }
    }
  }
}

/** A person answered or wrote between the look and the deletion, or holds the row now. */
function metSomebody(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return (
    code === '23001' || code === '23503' || code === 'PL007' || code === '55P03' || code === '40P01'
  );
}

/** It waited for a lock or met another the wrong way round, or a step of it ran past its limit. */
function unfinished(error: unknown): RemovalBusyError['why'] | null {
  const code = (error as { code?: string } | null)?.code;
  if (code === '55P03' || code === '40P01') return 'busy';
  return code === '57014' ? 'too_much' : null;
}

/** A page waits for a removal for seconds at most, never the other way round. */
const limits = async (client: PoolClient): Promise<void> => {
  await client.query("SET LOCAL lock_timeout = '5s'");
};

/** Opens the door of T-2462 for this transaction. */
const worksFor = async (client: PoolClient, id: string): Promise<void> => {
  await client.query("SELECT set_config('fmip.crew_removal', $1, true)", [id]);
};

async function share(
  client: PoolClient,
  members: readonly string[],
  scope: RemovalScope,
): Promise<PeoplesShare> {
  const { rows } = await client.query<PeoplesShare>(
    `SELECT (SELECT count(*) FROM message_reaction r JOIN message m ON m.id = r.message_id
              WHERE m.author_id = ANY ($1) AND r.user_id <> ALL ($1))::int
          + (SELECT count(*) FROM panel_reaction r JOIN panel_post p ON p.id = r.post_id
              WHERE p.author_id = ANY ($1) AND r.user_id <> ALL ($1))::int AS reactions,
            (SELECT count(*) FROM group_poll_vote v JOIN group_poll p ON p.id = v.poll_id
              WHERE p.created_by = ANY ($1) AND v.user_id <> ALL ($1))::int AS votes,
            CASE WHEN $2 THEN (SELECT count(*) FROM member_follow
              WHERE followed_id = ANY ($1) AND follower_id <> ALL ($1))::int ELSE 0 END AS followers`,
    [members, scope === 'accounts'],
  );
  return rows[0]!;
}

/** Whoever asks is one of the site's administrators now; the caller has said so in words before. */
async function administrator(client: PoolClient, id: string): Promise<void> {
  const { rowCount } = await client.query(
    `SELECT 1 FROM user_account u JOIN user_role r ON r.user_id = u.id AND r.role = 'admin'
      WHERE u.id = $1 AND u.status = 'active'`,
    [id],
  );
  if (rowCount !== 1) throw new Error('only an administrator takes away what the crew did');
}

async function audit(
  client: PoolClient,
  action: string,
  id: string,
  { by, reason }: { by: string; reason: string },
  next: object,
): Promise<void> {
  await client.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
     VALUES ($1, $2, 'crew_removal', $3, $4, NULL, $5)`,
    [by, action, id, reason, JSON.stringify(next)],
  );
}
