import { Injectable } from '@nestjs/common';
import type {
  AgainstRobotsResponse,
  ConsoleRobotOutcome,
  ConsoleRobotResponse,
  ConsoleRobotsResponse,
  ConsoleRobot,
  ConsoleRobotCall,
  ConsoleRobotRule,
  MatchRobotsResponse,
  RobotCall,
  RobotResponse,
  RobotRule,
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
    return this.viewsOf(await this.store.shownOnes());
  }

  /**
   * One that is shown, with a page of its picks as this reader may see them
   * (T-2367); null for a hidden robot as for a name no robot has. The picks are
   * the reader's own answer, and never kept.
   */
  async shownRobot(
    name: string,
    viewerId: string | null,
    page: number,
  ): Promise<Omit<RobotResponse, 'generated_at'> | null> {
    const ones = await this.store.shownOnes();
    const one = ones.find((robot) => robot.username === `agent-${name}`);
    if (one === undefined) return null;
    const robot = (await this.viewsOf(ones)).find((view) => view.username === one.username);
    if (robot === undefined) return null;
    const { picks, total, withheld } = await this.store.picks(one.id, viewerId, page);
    return {
      robot,
      rules: (await this.store.rules(one.id)).map(ruleOf),
      picks: picks.map((call) => ({ match: call.match, ...saidOf(call) })),
      total,
      withheld,
      page,
    };
  }

  /**
   * What the robots picked on one match (T-2368), each for itself and never
   * summed; those the reader follows come first. Null for a match that is none.
   */
  async onMatch(
    fixtureId: string,
    viewerId: string | null,
  ): Promise<Omit<MatchRobotsResponse, 'generated_at'> | null> {
    const names = new Map((await this.store.shownOnes()).map((one) => [one.id, one.username]));
    // No robot is shown: nothing more is asked, not even whether there is such a match.
    if (names.size === 0) return { state: 'none', count: 0, robots: [] };
    const found = await this.store.onMatch(fixtureId, viewerId, [...names.keys()]);
    if (found === null) return null;
    const { open, count, followed, calls } = found;
    if (count === 0) return { state: 'none', count, robots: [] };
    if (!open) return { state: 'held', count, robots: [] };
    return {
      state: 'shown',
      count,
      robots: calls
        .map((call) => ({
          username: names.get(call.robot_id)!,
          followed: followed.includes(call.robot_id),
          ...saidOf(call),
        }))
        .sort(
          (a, b) =>
            Number(b.followed) - Number(a.followed) || a.username.localeCompare(b.username, 'en'),
        ),
    };
  }

  /** The reader beside each robot that is shown, on the matches both picked (T-2369). */
  async against(personId: string): Promise<AgainstRobotsResponse['robots']> {
    const names = new Map((await this.store.shownOnes()).map((one) => [one.id, one.username]));
    if (names.size === 0) return [];
    const rows = await this.store.against(personId, [...names.keys()]);
    return rows
      .map((row) => ({
        username: names.get(row.robot_id)!,
        matches: row.matches,
        you: { outcome_right: row.you_outcome, score_right: row.you_score },
        robot: { outcome_right: row.robot_outcome, score_right: row.robot_score },
      }))
      .sort((a, b) => a.username.localeCompare(b.username, 'en'));
  }

  private async viewsOf(ones: { username: string }[]): Promise<RobotView[]> {
    if (ones.length === 0) return [];
    return this.shownCache.get(ones.map((robot) => robot.username).join(' '), async () =>
      (await this.store.robots(null, true)).map(viewOf),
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

const saidOf = (call: ConsoleRobotCall): RobotCall => ({
  pick: call.pick!,
  said: call.said,
  picked_at: call.answered_at,
  result: call.result,
});

const ruleOf = ({ version, en, fa, since }: ConsoleRobotRule): RobotRule => ({
  version,
  en,
  fa,
  since,
});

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
