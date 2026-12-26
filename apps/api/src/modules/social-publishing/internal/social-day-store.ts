import { Inject, Injectable } from '@nestjs/common';
import type {
  SocialDailyLimit,
  SocialDailyLimitChange,
  SocialNetwork,
  SocialNotReadyReason,
} from '@fmip/contracts';
import { SOCIAL_NETWORKS } from '@fmip/contracts/console';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { ConsoleAudit } from '../../agents-console/console-audit.service';
import { type MatchOrder, type NetworkState, nextNetworkState } from './social-rules';

/** How long a day's order is kept; written and pruned here only. */
export const DAY_ORDER_KEPT_DAYS = 90;

export type DailyLimitOutcome =
  { ok: true } | { ok: false; refusal: 'reason_required' | 'no_change' };

/** One match of one London day with what it is ordered by. */
export interface DayMatch extends MatchOrder {
  fixture_id: string;
  /** `YYYY-MM-DD`, Europe/London: the day it kicks off. */
  day: string;
  kick_off: string;
}

interface LimitRow {
  network: SocialNetwork;
  daily_limit: number;
  changed_at: Date | null;
  changed_by_name: string | null;
  reason: string | null;
}

/**
 * A network's day (T-2276, D-567): how many posts it may take, what its
 * matches are ordered by, and whether the network can be posted to. A change
 * of a limit is one transaction with an audit row a network
 * (`social.daily_limit`) holding the previous value.
 */
@Injectable()
export class PostgresSocialDayStore {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly audit: ConsoleAudit,
  ) {}

  // -------------------------------------------------------------------------
  // The limits.
  // -------------------------------------------------------------------------

  /** Every network's limit, in the networks' own order. */
  async limits(): Promise<SocialDailyLimit[]> {
    const { rows } = await this.pool.query<LimitRow>(
      `SELECT network, daily_limit, changed_at, changed_by_name, reason FROM social_daily_limit`,
    );
    return SOCIAL_NETWORKS.map((network) => {
      const row = rows.find((r) => r.network === network);
      if (row === undefined) throw new Error(`no daily limit is stored for ${network}`);
      return {
        network,
        limit: row.daily_limit,
        changed_at: row.changed_at?.toISOString() ?? null,
        changed_by: row.changed_by_name,
        reason: row.reason,
      };
    });
  }

  async setLimits(
    actor: { id: string; name: string },
    change: SocialDailyLimitChange,
  ): Promise<DailyLimitOutcome> {
    const reason = change.reason.trim();
    if (reason === '') return { ok: false, refusal: 'reason_required' };
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const { rows } = await c.query<LimitRow>(
        `SELECT network, daily_limit, changed_at, changed_by_name, reason
           FROM social_daily_limit ORDER BY network FOR UPDATE`,
      );
      const changed = rows.filter(
        (r) => (change.limits[r.network] ?? r.daily_limit) !== r.daily_limit,
      );
      for (const before of changed) {
        const limit = change.limits[before.network]!;
        await c.query(
          `UPDATE social_daily_limit
              SET daily_limit = $2, changed_at = now(), changed_by = $3, changed_by_name = $4,
                  reason = $5
            WHERE network = $1`,
          [before.network, limit, actor.id, actor.name, reason],
        );
        await this.audit.write(c, {
          actorId: actor.id,
          actorName: actor.name,
          action: 'social.daily_limit',
          targetType: 'social_daily_limit',
          targetId: before.network,
          reason,
          previous: {
            network: before.network,
            daily_limit: before.daily_limit,
            changed_at: before.changed_at?.toISOString() ?? null,
            changed_by: before.changed_by_name,
            reason: before.reason,
          },
          next: { network: before.network, daily_limit: limit },
        });
      }
      await c.query('COMMIT');
      return changed.length > 0 ? { ok: true } : { ok: false, refusal: 'no_change' };
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }

  // -------------------------------------------------------------------------
  // The day's order.
  // -------------------------------------------------------------------------

  /** Every match frozen for some London days. */
  async frozen(days: readonly string[]): Promise<DayMatch[]> {
    if (days.length === 0) return [];
    const { rows } = await this.pool.query<Omit<DayMatch, 'kick_off'> & { kick_off: Date }>(
      `SELECT fixture_id, day::text AS day, competition_rank, knockout, stories, kick_off, late
         FROM social_day_match WHERE day = ANY($1::date[])`,
      [[...days]],
    );
    return rows.map((r) => ({ ...r, kick_off: r.kick_off.toISOString() }));
  }

  /** Freezes matches in their day; one already frozen stays as it is. Prunes the days long past. */
  async freeze(matches: readonly DayMatch[], now: Date): Promise<void> {
    if (matches.length === 0) return;
    await this.pool.query(
      `INSERT INTO social_day_match
              (fixture_id, day, competition_rank, knockout, stories, kick_off, late)
       SELECT * FROM unnest($1::uuid[], $2::date[], $3::int[], $4::boolean[], $5::int[],
                            $6::timestamptz[], $7::boolean[])
       ON CONFLICT DO NOTHING`,
      [
        matches.map((m) => m.fixture_id),
        matches.map((m) => m.day),
        matches.map((m) => m.competition_rank),
        matches.map((m) => m.knockout),
        matches.map((m) => m.stories),
        matches.map((m) => m.kick_off),
        matches.map((m) => m.late),
      ],
    );
    await this.pool.query(
      `DELETE FROM social_day_match WHERE day < ($1::timestamptz)::date - $2::int`,
      [now.toISOString(), DAY_ORDER_KEPT_DAYS],
    );
  }

  // -------------------------------------------------------------------------
  // Whether a network can be posted to.
  // -------------------------------------------------------------------------

  async networkStates(): Promise<Map<SocialNetwork, NetworkState>> {
    const { rows } = await this.pool.query<NetworkState & { network: SocialNetwork }>(
      `SELECT network, reason, since, checked_at FROM social_network_state`,
    );
    return new Map(rows.map(({ network, ...state }) => [network, state]));
  }

  /** Records what the publisher answered for a network; the change when there is one, else null. */
  async noteNetwork(
    network: SocialNetwork,
    reason: SocialNotReadyReason | null,
    now: Date,
  ): Promise<{ before: NetworkState | null; state: NetworkState } | null> {
    const before = (await this.networkStates()).get(network) ?? null;
    const { state, changed } = nextNetworkState(before, reason, now);
    if (state !== before) {
      await this.pool.query(
        `INSERT INTO social_network_state (network, reason, since, checked_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (network) DO UPDATE
           SET reason = EXCLUDED.reason, since = EXCLUDED.since, checked_at = EXCLUDED.checked_at`,
        [network, state.reason, state.since.toISOString(), state.checked_at.toISOString()],
      );
    }
    return changed ? { before, state } : null;
  }
}
