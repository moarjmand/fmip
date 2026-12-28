import { describe, expect, it } from 'vitest';
import type { Comparable } from './compare';
import {
  type DatedPost,
  type ExperimentDays,
  baselineOf,
  experimentResult,
  ranUntil,
} from './experiment-result';
import { londonDay } from './learning-rules';

/** Ten days from Monday 1 May 2051, in London an hour ahead of UTC. */
const E: ExperimentDays = { from: '2051-05-01', until: '2051-05-10', ended_at: null };
const DAY_MS = 86_400_000;
const LATER = new Date('2051-06-20T12:00:00Z');

type Value = number | 'unsure' | null;
/** A post sent at a time, with its count; null: published, and never counted at seven days. */
const sent = (at: Date, value: Value, groups: Comparable['groups'] = {}): DatedPost => ({
  day: londonDay(at),
  counted: value === null ? null : { published_at: at, competition: null, groups, value },
});
/** One post a day from a day on, with these counts. */
const daily = (from: string, values: Value[], groups?: Comparable['groups']): DatedPost[] =>
  values.map((value, i) =>
    sent(new Date(Date.parse(`${from}T12:00:00Z`) + i * DAY_MS), value, groups),
  );
const LOW = [10, 12, 9, 11, 10, 13, 8, 12, 11, 10];
const HIGH = LOW.map((v) => v * 2);
const read = (before: Value[], during: Value[], e = E, now = LATER) =>
  experimentResult(e, [...daily('2051-04-21', before), ...daily('2051-05-01', during)], now);

describe("an experiment's days (T-2333, D-602)", () => {
  it('are read against as many days before it, four weeks at most', () => {
    expect(baselineOf(E)).toEqual({ from: '2051-04-21', until: '2051-04-30' });
    expect(baselineOf({ ...E, until: '2051-06-20' })).toEqual({
      from: '2051-04-03',
      until: '2051-04-30',
    });
  });

  it('end where a person ended it, when that was sooner', () => {
    const ended = (at: string): ExperimentDays => ({ ...E, ended_at: new Date(at) });
    // 23:30 UTC on the 4th is the 5th in London.
    expect(ranUntil(ended('2051-05-04T23:30:00Z'))).toBe('2051-05-05');
    expect(baselineOf(ended('2051-05-04T23:30:00Z')).from).toBe('2051-04-26');
    expect(ranUntil(ended('2051-06-01T12:00:00Z'))).toBe('2051-05-10');
    expect(ranUntil(ended('2051-04-30T12:00:00Z'))).toBeNull();
  });
});

describe('what an experiment showed (T-2333, D-602)', () => {
  it('waits until its last post can be compared', () => {
    const state = (at: string) => experimentResult(E, [], new Date(at)).state;
    expect(state('2051-04-30T12:00:00Z')).toBe('planned');
    expect(state('2051-05-01T00:00:00Z')).toBe('running');
    expect(state('2051-05-10T22:00:00Z')).toBe('running');
    expect(experimentResult(E, [], new Date('2051-05-11T12:00:00Z'))).toEqual({
      state: 'counting',
      from: '2051-05-20T00:00:00.000Z',
    });
    expect(state('2051-05-19T23:00:00Z')).toBe('counting');
    expect(state('2051-05-20T00:00:00Z')).toBe('too_few');
  });

  it('is up, down or no clear difference, with both sides beside it', () => {
    expect(read(LOW, HIGH)).toMatchObject({
      state: 'up',
      before: { posts: 10, median: 10.5 },
      during: { posts: 10, median: 21 },
      ratio: 2,
      published: { before: 10, during: 10 },
      tangled: [],
    });
    expect(read(HIGH, LOW)).toMatchObject({ state: 'down', ratio: 0.5 });
    expect(read(LOW, LOW)).toMatchObject({ state: 'no_clear_difference', wins: 0.5 });
  });

  it('is not made by one lucky post', () => {
    const lucky = [...LOW.slice(1), 5_000];
    expect(read(LOW, lucky)).toMatchObject({ state: 'no_clear_difference' });
  });

  it('says so when either side is too small, or may hold counts that were not given', () => {
    expect(read(LOW.slice(3), HIGH)).toMatchObject({ state: 'too_few', before: { posts: 7 } });
    expect(read(LOW, HIGH.slice(3))).toMatchObject({ state: 'too_few', during: { posts: 7 } });
    expect(read(['unsure', 'unsure', 'unsure', ...LOW.slice(3)], HIGH)).toMatchObject({
      state: 'unsure',
    });
  });

  it('tells posts whose counts are missing from posts that were never published', () => {
    // X gives no impressions: ten went out on each side, and none can be compared.
    const none = LOW.map(() => null);
    expect(read(none, none)).toMatchObject({
      state: 'not_counted',
      published: { before: 10, during: 10 },
      before: { posts: 0, median: null },
      during: { posts: 0, median: null },
      ratio: null,
      wins: null,
    });
    expect(read(LOW, [null, null, null, ...HIGH.slice(3)])).toMatchObject({
      state: 'not_counted',
      during: { posts: 7 },
    });
    expect(read(LOW, HIGH.slice(3))).toMatchObject({ published: { before: 10, during: 7 } });
  });

  it('names what else changed with it, the days themselves aside', () => {
    const cards = daily('2051-04-21', LOW, { medium: 'card', moment: 'after' });
    const clips = daily('2051-05-01', HIGH, { medium: 'clip', moment: 'before' });
    expect(experimentResult(E, [...cards, ...clips], LATER)).toMatchObject({
      state: 'up',
      tangled: ['medium', 'moment'],
    });
  });

  it('counts a post on the London day it was sent, and no other day', () => {
    const at = (iso: string, value: number): DatedPost => sent(new Date(iso), value);
    // 23:30 UTC on 30 April is already 1 May; 23:30 on 10 May is the 11th, after the end.
    const result = experimentResult(
      E,
      [at('2051-04-30T23:30:00Z', 5), at('2051-05-10T23:30:00Z', 6), at('2051-04-20T22:30:00Z', 7)],
      LATER,
    );
    expect(result).toMatchObject({
      published: { before: 0, during: 1 },
      during: { posts: 1, highest: 5 },
    });
  });

  it('that ended before it began was never run', () => {
    const ended = { ...E, ended_at: new Date('2051-04-29T12:00:00Z') };
    expect(read(LOW, HIGH, ended)).toEqual({ state: 'not_run' });
  });
});
