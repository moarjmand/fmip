import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ConsoleRobot,
  ConsoleRobotCall,
  ConsoleRobotRecord,
  ConsoleRobotResponse,
  ConsoleRobotsResponse,
} from '@fmip/contracts';
import { SITE_NOW, after, before, mark } from './site.fixture';

/**
 * The robots as the command on the server makes them, their rules word for
 * word, with made-up records and matches (T-2363): for the specs only.
 */

export const ROBOT_DATA = JSON.parse(
  readFileSync(
    join(import.meta.dirname, '../../../../../packages/db/scripts/data/robots.json'),
    'utf8',
  ),
) as {
  name: string;
  display_name: string;
  display_name_fa: string;
  version: number;
  rule_en: string;
  rule_fa: string;
}[];

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const NOTHING: ConsoleRobotRecord = {
  picked: 0,
  passed: 0,
  missed: 0,
  settled: 0,
  void: 0,
  outcome_right: 0,
  score_right: 0,
};
/** Enough behind the first two and the coin, too few behind the third, nothing behind the rest. */
const RECORDS: Record<string, ConsoleRobotRecord> = {
  form: {
    ...NOTHING,
    picked: 64,
    passed: 12,
    settled: 50,
    void: 2,
    outcome_right: 24,
    score_right: 5,
  },
  coin: { ...NOTHING, picked: 76, settled: 60, void: 2, outcome_right: 21, score_right: 3 },
  homeside: { ...NOTHING, picked: 70, passed: 6, settled: 55, outcome_right: 25, score_right: 6 },
  chances: {
    ...NOTHING,
    picked: 11,
    passed: 64,
    missed: 1,
    settled: 9,
    outcome_right: 6,
    score_right: 1,
  },
};

export const ROBOTS: ConsoleRobot[] = ROBOT_DATA.map((robot) => ({
  name: robot.name,
  username: `agent-${robot.name}`,
  display_name: robot.display_name,
  acting: true,
  shown: false,
  rule: {
    version: robot.version,
    en: robot.rule_en,
    fa: robot.rule_fa,
    since: before(60 * 24 * 20),
  },
  record: RECORDS[robot.name] ?? NOTHING,
  last_answer_at: RECORDS[robot.name] === undefined ? null : before(35),
  switched_at: before(60 * 24 * 15),
  last_change: { ...mark(60 * 24 * 15, 'آغاز دوره‌ی آزمایشی'), change: 'started' },
}));

export const robotsAnswer = (over: Partial<ConsoleRobotsResponse> = {}): ConsoleRobotsResponse => ({
  generated_at: SITE_NOW,
  acting: 'ready',
  robots: ROBOTS,
  looked_at: before(12),
  overdue: { matches: 0, robots: [] },
  ...over,
});

const match = (n: number, minutes: number): ConsoleRobotCall['match'] => ({
  id: id(800 + n),
  kickoff_at: after(minutes),
  status: minutes > 0 ? 'scheduled' : 'finished',
  competition: { id: id(710), name: 'لیگ برتر خلیج فارس' },
  home: { id: id(701), name: 'پرسپولیس' },
  away: { id: id(702), name: 'استقلال' },
});
const SAID = {
  en: 'Six matches, thirteen points against seven. That is enough for me.',
  fa: 'شش بازی، سیزده امتیاز در برابر هفت. برای من بس است.',
};
const call = (n: number, minutes: number, over: Partial<ConsoleRobotCall>): ConsoleRobotCall => ({
  match: match(n, minutes),
  outcome: 'picked',
  reason: null,
  pick: { home: 2, away: 1, confidence: 4 },
  said: SAID,
  rule_version: 1,
  answered_at: before(35),
  result: null,
  ...over,
});
const came = (home: number, away: number, outcome: boolean, score = false) =>
  ({ kind: 'settled', home, away, outcome_right: outcome, score_right: score }) as const;

/** One of every way a match can stand: waiting, exact, right, wrong, void, passed and missed. */
export const ROBOT_CALLS: ConsoleRobotCall[] = [
  call(1, 60 * 20, {}),
  call(2, -60 * 24, { result: came(2, 1, true, true) }),
  call(3, -60 * 48, { result: came(3, 0, true), said: null }),
  call(4, -60 * 72, { result: came(0, 2, false) }),
  call(5, -60 * 96, { result: { kind: 'void' } }),
  call(6, -60 * 120, { outcome: 'passed', reason: 'too_few_matches', pick: null, said: null }),
  call(7, -60 * 144, { outcome: 'missed', reason: 'late', pick: null, said: null }),
];

export const robotAnswer = (over: Partial<ConsoleRobotResponse> = {}): ConsoleRobotResponse => {
  const robot = ROBOTS.find((one) => one.name === 'form')!;
  return {
    generated_at: SITE_NOW,
    acting: 'ready',
    robot,
    rules: [robot.rule],
    reasons: [
      { outcome: 'passed', reason: 'too_few_matches', count: 12 },
      { outcome: 'missed', reason: 'late', count: 1 },
    ],
    calls: ROBOT_CALLS,
    total: ROBOT_CALLS.length,
    page: 1,
    ...over,
  };
};
