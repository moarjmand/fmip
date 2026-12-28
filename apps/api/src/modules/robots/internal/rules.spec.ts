import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PREDICTION_REASON_TAGS } from '@fmip/contracts';
import type { MatchFacts, PlayedMatch, SideFacts } from './facts';
import { PASS_REASONS, RULES, type Verdict, coin } from './rules';
import { AT_HOME, START, STEP, strengths } from './strength';

/**
 * The robots' rules (T-2359, D-610): each version is held to its examples, a
 * pass included, so that a rule cannot change without its version changing.
 */
const HERE = __dirname;
const LISTED = JSON.parse(
  readFileSync(resolve(HERE, '../../../../../../packages/db/scripts/data/robots.json'), 'utf8'),
) as { name: string; version: number }[];

/** A match's worth of a letter: won, drew, lost. */
const PLAYED: Record<string, PlayedMatch> = {
  w: { scored: 2, conceded: 0 },
  d: { scored: 1, conceded: 1 },
  l: { scored: 0, conceded: 1 },
};
const side = (last: string, rank: number | null, strength = START, seen = 30): SideFacts => ({
  recent: [...last].map((letter) => PLAYED[letter]!),
  rank,
  strength,
  seen,
});
const match = (home: SideFacts, away: SideFacts, over: Partial<MatchFacts> = {}): MatchFacts => ({
  fixture_id: '00000000-0000-4000-8000-000000000001',
  at_home: true,
  home,
  away,
  ...over,
});

const EVEN = match(side('wdlwdl', 5), side('wdlwdl', 6));
const HOME_ON_TOP = match(side('wwwwdl', 1, 1600), side('lldlwd', 9, 1450));
const AWAY_ON_TOP = match(side('lllldw', 18, 1400), side('wwwdww', 2, 1620));
const TOO_NEW = match(side('ww', 3, 1520, 2), side('wdlwdl', 6));

/** What version 1 of each rule says of each match. */
const EXAMPLES: Record<string, [string, MatchFacts, string][]> = {
  'homeside 1': [
    ['whoever plays', AWAY_ON_TOP, '2-1 c3 home_advantage'],
    ['with nothing known', TOO_NEW, '2-1 c3 home_advantage'],
    ['with nobody at home', { ...EVEN, at_home: false }, 'neutral_ground'],
    ['not knowing whose ground it is', { ...EVEN, at_home: null }, 'ground_not_known'],
  ],
  'form 1': [
    ['level form', EVEN, '1-1 c2 form'],
    ['the home side in form', HOME_ON_TOP, '2-1 c3 form'],
    ['the away side in form', AWAY_ON_TOP, '1-2 c3 form'],
    // Nine points against six from six: half a point a match is not over half a point.
    ['ahead by just half a point', match(side('wwwlll', 1), side('wwllll', 2)), '1-1 c2 form'],
    // In sixths of a point these two are a hair over a half; in points they are not.
    ['fourteen to eleven', match(side('wwwwdd', 1), side('wwwddl', 2)), '1-1 c2 form'],
    ['seven to four', match(side('lllldw', 1), side('wwdlll', 2)), '1-1 c2 form'],
    ['ahead by a little more', match(side('wwwdll', 1), side('wwllll', 2)), '2-1 c3 form'],
    [
      'an older match does not count',
      match(side('llllllwwww', 1), side('wwllll', 2)),
      '1-2 c3 form',
    ],
    ['five matches', match(side('wwwww', 1), side('wdlwdl', 2)), 'too_few_matches'],
  ],
  'ledger 1': [
    ['level sides: home counts for sixty', EVEN, '2-1 c3'],
    ['level sides on neutral ground', { ...EVEN, at_home: false }, '1-1 c2'],
    ['not knowing whose ground it is', { ...EVEN, at_home: null }, 'ground_not_known'],
    ['the home side weaker by twenty-one', match(side('', 1, 1479), side('', 2)), '1-1 c2'],
    ['the home side weaker by twenty', match(side('', 1, 1480), side('', 2)), '2-1 c3'],
    ['the away side stronger by a hundred', match(side('', 1), side('', 2, 1600)), '1-2 c3'],
    ['seen nine times', match(side('wwwwww', 1, 1500, 9), side('', 2)), 'too_few_matches'],
  ],
  'skeptic 1': [
    ['all three agree on the home side', HOME_ON_TOP, '2-1 c4 form'],
    ['all three agree on the away side', AWAY_ON_TOP, '1-2 c4 form'],
    ['nothing between them', EVEN, 'not_agreed'],
    [
      'the table says otherwise',
      match({ ...HOME_ON_TOP.home, rank: 12 }, HOME_ON_TOP.away),
      'not_agreed',
    ],
    ['a cup: no table', match({ ...HOME_ON_TOP.home, rank: null }, HOME_ON_TOP.away), 'no_table'],
    [
      'ahead by just half a point a match',
      match(side('wwwwdd', 1, 1600), side('wwwddl', 9, 1450)),
      'not_agreed',
    ],
    ['too few matches', TOO_NEW, 'too_few_matches'],
  ],
  'coin 1': [
    ['one match', { ...EVEN, fixture_id: '6f1c1c0e-52a6-4d0e-9f0c-0a1b2c3d4e5f' }, '2-1 c1'],
    ['another', { ...EVEN, fixture_id: 'd3b07384-d9a0-4c9b-8f6a-1f2e3d4c5b6a' }, '1-1 c1'],
    ['a third', { ...EVEN, fixture_id: '00000000-0000-4000-8000-000000000001' }, '1-2 c1'],
  ],
};

