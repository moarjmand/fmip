import { Inject, Injectable } from '@nestjs/common';
import type { ConsoleMe } from '@fmip/contracts';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../database/database.module';
import { ConsoleAudit } from '../agents-console/console-audit.service';
import { ConsolePeople } from '../agents-console/console-people.service';
import { overCeiling } from './internal/ceiling';

export { overCeiling } from './internal/ceiling';

/** Why a console person may not act on the site at all. */
export type NoSiteRight =
  /** No site account stands behind the console account (`link-member`, on the server). */
  | 'not_linked'
  /** One does, and it is not an active administrator now. */
  | 'link_closed';

/** The site administrator a console person acts as, or why there is none. */
export type SiteRight = { kind: 'ready'; actorId: string } | { kind: NoSiteRight };

/** One change of the site from the console, before it is made. */
export interface ConsoleAct<R extends string> {
  /** Its name in the console's audit, `<area>.<verb>`. */
  action: string;
  /** The hour's ceiling and the audit names it counts; null for a stop, which is never refused by one. */
  ceiling: { name: string; covers: readonly string[] } | null;
  targetType: string;
  targetId: string;
  /** Never blank. */
  reason: string;
  /** Acts with one key wait for each other: what one counts, the next has seen. */
  lock?: string;
  /**
   * What else must hold for this person and this target, asked before the
   * change and after it; a word refuses. It is given the right as read, so it
   * may refuse for a graver cause than a missing one.
   */
  guard?: (client: PoolClient, right: SiteRight) => Promise<R | null>;
}

/** What a step did: its answer, and what the console's audit keeps of it. */
export type ActStep<T> =
  | { kind: 'done'; value: T; previous: unknown; next: unknown }
  /** Things do not stand as the page said; nothing was changed. */
  | { kind: 'conflict'; message: string };

export type ActOutcome<T, R extends string = never> =
  | { kind: 'done'; value: T }
  | { kind: 'refused'; why: R | NoSiteRight }
  | { kind: 'conflict'; message: string }
  | { kind: 'limited'; retryAfterSeconds: number };

/**
 * A change of the site made by a console person (D-575, D-591): one
 * transaction in which the right to act is read, the ceiling counted, the
 * change made by the module that owns it, the right read once more, and the
 * console's audit row written under the console account.
 *
 * The step writes the **site's** audit row, under `actorId`: the owner of a
 * setting does that with the change itself. It takes no second connection and
 * makes no request; mail, and what a process keeps in memory, wait for the
 * answer, which comes after the commit.
 */
@Injectable()
export class ConsoleActing {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly people: ConsolePeople,
    private readonly audit: ConsoleAudit,
  ) {}

  /** Whom this person acts as on the site. With a `client`, held for its transaction. */
  async right(by: ConsoleMe, client?: PoolClient): Promise<SiteRight> {
    const actorId = await this.people.siteAccount(by.id, client);
    if (actorId === null) return { kind: 'not_linked' };
    const { rowCount } = await (client ?? this.pool).query(
      `SELECT 1 FROM user_account u JOIN user_role r ON r.user_id = u.id AND r.role = 'admin'
        WHERE u.id = $1 AND u.status = 'active'`,
      [actorId],
    );
    return rowCount === 0 ? { kind: 'link_closed' } : { kind: 'ready', actorId };
  }

  async act<T, R extends string = never>(
    by: ConsoleMe,
    what: ConsoleAct<R>,
    step: (client: PoolClient, actorId: string) => Promise<ActStep<T>>,
  ): Promise<ActOutcome<T, R>> {
    return this.transaction<ActOutcome<T, R>>(async (client) => {
      if (what.lock !== undefined)
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1::text))`, [what.lock]);
      const right = await this.mayAct(by, what, client);
      if (right.kind === 'refused') return right;
      if (what.ceiling !== null) {
        const limited = await overCeiling(client, by, what.ceiling.name, what.ceiling.covers);
        if (limited !== null) return { kind: 'limited', retryAfterSeconds: limited };
      }
      const done = await step(client, right.actorId);
      if (done.kind === 'conflict') return done;
      // The step may have waited for a lock: a right lost meanwhile undoes it.
      const still = await this.mayAct(by, what, client);
      if (still.kind === 'refused') return still;
      await this.audit.write(client, {
        actorId: by.id,
        actorName: by.username,
        action: what.action,
        targetType: what.targetType,
        targetId: what.targetId,
        reason: what.reason,
        previous: done.previous,
        next: done.next,
      });
      return { kind: 'done', value: done.value };
    });
  }

  private async mayAct<R extends string>(
    by: ConsoleMe,
    what: ConsoleAct<R>,
    client: PoolClient,
  ): Promise<{ kind: 'ready'; actorId: string } | { kind: 'refused'; why: R | NoSiteRight }> {
    const right = await this.right(by, client);
    const why = (await what.guard?.(client, right)) ?? null;
    if (why !== null) return { kind: 'refused', why };
    return right.kind === 'ready' ? right : { kind: 'refused', why: right.kind };
  }

  /** Kept for a change made and for a ceiling's refusal, which is counted; undone for the rest. */
  private async transaction<T extends { kind: string }>(
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query(
        result.kind === 'done' || result.kind === 'limited' ? 'COMMIT' : 'ROLLBACK',
      );
      return result;
    } catch (error: unknown) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
