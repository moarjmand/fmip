import { Injectable } from '@nestjs/common';
import type {
  ConsoleRobotOutcome,
  ConsoleRobotResponse,
  ConsoleRobotsResponse,
  ConsoleRobot,
  ConsoleRobotRule,
  RobotResponse,
  RobotRule,
  RobotView,
} from '@fmip/contracts';
import type { PoolClient } from 'pg';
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
    return (await this.store.robots(null)).filter((robot) => robot.shown).map(viewOf);
  }

  /**
   * One that is shown, with a page of its picks as this reader may see them
   * (T-2367); null for a hidden robot as for a name no robot has.
   */
  async shownRobot(
    name: string,
    viewerId: string | null,
    page: number,
  ): Promise<Omit<RobotResponse, 'generated_at'> | null> {
    const [found] = await this.store.robots(name);
    if (found === undefined || !found.shown) return null;
    const { picks, total, withheld } = await this.store.picks(found.id, viewerId, page);
    return {
      robot: viewOf(found),
      rules: (await this.store.rules(found.id)).map(ruleOf),
      picks: picks.map((call) => ({
        match: call.match,
        pick: call.pick!,
        said: call.said,
        picked_at: call.answered_at,
        result: call.result,
      })),
      total,
      withheld,
      page,
    };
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

const ruleOf = ({ en, fa, since }: ConsoleRobotRule): RobotRule => ({ en, fa, since });

const viewOf = ({ username, acting, rule, record }: ConsoleRobot): RobotView => ({
  username,
  acting,
  rule: ruleOf(rule),
  record: {
    settled: record.settled,
    outcome_right: record.outcome_right,
    score_right: record.score_right,
    passed: record.passed,
  },
});
