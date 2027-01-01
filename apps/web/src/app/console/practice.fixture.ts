import type {
  PracticeAnswer,
  PracticeComparison,
  PracticeEdition,
  PracticeLine,
  PracticeResponse,
  PracticeRun,
  PracticeRunRow,
  PracticeSetting,
  PracticeVerdict,
} from '@fmip/contracts';
import { FAMILY_WORDS, readyDials } from './practice-words';

/** What the practice page of the forecast model is given in the specs (T-2504). */

const KEYS = Object.keys(FAMILY_WORDS);
const PERIODS = ['2024-H2', '2025-H1', '2025-H2', '2026-H1'];
const LEAGUES: [string, string | null][] = [
  ['Premier League', 'England'],
  ['Super League', 'Greece'],
  ['Super League', 'Switzerland'],
];

export const EDITION: PracticeEdition = {
  number: 1,
  built_at: '2027-01-01T10:20:00.000Z',
  first_day: '2024-07-01',
  last_day: '2026-06-30',
  matches: 3400,
  families: KEYS.map((key, i) => ({
    key,
    version: 1,
    covered: key === 'strength' ? 1 : 0.9 - i * 0.02,
    warning: null,
  })),
  competitions: LEAGUES.map(([name, country], i) => ({
    id: `00000000-0000-4000-8000-00000000000${String(i)}`,
    name,
    country,
  })),
  periods: PERIODS,
  counts: [
    [500, 400, 500, 400],
    [300, 200, 300, 200],
    [200, 100, 200, 100],
  ],
};

const line = (
  name: PracticeLine['line'],
  loss: number | null,
  own: number | null,
): PracticeLine => ({
  line: name,
  coverage: loss === null ? 'not_supplied' : name === 'prices' ? 'limited' : 'available',
  matches: loss === null ? 0 : name === 'prices' ? 2900 : 3400,
  loss,
  own_loss: own,
});
/** Beside no run the figure of its own is the machine's. */
const linesOf = (own: boolean): PracticeLine[] => [
  line('usual_rates', 1.0701, own ? 0.9965 : 0.9948),
  line('strength', 1.002, own ? 0.9965 : 0.9948),
  line('machine', 0.9948, own ? 0.9965 : 0.9948),
  line('prices', 0.968, own ? 0.9951 : 0.9933),
  line('site_method', null, null),
  line('published', null, null),
];

const comparison = (
  against: PracticeComparison['against'],
  gain: number,
  error: number,
  answer: PracticeAnswer,
): PracticeComparison => ({ against, gain, low: gain - error, high: gain + error, answer });

export const row = (number: number, over: Partial<PracticeRunRow> = {}): PracticeRunRow => ({
  id: `10000000-0000-4000-8000-0000000000${String(number).padStart(2, '0')}`,
  number,
  edition: 1,
  dials: { ...readyDials('machine', KEYS), shots: 150, form: 0 },
  competitions: null,
  periods: null,
  note: null,
  run_by: 'mostafa',
  run_at: '2027-01-02T09:00:00.000Z',
  matches: 3400,
  weeks: 96,
  gain: 5.5,
  answer: 'better',
  frozen: false,
  ...over,
});

export function runOf(answer: PracticeAnswer, over: Partial<PracticeRun> = {}): PracticeRun {
  const gain = { better: 5.5, worse: -6.2, no_difference: 0.6, too_few: 9.4 }[answer];
  return {
    ...row(7, { gain, answer }),
    bar: 3.2,
    comparisons: [
      comparison('strength', gain, 2.4, answer),
      comparison('machine', -1.7, 2.1, answer === 'too_few' ? 'too_few' : 'no_difference'),
    ],
    lines: linesOf(true),
    families: KEYS.map((key, i) => ({
      key,
      influence: key === 'form' ? 0 : key === 'strength' ? 0.7 : 0.3 / (i + 3),
      missing: i * 40,
    })),
    confidence: 0.91,
    by_period: PERIODS.map((period, i) => ({ period, gain: 4 - i * 2, matches: 850 })),
    by_competition: EDITION.competitions.map((one, i) => ({
      competition: one.id,
      gain: 6 - i * 4,
      matches: 1100,
    })),
    ...over,
  };
}

/** A frozen setting; the places and the ended ones are of these (T-2509). */
export const setting = (place: number, over: Partial<PracticeSetting> = {}): PracticeSetting => ({
  id: `20000000-0000-4000-8000-0000000000${String(place).padStart(2, '0')}`,
  place,
  name: 'شوت بیشتر، بدون فرم',
  run: row(place, { frozen: true }),
  frozen_by: 'mostafa',
  frozen_at: '2027-02-01T12:00:00.000Z',
  reason: 'تنها داده‌ای که روشن کمک کرد',
  matches_needed: 1000,
  level: 0.01,
  counted: 120,
  missed: 3,
  last_updated_at: '2027-02-08T09:05:00.000Z',
  coverage: 'available',
  expected_on: '2027-03-18',
  ended_at: null,
  ended_by: null,
  ended_why: null,
  verdict: null,
  ...over,
});

/** What matches to come said of one, and the setting it ended (T-2510). */
export function judged(
  place: number,
  answer: Exclude<PracticeAnswer, 'too_few'>,
  over: Partial<PracticeVerdict> = {},
): PracticeSetting {
  const gain = { better: 12.4, worse: -14.1, no_difference: 4.2 }[answer];
  const at = '2027-03-21T09:05:00.000Z';
  const verdict: PracticeVerdict = {
    made_at: at,
    through_day: '2027-03-18',
    matches: 1012,
    days: 46,
    missed: 9,
    left_out: 4,
    comparisons: [
      comparison('strength', gain, 9.8, answer),
      comparison('machine', -2.3, 5.1, 'no_difference'),
    ],
    lines: [
      ...linesOf(true).filter((one) => ['usual_rates', 'strength', 'machine'].includes(one.line)),
      {
        ...line('published', 0.9951, 0.9948),
        ...({ coverage: 'limited', matches: 640 } as const),
      },
    ],
    ...over,
  };
  return setting(place, {
    counted: verdict.matches,
    missed: verdict.missed,
    expected_on: null,
    ended_at: at,
    ended_why: 'verdict',
    verdict,
  });
}

export const practiceAnswer = (over: Partial<PracticeResponse> = {}): PracticeResponse => ({
  generated_at: '2027-01-02T09:00:00.000Z',
  last_updated_at: EDITION.built_at,
  coverage: 'available',
  edition: EDITION,
  lines: linesOf(false),
  count: 6,
  next_bar: 3.2,
  places: [null, null, null, null, null],
  ended: [],
  next_level: 0.01,
  runs: [],
  ...over,
});

export const NO_EDITION: PracticeResponse = practiceAnswer({
  last_updated_at: null,
  coverage: 'not_supplied',
  edition: null,
  lines: [],
  count: 0,
  next_bar: null,
});