const said = (verdict: Verdict): string =>
  'pass' in verdict
    ? verdict.pass
    : [
        `${verdict.pick.home}-${verdict.pick.away}`,
        `c${verdict.pick.confidence}`,
        ...verdict.pick.reasons,
      ].join(' ');

describe('the rules', () => {
  it('are the list’s, each at a version with examples', () => {
    expect(
      Object.fromEntries(Object.entries(RULES).map(([name, one]) => [name, one.version])),
    ).toEqual(Object.fromEntries(LISTED.map((robot) => [robot.name, robot.version])));
    expect(Object.keys(EXAMPLES).sort()).toEqual(
      LISTED.map((robot) => `${robot.name} ${robot.version}`).sort(),
    );
  });

  for (const [version, examples] of Object.entries(EXAMPLES)) {
    it.each(examples)(`${version}: %s`, (_, facts, expected) => {
      const rule = RULES[version.split(' ')[0]!]!.judge;
      const before = structuredClone(facts);
      expect(said(rule(facts))).toBe(expected);
      // The same facts, the same pick; and the facts are left as they were.
      expect(rule(facts)).toEqual(rule(before));
      expect(facts).toEqual(before);
    });
  }

  it('say only what a prediction may hold', () => {
    for (const { judge } of Object.values(RULES)) {
      for (const facts of [EVEN, HOME_ON_TOP, AWAY_ON_TOP, TOO_NEW]) {
        const verdict = judge(facts);
        if ('pass' in verdict) {
          expect(PASS_REASONS).toContain(verdict.pass);
          expect(verdict.pass).toMatch(/^[a-z]+(_[a-z]+)*$/);
          continue;
        }
        expect(verdict.pick.confidence).toBeGreaterThanOrEqual(1);
        expect(verdict.pick.confidence).toBeLessThanOrEqual(5);
        expect(verdict.pick.reasons.length).toBeLessThanOrEqual(3);
        for (const tag of verdict.pick.reasons) expect(PREDICTION_REASON_TAGS).toContain(tag);
      }
    }
  });

  it('toss a fair coin: each face about a third of the time', () => {
    const faces = [0, 0, 0];
    for (let i = 0; i < 9000; i += 1) {
      const id = `${(i * 2654435761).toString(16).padStart(12, '0')}-${i}`;
      faces[coin(id)]! += 1;
    }
    for (const face of faces) expect(Math.abs(face - 3000)).toBeLessThan(200);
  });
});

describe('the strengths', () => {
  const result = (home_goals: number, away_goals: number, neutral = false) => ({
    home_team_id: 'a',
    away_team_id: 'b',
    home_goals,
    away_goals,
    neutral,
  });

  it('move by what a result says beyond what was expected, one side up and the other down', () => {
    const level = strengths([result(1, 1, true)]);
    expect(level.get('a')).toEqual({ strength: START, seen: 1 });
    const won = strengths([result(3, 0, true)]);
    expect(won.get('a')!.strength).toBe(START + STEP / 2);
    expect(won.get('b')!.strength).toBe(START - STEP / 2);
    // At home a win is less of a surprise, and a draw costs a little.
    expect(strengths([result(1, 0)]).get('a')!.strength).toBeLessThan(START + STEP / 2);
    expect(strengths([result(1, 1)]).get('a')!.strength).toBeLessThan(START);
    // By how many goals makes no difference.
    expect(strengths([result(5, 0)])).toEqual(strengths([result(1, 0)]));
    expect(AT_HOME).toBe(60);
  });

  it('are the same however often they are worked out, and keep their sum', () => {
    const results = Array.from({ length: 200 }, (_, i) => ({
      ...result(i % 4, (i * 7) % 3),
      home_team_id: `t${i % 5}`,
      away_team_id: `t${(i + 1 + (i % 3)) % 5}`,
    })).filter((one) => one.home_team_id !== one.away_team_id);
    const all = strengths(results);
    expect(strengths(results)).toEqual(all);
    const sum = [...all.values()].reduce((total, one) => total + one.strength, 0);
    expect(sum).toBeCloseTo(START * all.size, 6);
  });
});

/** What a robot may never read (D-610 point 4). */
const FORBIDDEN =
  /from '[^']*\/(?:forecast|founder|analysis|consensus|intelligence|summaries|model-upset|console-model)\b|\bforecast|founder_|community_analysis|consensus|power_index|bookmaker|\bodds\b|\b(?:user|person)_prediction\b|\bprediction_version\b|\bsettlement\b|\btraining\.|callsOn/i;

describe('what the robots read', () => {
  const files = (readdirSync(resolve(HERE, '..'), { recursive: true }) as string[]).filter(
    (file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'),
  );
  /** The code without its comments, which name what is forbidden to forbid it. */
  const code = (source: string): string =>
    source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(?:\/\/|--).*$/gm, '');

  it('is never the forecast, an analysis, the consensus or odds', () => {
    expect(files.length).toBeGreaterThanOrEqual(3);
    const found = files.filter((file) =>
      FORBIDDEN.test(code(readFileSync(resolve(HERE, '..', file), 'utf8'))),
    );
    expect(found).toEqual([]);
  });

  it('is caught by the words above', () => {
    for (const line of [
      `import { FoundersPick } from '../../founder/founder.service';`,
      'SELECT home FROM forecast_version',
      'const odds = 2.1;',
      'JOIN founder_analysis_version v',
      'SELECT outcome FROM person_prediction',
      'FROM training.elo e',
    ])
      expect(FORBIDDEN.test(code(line))).toBe(true);
    expect(FORBIDDEN.test(code('// never the odds\nconst goals = 2;'))).toBe(false);
  });
});
