import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_EXPLANATION_LENGTH } from '@fmip/contracts';
import type { MatchFacts } from './facts';
import { figuresOf, say } from './say';
import { FIGURES, SENTENCES } from './sentences';

/**
 * What the robots say (T-2360, D-610 point 4): written beforehand in both
 * languages, with no figure that is not one of the facts, no claim to have
 * watched or felt, and no word of betting.
 */
const LISTED = JSON.parse(
  readFileSync(
    resolve(__dirname, '../../../../../../packages/db/scripts/data/robots.json'),
    'utf8',
  ),
) as { name: string }[];

const ALL = Object.values(SENTENCES).flat();
const holes = (text: string): string[] => [...text.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]!);
/** The sentence without its figures: what a person wrote. */
const written = (text: string): string => text.replace(/\{[a-z_]+\}/g, '');

const BANNED_EN =
  /\b(?:bets?|betting|odds|stake|wager|banker|tips?|sure|certain|guarantee\w*|lock|value|watch(?:ed|ing)?|saw|seen|heard|felt|feel\w*|believe|injur\w*|referee|suspen\w*|Stadiomind|AI|language model)\b/i;
const BANNED_FA =
  /شرط|ضریب|مطمئن|تضمین|حتم|قطعا|قطعًا|دیدم|تماشا|شنیدم|حس (?:می|کرد)|احساس|باور دارم|مصدوم|داور|محروم|استادیومایند|هوش مصنوعی/;

describe('the sentences', () => {
  it('are fifteen to twenty a robot, each said once and under its own key', () => {
    expect(Object.keys(SENTENCES).sort()).toEqual(LISTED.map((robot) => robot.name).sort());
    for (const [robot, sentences] of Object.entries(SENTENCES)) {
      expect([robot, sentences.length >= 15 && sentences.length <= 20]).toEqual([robot, true]);
      for (const sentence of sentences) expect(sentence.key.startsWith(`${robot}.`)).toBe(true);
    }
    for (const field of ['key', 'en', 'fa'] as const)
      expect(new Set(ALL.map((sentence) => sentence[field])).size).toBe(ALL.length);
  });

  it('hold no figure of their own, and the same ones in both languages', () => {
    for (const { key, en, fa } of ALL) {
      expect([key, written(en).match(/\d/), written(fa).match(/[\d۰-۹٠-٩]/)]).toEqual([
        key,
        null,
        null,
      ]);
      expect([key, holes(fa).sort()]).toEqual([key, holes(en).sort()]);
      for (const hole of holes(en)) expect(FIGURES).toContain(hole);
    }
  });

  it('claim nothing a rule cannot know, and never speak of a bet', () => {
    for (const { key, en, fa } of ALL) {
      expect([key, en.match(BANNED_EN)?.[0], fa.match(BANNED_FA)?.[0]]).toEqual([
        key,
        undefined,
        undefined,
      ]);
      // Persian is Persian: no Latin letter, and its own ی and ک.
      expect([key, /[A-Za-zيك]/.test(written(fa))]).toEqual([key, false]);
    }
    // The words above do catch what they are for.
    expect(BANNED_EN.test('I saw this coming.')).toBe(true);
    expect(BANNED_EN.test('A banker.')).toBe(true);
    expect(BANNED_FA.test('مطمئن باشید.')).toBe(true);
    expect(BANNED_FA.test('بازی را دیدم.')).toBe(true);
    expect(BANNED_FA.test('قطعاً میزبان.')).toBe(true);
  });

  it('leave every robot something to say of each pick it can make', () => {
    for (const [robot, sentences] of Object.entries(SENTENCES)) {
      const kinds =
        robot === 'homeside'
          ? ['home']
          : robot === 'skeptic'
            ? ['home', 'away']
            : ['home', 'away', 'level'];
      for (const kind of kinds)
        expect([
          robot,
          kind,
          sentences.filter((one) => one.for === kind || one.for === 'any').length >= 5,
        ]).toEqual([robot, kind, true]);
    }
  });
});

const played = (letters: string) =>
  [...letters].map((one) => ({
    scored: one === 'w' ? 1 : 0,
    conceded: one === 'l' ? 1 : 0,
  }));
const MATCH: MatchFacts = {
  fixture_id: '00000000-0000-4000-8000-000000000001',
  neutral: false,
  home: { recent: played('wwwwdl'), rank: 1, strength: 1600.4, seen: 40 },
  away: { recent: played('llldwd'), rank: 12, strength: 1449.6, seen: 40 },
};

describe('a robot speaking', () => {
  it('works its figures out of the facts', () => {
    expect(figuresOf(MATCH)).toEqual({
      home_points: 13,
      away_points: 5,
      home_rank: 1,
      away_rank: 12,
      home_strength: 1600,
      away_strength: 1450,
      gap: 210,
    });
    expect(figuresOf({ ...MATCH, neutral: true }).gap).toBe(150);
  });

  it('says a sentence that fits its pick, with each language’s digits', () => {
    const used = new Set(SENTENCES['form']!.map((one) => one.key));
    used.delete('form.1');
    expect(say('form', { home: 2, away: 1 }, MATCH, used)).toEqual({
      sentence: 'form.1',
      en: 'The hosts took 13 points from their last six, the visitors 5.',
      fa: 'میزبان از شش بازی آخر ۱۳ امتیاز گرفته و مهمان ۵.',
    });
    // The same sentence does not fit a pick of the visitors.
    expect(say('form', { home: 1, away: 2 }, MATCH, used)).toBeNull();
  });

  it('is quiet rather than say again what it said this week', () => {
    const used = new Set<string>();
    for (let i = 0; i < SENTENCES['coin']!.length; i += 1) {
      const words = say('coin', { home: 1, away: 1 }, { ...MATCH, fixture_id: `match-${i}` }, used);
      expect(words).not.toBeNull();
      expect(used.has(words!.sentence)).toBe(false);
      used.add(words!.sentence);
    }
    expect(say('coin', { home: 1, away: 1 }, MATCH, used)).toBeNull();
  });

  it('is quiet where nobody is at home', () => {
    for (const robot of Object.keys(SENTENCES))
      expect(say(robot, { home: 2, away: 1 }, { ...MATCH, neutral: true }, new Set())).toBeNull();
  });

  it('says the same of the same match, and passes over a sentence whose figure is missing', () => {
    const pick = { home: 2, away: 1 };
    expect(say('ledger', pick, MATCH, new Set())).toEqual(say('ledger', pick, MATCH, new Set()));
    const noTable = { ...MATCH, home: { ...MATCH.home, rank: null } };
    const used = new Set(SENTENCES['skeptic']!.map((one) => one.key));
    used.delete('skeptic.3');
    expect(say('skeptic', pick, MATCH, used)?.sentence).toBe('skeptic.3');
    expect(say('skeptic', pick, noTable, used)).toBeNull();
  });

  it('never runs past what a prediction may hold', () => {
    for (const { key, en, fa } of ALL)
      expect([key, Math.max(en.length, fa.length) + 20 <= MAX_EXPLANATION_LENGTH]).toEqual([
        key,
        true,
      ]);
  });
});
