import { Injectable } from '@nestjs/common';
import type {
  ConsoleRobotOutcome,
  ConsoleRobotResponse,
  ConsoleRobotsResponse,
  RobotView,
} from '@fmip/contracts';
import type { PoolClient } from 'pg';
import { ReadCache } from '../../observability/read-cache';
import { type RobotsChange, RobotsDeskStore, type Which } from './internal/robots-desk-store';
import { RobotsStore } from './internal/robots-store';

export type { RobotsChange, Which } from './internal/robots-desk-store';

/**
 * The robots for whoever runs them (T-2363, D-610 point 10): what each does
 * and has done, and the switches. Making a robot and changing its rule are the
 * command's (`robot.mjs`); showing one to visitors waits for T-2391.
 */
@Injectable()
export class RobotsDeskService {
  /**
   * A record is a count over every pick of a robot, and anybody may ask: it is
   * counted once a minute at most. The key is who is shown now, so that a robot
   * just hidden is gone from the next answer on.
   */
  private readonly shownCache = new ReadCache<RobotView[]>({
    name: 'robots.shown',
    maxEntries: 4,
    maxBytes: 256 * 1024,
    ttlMs: () => 60_000,
  });

  constructor(
    private readonly store: RobotsDeskStore,
    private readonly work: RobotsStore,
  ) {}

  async overview(
    now: Date,
  ): Promise<Pick<ConsoleRobotsResponse, 'robots' | 'looked_at' | 'overdue'>> {
    const robots = await this.store.robots(null);
    const looked = await this.store.lookedAt();
    const acting = await this.work.acting();
    return {
      robots: robots.map(({ id: _, ...robot }) => robot),
      looked_at: looked?.toISOString() ?? null,
      overdue: await this.work.overdue(
        acting.map(({ id }) => id),
        now,
      ),
    };
  }

  /**
   * Those a visitor may see (T-2366). Written field by field: what the team's
   * page has besides (who changed a robot and why) stays there.
   */
  async shown(): Promise<RobotView[]> {
    const names = await this.store.shownNames();
    if (names.length === 0) return [];
    return this.shownCache.get(names.join(' '), async () =>
      (await this.store.robots(null, true)).map(({ username, acting, rule, record }) => ({
        username,
        acting,
        rule: { version: rule.version, en: rule.en, fa: rule.fa, since: rule.since },
        record: {
          settled: record.settled,
          outcome_right: record.outcome_right,
          score_right: record.score_right,
          passed: record.passed,
        },
      })),
    );
  }

  /** One robot with a page of its answers; null for a name no robot has. */
  async robot(
    name: string,
    outcome: ConsoleRobotOutcome | null,
    page: number,
  ): Promise<Omit<ConsoleRobotResponse, 'generated_at' | 'acting'> | null> {
    const [found] = await this.store.robots(name);
    if (found === undefined) return null;
    const { id, ...robot } = found;
    const { picked, passed, missed } = robot.record;
    return {
      robot,
      rules: await this.store.rules(id),
      reasons: await this.store.reasons(id),
      calls: await this.store.calls(id, outcome, page),
      total: outcome === null ? picked + passed + missed : robot.record[outcome],
      page,
    };
  }

  /**
   * No new pick from its next look on, ten minutes at most; what it said
   * stands, and is settled as before.
   */
  stopWithin(
    client: PoolClient,
    which: Which,
    actorId: string,
    reason: string,
  ): Promise<RobotsChange> {
    return this.store.switchWithin(client, which, false, { actorId, reason, seen: null });
  }

  /** Refused as stale when one was started or stopped after `seen`: somebody's stop had a reason. */
  startWithin(
    client: PoolClient,
    which: Which,
    actorId: string,
    reason: string,
    seen: string,
  ): Promise<RobotsChange> {
    return this.store.switchWithin(client, which, true, { actorId, reason, seen });
  }

  hideWithin(
    client: PoolClient,
    which: Which,
    actorId: string,
    reason: string,
  ): Promise<RobotsChange> {
    return this.store.hideWithin(client, which, { actorId, reason });
  }
}
