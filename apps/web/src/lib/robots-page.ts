import type { RobotCall, RobotView } from '@fmip/contracts';
import type { MessageKey } from '@/i18n/messages';

/** Fewer finished picks than this say more about luck than about a rule: no share, no place. */
export const ROBOT_FLOOR = 30;
/** The robot that tosses a coin: what the others are measured against. */
export const YARDSTICK = 'agent-coin';

export interface RankedRobot extends RobotView {
  /** Results it named right, of a hundred finished picks. */
  share: number;
}

/**
 * The robots in the page's order (T-2366): by the share of results they named
 * right, those with the same share by how many picks it rests on, then by
 * name. Under the floor there is no share, and the nearest to it comes first.
 */
export function rankRobots(robots: readonly RobotView[]): {
  ranked: RankedRobot[];
  waiting: RobotView[];
  /** The coin's share, when it has one: the mark on every bar. */
  coin: number | null;
} {
  const byName = (a: RobotView, b: RobotView) => a.username.localeCompare(b.username, 'en');
  const ranked = robots
    .filter(({ record }) => record.settled >= ROBOT_FLOOR)
    .map((robot) => ({
      ...robot,
      share: (100 * robot.record.outcome_right) / robot.record.settled,
    }))
    .sort((a, b) => b.share - a.share || b.record.settled - a.record.settled || byName(a, b));
  return {
    ranked,
    waiting: robots
      .filter(({ record }) => record.settled < ROBOT_FLOOR)
      .sort((a, b) => b.record.settled - a.record.settled || byName(a, b)),
    coin: ranked.find(({ username }) => username === YARDSTICK)?.share ?? null,
  };
}

/** How a robot's pick stands: the words a member's own has, but a robot never changes one. */
export function robotStanding(result: RobotCall['result'], open: boolean): MessageKey {
  if (result === null) return open ? 'robotProfile.ahead' : 'history.settlement.awaiting';
  if (result.kind === 'void') return 'history.settlement.void';
  if (result.score_right) return 'history.settlement.exact';
  return result.outcome_right ? 'history.settlement.correct' : 'history.settlement.wrong';
}
