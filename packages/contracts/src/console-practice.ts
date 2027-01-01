/**
 * The agents console's practice page of the forecast model (T-2501, D-662): a
 * person sets how much of each kind of data's learned effect is used, tries it
 * on past matches, and may freeze a setting that coming matches then judge.
 *
 * It is apart from the site's model: nothing here is served to a visitor, and
 * no figure of a single match's price is in it (D-303). Its runtime lists are
 * on the console's entry point only (`./console`), for the reason
 * `console-requests.ts` gives; the barrel exports the types.
 *
 * A gain is in points: 0.001 of log loss a match, and more is better.
 */

import type { CoverageState } from './coverage';

/** A dial is a percentage of what the machine learned for a kind of data. */
export const PRACTICE_DIAL_MAX = 150;
export const PRACTICE_DIAL_STEP = 5;
/** The machine's own setting: every dial here. */
export const PRACTICE_DIAL_FULL = 100;
/**
 * Team strength, the kind of data every setting is made on: the others are
 * learned as what they add to it, so its own dial starts at half.
 */
export const PRACTICE_STRENGTH = 'strength';
export const PRACTICE_STRENGTH_MIN = 50;

export const PRACTICE_NOTE_MAX = 200;
export const PRACTICE_NAME_MAX = 60;
export const PRACTICE_REASON_MAX = 300;
/** Settings that coming matches judge at the same time, for both founders. */
export const PRACTICE_PLACES = 5;
/** Coming matches a frozen setting is judged on, once; fixed when it is frozen. */
export const PRACTICE_MATCHES_NEEDED = 1000;
export const PRACTICE_RUNS_PAGE = 30;

/** No word under these: the figure is shown, and that it is too few. */
export const PRACTICE_MATCHES_MIN = 2500;
export const PRACTICE_WEEKS_MIN = 40;
/** A gain under a point (0.001 of log loss a match) is none, however sure. */
export const PRACTICE_GAIN_MIN = 1;

/** A difference nobody can tell from chance is not one. */
export const PRACTICE_ANSWERS = ['better', 'worse', 'no_difference', 'too_few'] as const;
export type PracticeAnswer = (typeof PRACTICE_ANSWERS)[number];

/** The key of a kind of data, with 0 to 150; at 0 it is not in the fit at all. */
export type PracticeDials = Record<string, number>;

/** One kind of data (a family), by its definition's version. */
export interface PracticeFamily {
  key: string;
  version: number;
  /** The share of the edition's matches that have a value, 0 to 1. */
  covered: number;
  /** `late_value`: its figures still change for weeks after a match. */
  warning: 'late_value' | null;
}

/** One fixed version of the table of past matches. */
export interface PracticeEdition {
  number: number;
  built_at: string;
  first_day: string;
  last_day: string;
  matches: number;
  families: PracticeFamily[];
  /** With its country: three leagues are a "Super League" and two a "Serie A". */
  competitions: { id: string; name: string; country: string | null }[];
  periods: string[];
  /** How many matches a league has in a half-year, each in the order of its list. */
  counts: number[][];
}

export interface PracticeComparison {
  against: 'strength' | 'machine';
  gain: number;
  low: number;
  high: number;
  answer: PracticeAnswer;
}

export const PRACTICE_LINES = [
  'usual_rates',
  'strength',
  'machine',
  'prices',
  'site_method',
  'published',
] as const;
export type PracticeLineName = (typeof PRACTICE_LINES)[number];

/** Something to compare with, on the matches of a run that have it. */
export interface PracticeLine {
  line: PracticeLineName;
  coverage: CoverageState;
  matches: number;
  /** Log loss a match, less is better. `own_loss` is on just those matches: the run's, and beside no
   *  run the machine's setting's. */
  loss: number | null;
  own_loss: number | null;
}

export interface PracticeRunRow {
  id: string;
  number: number;
  edition: number;
  dials: PracticeDials;
  /** Our ids; null is every league of the edition. */
  competitions: string[] | null;
  periods: string[] | null;
  note: string | null;
  run_by: string;
  run_at: string;
  matches: number;
  weeks: number;
  /** Against team strength alone, and the word it was given at its own number: final. */
  gain: number;
  answer: PracticeAnswer;
  frozen: boolean;
}

export interface PracticeRun extends PracticeRunRow {
  /** Standard errors a gain had to clear at this number. */
  bar: number;
  comparisons: PracticeComparison[];
  lines: PracticeLine[];
  /** How much each kind of data moved the forecasts, as a share, and the matches without it. */
  families: { key: string; influence: number; missing: number }[];
  /**
   * The factor on all it said beyond the league's usual rates that would have
   * scored best: 0.9 is a tenth too sure. Shown, never used.
   */
  confidence: number | null;
  /** Figures alone: no part of a run is given a word. */
  by_period: { period: string; gain: number; matches: number }[];
  by_competition: { competition: string; gain: number; matches: number }[];
}

/** The one judgement of a frozen setting, by matches played after it was frozen. */
export interface PracticeVerdict {
  made_at: string;
  /** The day that filled its count; every match counted by the end of it is in the verdict. */
  through_day: string;
  matches: number;
  /** Days with a counted match: its range is between them, not between matches. */
  days: number;
  /** Played by then without a forecast that counts. */
  missed: number;
  /** Had a forecast, and were put off, broken off or awarded. */
  left_out: number;
  /** Against strength alone first: its answer is the verdict. */
  comparisons: PracticeComparison[];
  lines: PracticeLine[];
}

/** A frozen run. Nothing here tells how it is doing before its verdict. */
export interface PracticeSetting {
  id: string;
  place: number;
  name: string;
  run: PracticeRunRow;
  frozen_by: string;
  frozen_at: string;
  reason: string;
  matches_needed: number;
  /** How often chance alone may pass for a difference in its verdict, both ways: 0.01 is one in a hundred. */
  level: number;
  /** Matches played to their end with a forecast of this setting made in time. */
  counted: number;
  /** Finished without a forecast in time; never made up. */
  missed: number;
  /** When its newest forecast was written. */
  last_updated_at: string | null;
  /** `delayed`: a match of the next six hours has no forecast of it yet. */
  coverage: CoverageState;
  /** The day of its verdict by the matches now known; null when they are too few. */
  expected_on: string | null;
  ended_at: string | null;
  /** Who stopped it; null for one that its verdict ended. */
  ended_by: string | null;
  ended_why: string | null;
  verdict: PracticeVerdict | null;
}

export interface PracticeResponse {
  generated_at: string;
  last_updated_at: string | null;
  coverage: CoverageState;
  edition: PracticeEdition | null;
  lines: PracticeLine[];
  /** Runs so far, by both founders; it never starts again. */
  count: number;
  /** Standard errors the next run must clear on all the edition's matches; null without one. */
  next_bar: number | null;
  /** The five places, in their order; an empty one is null. */
  places: (PracticeSetting | null)[];
  /** The settings that ran before, newest end first. */
  ended: PracticeSetting[];
  /** The level of the next one frozen: stopping one to try another is not free. */
  next_level: number;
  runs: PracticeRunRow[];
}

export interface PracticeRunsResponse {
  count: number;
  runs: PracticeRunRow[];
  /** The number to ask before for the next page, or null at the first run. */
  before: number | null;
}

export interface PracticeRunRequest {
  dials: PracticeDials;
  competitions?: string[] | null;
  periods?: string[] | null;
  note?: string | null;
}

/** A run on every league and half-year of the newest table, to be judged by coming matches. */
export interface PracticeFreezeRequest {
  run_id: string;
  name: string;
  reason: string;
}

export interface PracticeStopRequest {
  reason: string;
}
