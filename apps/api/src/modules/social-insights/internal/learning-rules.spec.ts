import { describe, expect, it } from 'vitest';
import {
  checkConclusion,
  checkExperiment,
  checkFollowers,
  checkMark,
  checkReadingChange,
  isId,
} from './learning-rules';

/** 00:30 in London on 11 June, still the 10th in UTC. */
const NOW = new Date('2051-06-10T23:30:00Z');
const refused = (checked: { ok: boolean; fields?: Record<string, string> }): string[] =>
  checked.ok ? [] : Object.keys(checked.fields ?? {});

describe('a mark (T-2333, D-602)', () => {
  it('is good or weak, says what made it so, and a note is its own choice', () => {
    expect(checkMark({ verdict: 'good', about: 'angle' })).toEqual({
      ok: true,
      value: { verdict: 'good', about: 'angle', note: null },
    });
    expect(checkMark({ verdict: 'weak', about: 'caption', note: '  متنِ طولانی  ' })).toEqual({
      ok: true,
      value: { verdict: 'weak', about: 'caption', note: 'متنِ طولانی' },
    });
    expect(refused(checkMark({ verdict: 'great', about: 'luck', note: 7 }))).toEqual([
      'verdict',
      'about',
      'note',
    ]);
    for (const nothing of [null, undefined, 'good', []]) {
      expect(refused(checkMark(nothing))).toEqual(['verdict', 'about']);
    }
  });

  it('keeps a Persian half-space and a line break, and no mark that turns a line over', () => {
    const note = (text: string) => checkMark({ verdict: 'good', about: 'match', note: text });
    expect(note('می\u200cشود\r\nخط دوم')).toMatchObject({ value: { note: 'می\u200cشود\nخط دوم' } });
    // The last is half an emoji, which the audit's jsonb does not take.
    const unfit = ['abc\u0000def', 'abc\u202edef', 'abc\u2067def', 'abc\u001bdef', 'a\tbcd'];
    for (const bad of [...unfit, 'abc\ud83ddef']) {
      expect(refused(note(bad)), JSON.stringify(bad)).toEqual(['note']);
    }
    expect(note('خوب بود \u{1f44d}').ok).toBe(true);
    // Marks and fillers that show nothing are no words.
    for (const empty of ['\u200c\u200c\u200c', '\u3164\u3164\u3164', '... !']) {
      expect(refused(note(empty)), JSON.stringify(empty)).toEqual(['note']);
    }
    expect(refused(note('a'.repeat(501)))).toEqual(['note']);
    expect(note('a'.repeat(500)).ok).toBe(true);
  });
});

describe('an experiment (T-2333, D-602)', () => {
  const plan = {
    network: 'instagram',
    title: 'Clips before the match',
    change: 'Every preview goes out as a clip.',
    expected: 'Reach goes up by a third.',
    from: '2051-06-12',
    until: '2051-06-25',
  };

  it('is written before it starts: tomorrow in London is the first day it may have', () => {
    expect(checkExperiment(plan, NOW)).toEqual({ ok: true, value: plan });
    // Today in London, though UTC is a day behind: what went out today is not of the change.
    expect(refused(checkExperiment({ ...plan, from: '2051-06-11' }, NOW))).toEqual(['from']);
    expect(checkExperiment({ ...plan, from: '2051-07-11', until: '2051-07-20' }, NOW).ok).toBe(
      true,
    );
    expect(
      refused(checkExperiment({ ...plan, from: '2051-07-12', until: '2051-07-20' }, NOW)),
    ).toEqual(['from']);
  });

  it('runs a week at least and eight at most, both days counted', () => {
    const until = (day: string) => refused(checkExperiment({ ...plan, until: day }, NOW));
    expect(until('2051-06-17')).toEqual(['until']);
    expect(until('2051-06-18')).toEqual([]);
    expect(until('2051-08-06')).toEqual([]);
    expect(until('2051-08-07')).toEqual(['until']);
    expect(until('2051-06-31')).toEqual(['until']);
    expect(until('24 June')).toEqual(['until']);
  });

  it('names every field that is wrong', () => {
    expect(refused(checkExperiment({}, NOW))).toEqual([
      'network',
      'title',
      'change',
      'expected',
      'from',
      'until',
    ]);
    expect(refused(checkExperiment({ ...plan, title: 'two\nlines' }, NOW))).toEqual(['title']);
    expect(refused(checkExperiment({ ...plan, network: 'telegram' }, NOW))).toEqual(['network']);
  });

  it('ends with words', () => {
    expect(checkConclusion({ conclusion: ' It did. ' })).toEqual({ ok: true, value: 'It did.' });
    expect(refused(checkConclusion({ conclusion: ' ' }))).toEqual(['conclusion']);
    expect(refused(checkConclusion(undefined))).toEqual(['conclusion']);
  });
});

describe('what is typed by hand, and the switch (T-2333, D-602)', () => {
  it('a follower count is a whole number of a day of the last week', () => {
    const typed = { network: 'x', day: '2051-06-11', followers: 0 };
    expect(checkFollowers(typed, NOW)).toEqual({ ok: true, value: typed });
    expect(checkFollowers({ ...typed, day: '2051-06-04' }, NOW).ok).toBe(true);
    for (const day of ['2051-06-03', '2051-06-12', '', 11]) {
      expect(refused(checkFollowers({ ...typed, day }, NOW))).toEqual(['day']);
    }
    for (const followers of [-1, 1.5, '120', null, 2_000_000_001, Number.NaN]) {
      expect(refused(checkFollowers({ ...typed, followers }, NOW))).toEqual(['followers']);
    }
  });

  it('reading is turned with a reason, and by true or false alone', () => {
    expect(checkReadingChange({ on: true, reason: 'to learn' })).toEqual({
      ok: true,
      value: { on: true, reason: 'to learn' },
    });
    expect(refused(checkReadingChange({ on: 'false', reason: 'to learn' }))).toEqual(['on']);
    expect(refused(checkReadingChange({ on: false }))).toEqual(['reason']);
  });

  it('an id is one the database made', () => {
    expect(isId('00000000-0000-4000-8000-000000000302')).toBe(true);
    for (const id of ['', '1', "' OR 1=1", '00000000-0000-4000-8000-00000000030G']) {
      expect(isId(id)).toBe(false);
    }
  });
});
