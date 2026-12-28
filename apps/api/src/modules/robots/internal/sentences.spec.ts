import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_EXPLANATION_LENGTH } from '@fmip/contracts';
import type { MatchFacts } from './facts';
import { figuresOf, say } from './say';
import { MEETINGS, RECENT_MATCHES } from './facts';
import {
  CHANCES_GAP,
  CHANCES_MATCHES,
  FEWEST_MEETINGS,
  FORM_GAP,
  FORM_MATCHES,
  REST_CAP,
  REST_GAP,
  STRENGTH_GAP,
  UPSET_GAP,
  WALL_GOALS,
} from './rules';
import { FIGURES, SENTENCES } from './sentences';
import { AT_HOME, STEP, STORED_HISTORY_DAYS } from './strength';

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

  it('spell a number of the rule only while the rule has it', () => {
    /** What a robot's sentences may spell out, in English and Persian, and the number it stands for. */
    const SPELLED: Record<string, [en: RegExp, fa: RegExp, is: number, now: number][]> = {
      form: [
        [/\bsix\b/i, /شش/, 6, FORM_MATCHES],
        [/\beighteen\b/i, /هجده/, 18, 3 * FORM_MATCHES],
        [/\bhalf\b/i, /نیم/, 0.5, FORM_GAP / FORM_MATCHES],
      ],
      ledger: [
        [/\bfour years\b/i, /چهار سال/, 4, STORED_HISTORY_DAYS / 365.25],
        [/\bsixty\b/i, /شصت/, 60, AT_HOME],
        [/\bforty\b/i, /چهل/, 40, STRENGTH_GAP],
        [/\btwenty\b/i, /بیست/, 20, STEP],
      ],
      skeptic: [[/\bsix\b/i, /شش/, 6, FORM_MATCHES]],
      wall: [
        [/\bten\b/i, /ده/, 10, RECENT_MATCHES],
        [/\beight\b/i, /هشت/, 8, WALL_GOALS],
      ],
      underdog: [[/\bhundred and fifty\b/i, /صد و پنجاه/, 150, UPSET_GAP]],
      deadlock: [[/\bten\b/i, /ده/, 10, RECENT_MATCHES]],
      goals: [
        [/\bten\b/i, /ده/, 10, RECENT_MATCHES],
        // The fewest goals its three scores hold, 2-2: its examples keep them.
        [/\bfour\b/i, /چهار/, 4, 4],
      ],
      'fresh-legs': [
        [/\btwo more days\b/i, /دو روز/, 2, REST_GAP],
        [/\ba week\b/i, /یک هفته/, 7, REST_CAP],
      ],
      memory: [
        [/\bfive\b/i, /پنج/, 5, MEETINGS],
        [/\bthree\b/i, /سه/, 3, FEWEST_MEETINGS],
      ],
      chances: [
        [/\bsix\b/i, /شش/, 6, CHANCES_MATCHES],
        [/\bhalf\b/i, /نیم/, 0.5, CHANCES_GAP],
      ],
    };
    /** A word by itself: `ده` stands in `خورده` too. */
    const whole = (word: RegExp): RegExp =>
      new RegExp(`(?<![\\u0620-\\u06ff])(?:${word.source})(?![\\u0620-\\u06ff])`);
    const NUMBER = /\b(?:four|five|six|seven|eight|nine|ten|\w+teen|\w+ty|hundred|half)\b/i;
    const NOT_ONE = /^(?:pretty|empty|thirsty|city|party|plenty)$/i;
    for (const [robot, sentences] of Object.entries(SENTENCES)) {
      for (const { key, en, fa } of sentences) {
        const spelled = (SPELLED[robot] ?? []).filter(([word]) => word.test(en));
        for (const [, persian, is, now] of spelled) {
          expect([key, now]).toEqual([key, is]);
          expect([key, whole(persian).test(fa)]).toEqual([key, true]);
        }
        // Any other number word is one nobody holds to its rule.
        const left = spelled.reduce((text, [word]) => text.replace(word, ''), written(en));
        const loose = left.match(NUMBER)?.[0];
        expect([key, loose !== undefined && !NOT_ONE.test(loose) ? loose : null]).toEqual([
          key,
          null,
        ]);
      }
    }
  });

  it('never speak of today: they are written a day before', () => {
    for (const { key, en, fa } of ALL)
      expect([key, /\b(?:today|tonight|tomorrow)\b/i.test(en), /امروز|امشب|فردا/.test(fa)]).toEqual(
        [key, false, false],
      );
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
          : robot === 'deadlock'
            ? ['level']
            : robot === 'skeptic' || robot === 'fresh-legs'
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
    xg: null,
    xg_against: null,
  }));
const MATCH: MatchFacts = {
  fixture_id: '00000000-0000-4000-8000-000000000001',
  kickoff_at: '2030-05-10T18:00:00.000Z',
  home_team_id: '00000000-0000-4000-8000-000000000002',
  away_team_id: '00000000-0000-4000-8000-000000000003',
  at_home: true,
  home: {
    recent: played('wwwwdl'),
    rank: 1,
    strength: 1600.4,
    seen: 40,
    last_match_at: '2030-05-04T15:00:00.000Z',
  },
  away: {
    recent: played('llldwd'),
    rank: 12,
    strength: 1449.6,
    seen: 40,
    last_match_at: '2030-05-07T19:00:00.000Z',
  },
  meetings: [
    { scored: 2, conceded: 0 },
    { scored: 1, conceded: 1 },
    { scored: 0, conceded: 3 },
    { scored: 1, conceded: 0 },
  ],
};
/** The same with ten matches a side, each measured. */
const LONG: MatchFacts = {
  ...MATCH,
  home: {
    ...MATCH.home,
    recent: played('wwwwdlwwdl').map((one) => ({ ...one, xg: 1.84, xg_against: 0.96 })),
  },
  away: {
    ...MATCH.away,
    recent: played('llldwdllll').map((one) => ({ ...one, xg: 1, xg_against: 2 })),
  },
};

describe('a robot speaking', () => {
  it('works its figures out of the facts', () => {
    expect(figuresOf(MATCH)).toMatchObject({
      home_points: 13,
      away_points: 5,
      home_rank: 1,
      away_rank: 12,
      home_strength: 1600,
      away_strength: 1450,
      gap: 210,
    });
    expect(figuresOf({ ...MATCH, at_home: false }).gap).toBe(150);
    expect(figuresOf({ ...MATCH, at_home: null }).gap).toBeNull();
    expect(figuresOf(MATCH)).toMatchObject({
      home_scored: null,
      many_draws: null,
      home_xg: null,
      home_rest: 6,
      away_rest: 2,
      meetings: 4,
      home_wins: 2,
      away_wins: 1,
    });
    expect(figuresOf(LONG)).toMatchObject({
      home_scored: 6,
      away_scored: 1,
      home_let_in: 2,
      away_let_in: 7,
      // Four of twenty, and far apart in strength: Deadlock has no reason to name.
      many_draws: null,
      close_gap: null,
      home_xg: 1.8,
      home_xga: 1,
      away_xg: 1,
      away_xga: 2,
    });
    // Every figure a sentence may name is worked out.
    expect(Object.keys(figuresOf(LONG)).sort()).toEqual([...FIGURES].sort());
  });

  it('writes a decimal as each language does', () => {
    const used = new Set(SENTENCES['chances']!.map((one) => one.key));
    used.delete('chances.1');
    expect(say('chances', { home: 2, away: 1 }, LONG, used)).toMatchObject({
      en: 'Six measured matches back, the hosts made 1.8 expected goals a match and allowed 1.',
      fa: 'میانگین گل مورد انتظار میزبان در شش بازی آخری که اندازه‌گیری شده ۱٫۸ است و حریفانش ۱.',
    });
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

  it('is quiet where nobody is at home, or nobody knows', () => {
    for (const robot of Object.keys(SENTENCES))
      for (const at_home of [false, null])
        expect(say(robot, { home: 2, away: 1 }, { ...MATCH, at_home }, new Set())).toBeNull();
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
