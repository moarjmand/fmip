import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PREDICTION_REASON_TAGS } from '@fmip/contracts';
import type { MatchFacts, PlayedMatch, Score, SideFacts } from './facts';
import { PASS_REASONS, RULES, type Verdict, coin } from './rules';
import { AT_HOME, START, STEP, strengths } from './strength';

/**
 * The robots' rules (T-2359, T-2362, D-610): each version is held to its examples, a
 * pass included, so that a rule cannot change without its version changing.
 */
const HERE = __dirname;
const LISTED = JSON.parse(
  readFileSync(resolve(HERE, '../../../../../../packages/db/scripts/data/robots.json'), 'utf8'),
) as { name: string; version: number }[];

/** A match's worth of a letter: won, drew, lost. */
const PLAYED: Record<string, PlayedMatch> = {
  w: { scored: 2, conceded: 0, xg: null, xg_against: null },
  d: { scored: 1, conceded: 1, xg: null, xg_against: null },
  l: { scored: 0, conceded: 1, xg: null, xg_against: null },
};
const side = (last: string, rank: number | null, strength = START, seen = 30): SideFacts => ({
  recent: [...last].map((letter) => PLAYED[letter]!),
  rank,
  strength,
  seen,
  last_match_at: '2030-05-04T18:00:00.000Z',
});
/** A side of ten matches: every goal it scored in one of them, every goal it let in in another. */
const ten = (scored: number, conceded: number): SideFacts => ({
  ...side('', null),
  recent: Array.from({ length: 10 }, (_, i) => ({
    scored: i === 0 ? scored : 0,
    conceded: i === 1 ? conceded : 0,
    xg: null,
    xg_against: null,
  })),
});
/** A side whose measured matches made and allowed this much each, newest first. */
const measured = (...matches: ([number, number] | null)[]): SideFacts => ({
  ...side('', null),
  recent: matches.map((one) => ({
    scored: 0,
    conceded: 0,
    xg: one === null ? null : one[0],
    xg_against: one === null ? null : one[1],
  })),
});
const rested = (lastMatchAt: string | null): SideFacts => ({
  ...side('', null),
  last_match_at: lastMatchAt,
});
const met = (scores: string): Score[] =>
  [...scores].map((letter) => ({
    scored: letter === 'w' ? 1 : 0,
    conceded: letter === 'l' ? 1 : 0,
  }));
const match = (home: SideFacts, away: SideFacts, over: Partial<MatchFacts> = {}): MatchFacts => ({
  fixture_id: '00000000-0000-4000-8000-000000000001',
  kickoff_at: '2030-05-10T18:00:00.000Z',
  home_team_id: '00000000-0000-4000-8000-000000000002',
  away_team_id: '00000000-0000-4000-8000-000000000003',
  at_home: true,
  home,
  away,
  meetings: [],
  ...over,
});

const EVEN = match(side('wdlwdl', 5), side('wdlwdl', 6));
const HOME_ON_TOP = match(side('wwwwdl', 1, 1600), side('lldlwd', 9, 1450));
const AWAY_ON_TOP = match(side('lllldw', 18, 1400), side('wwwdww', 2, 1620));
const TOO_NEW = match(side('ww', 3, 1520, 2), side('wdlwdl', 6));

const TEN_WON = side('wwwwwwwwww', 1);
const SIX = (one: [number, number]): [number, number][] => Array.from({ length: 6 }, () => one);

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
  'wall 1': [
    ['the hosts let in fewer', match(ten(5, 7), ten(20, 8)), '1-0 c3'],
    ['the visitors let in fewer', match(ten(20, 12), ten(5, 9)), '0-1 c3'],
    ['both under eight in ten', match(ten(5, 7), ten(5, 3)), '0-0 c2'],
    ['the same number, not under eight', match(ten(5, 8), ten(9, 8)), 'too_even'],
    ['nine matches', match(side('wwwwwwwww', 1), ten(5, 3)), 'too_few_matches'],
  ],
  'underdog 1': [
    // At home, so sixty is added: level sides are sixty apart, and the visitors the weaker.
    ['level sides: the visitors', EVEN, '1-2 c2'],
    ['the hosts lower by forty, ground counted', match(side('', 1, 1400), side('', 2)), '2-1 c2'],
    ['by a hundred and fifty', match(side('', 1, 1590), side('', 2)), '1-2 c2'],
    ['by more', match(side('', 1, 1591), side('', 2)), '1-1 c1'],
    ['by less than forty', match(side('', 1, 1479), side('', 2)), 'too_even'],
    ['seen nine times', match(side('', 1, 1500, 9), side('', 2)), 'too_few_matches'],
    ['not knowing whose ground it is', { ...EVEN, at_home: null }, 'ground_not_known'],
  ],
  'deadlock 1': [
    ['close in strength', match(TEN_WON, { ...TEN_WON, strength: START + 85 }), '1-1 c2'],
    [
      'a point further apart',
      match(TEN_WON, { ...TEN_WON, strength: START + 86 }),
      'no_sign_of_a_draw',
    ],
    ['seven draws of twenty', match(side('ddddwwwwww', 1), side('dddwwwwwww', 2)), '1-1 c2'],
    [
      'seven, not knowing whose ground it is',
      match(side('ddddwwwwww', 1), side('dddwwwwwww', 2), { at_home: null }),
      '1-1 c2',
    ],
    ['six, not knowing', match(TEN_WON, TEN_WON, { at_home: null }), 'ground_not_known'],
    ['six of twenty', match(side('dddwwwwwww', 1), side('dddwwwwwww', 2)), 'no_sign_of_a_draw'],
    ['too few matches', TOO_NEW, 'too_few_matches'],
  ],
  'goals 1': [
    ['the hosts four more', match(ten(14, 5), ten(10, 5)), '3-2 c2'],
    ['three more', match(ten(13, 5), ten(10, 5)), '2-2 c2'],
    ['the visitors four more', match(ten(10, 5), ten(14, 5)), '2-3 c2'],
    ['nine matches', match(side('wwwwwwwww', 1), ten(5, 3)), 'too_few_matches'],
  ],
  'fresh-legs 1': [
    [
      'six days against three',
      match(rested('2030-05-04T18:00:00Z'), rested('2030-05-07T18:00:00Z')),
      '2-1 c2 fatigue',
    ],
    [
      'the visitors two days more',
      match(rested('2030-05-06T18:00:00Z'), rested('2030-05-04T18:00:00Z')),
      '1-2 c2 fatigue',
    ],
    [
      'an hour short of two days is not two',
      match(rested('2030-05-06T18:00:00Z'), rested('2030-05-04T19:00:00Z')),
      'rested_alike',
    ],
    [
      'a month against a week',
      match(rested('2030-04-10T18:00:00Z'), rested('2030-05-03T18:00:00Z')),
      'rested_alike',
    ],
    // Four whole days against two, and twenty-five hours between them.
    [
      'a day and an hour more is not two days',
      match(rested('2030-05-06T17:00:00Z'), rested('2030-05-07T18:00:00Z')),
      'rested_alike',
    ],
    ['no match before', match(rested(null), rested('2030-05-03T18:00:00Z')), 'too_few_matches'],
  ],
  'memory 1': [
    ['the hosts won more', { ...EVEN, meetings: met('wdlww') }, '2-1 c3 head_to_head'],
    ['the visitors won more', { ...EVEN, meetings: met('lld') }, '1-2 c3 head_to_head'],
    ['the same number', { ...EVEN, meetings: met('wldd') }, '1-1 c2 head_to_head'],
    ['met twice', { ...EVEN, meetings: met('ww') }, 'too_few_meetings'],
  ],
  'chances 1': [
    [
      'the hosts better by more than half a goal',
      match(measured(...SIX([1.6, 1])), measured(...SIX([1, 1]))),
      '2-1 c3 form',
    ],
    ['by half a goal', match(measured(...SIX([1.5, 1])), measured(...SIX([1, 1]))), '1-1 c2 form'],
    // Six times 1.1 less 0.6 is a hair off three in fractions, and three in hundredths.
    [
      'by half a goal that fractions miss',
      match(measured(...SIX([1.1, 0.6])), measured(...SIX([0.7, 0.7]))),
      '1-1 c2 form',
    ],
    [
      'the visitors better',
      match(measured(...SIX([1, 1])), measured(...SIX([1.25, 0.25]))),
      '1-2 c3 form',
    ],
    [
      'a match nobody measured is passed over',
      match(measured(null, ...SIX([1.75, 1]), [0, 9]), measured(...SIX([1, 1]))),
      '2-1 c3 form',
    ],
    [
      'five measured',
      match(measured(null, ...SIX([1.75, 1]).slice(1)), measured(...SIX([1, 1]))),
      'chances_not_measured',
    ],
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
  /from '[^']*\/(?:forecast|founder|analysis|consensus|intelligence|summaries|model-upset|console-model)\b|\bforecast|founder_|community_analysis|consensus|power_index|bookmaker|\bodds\b|\b(?:user|person)_prediction\b|\bprediction_version\b|\b(?:person_)?settlement\b|\btraining\.|callsOn/i;

/**
 * The record of the robots, for the console and for visitors: it reads the picks
 * and settlements no rule may, and of a person's picks two things alone, whether
 * the reader has made theirs (T-2367, D-610 point 9) and how the settled ones
 * came out, for the reader (T-2369).
 */
const DESK = 'robots-desk-store.ts';
const OF_THE_DESK =
  /\b(?:prediction_version|settlement)\b|\bFROM person_prediction own\s+JOIN person_settlement mine\b[^`]*?\bWHERE own\.user_id = \$1\b|\bEXISTS \(SELECT 1 FROM user_prediction own\s+WHERE own\.fixture_id = f\.id AND own\.user_id = \$2\)/g;

describe('what the robots read', () => {
  const files = (readdirSync(resolve(HERE, '..'), { recursive: true }) as string[]).filter(
    (file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'),
  );
  /** The code without its comments, which name what is forbidden to forbid it. */
  const code = (source: string): string =>
    source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(?:\/\/|--).*$/gm, '');

  it('is never the forecast, an analysis, the consensus or odds', () => {
    expect(files.length).toBeGreaterThanOrEqual(3);
    const found = files.filter((file) => {
      const source = code(readFileSync(resolve(HERE, '..', file), 'utf8'));
      return FORBIDDEN.test(file.endsWith(DESK) ? source.replace(OF_THE_DESK, '') : source);
    });
    expect(found).toEqual([]);
  });

  it('is not what the team reads of them: their picks and how those came out (T-2363)', () => {
    const importers = files.filter((file) =>
      /robots-desk/.test(code(readFileSync(resolve(HERE, '..', file), 'utf8'))),
    );
    // The desk itself, the module, and what a visitor is told (T-2366): no rule, and no look at a match.
    expect(importers.sort()).toEqual([
      'robots-desk.service.ts',
      'robots.controller.ts',
      'robots.module.ts',
    ]);
  });

  it('is caught by the words above', () => {
    for (const line of [
      `import { FoundersPick } from '../../founder/founder.service';`,
      'SELECT home FROM forecast_version',
      'const odds = 2.1;',
      'JOIN founder_analysis_version v',
      'SELECT outcome FROM person_prediction',
      'SELECT status FROM person_settlement',
      'FROM training.elo e',
    ])
      expect(FORBIDDEN.test(code(line))).toBe(true);
    // The desk may read one person's settled picks, and never everybody's.
    const all = 'FROM person_prediction own JOIN person_settlement mine ON true';
    expect(FORBIDDEN.test(`${all} WHERE own.user_id = $1`.replace(OF_THE_DESK, ''))).toBe(false);
    expect(FORBIDDEN.test(`${all} GROUP BY 1`.replace(OF_THE_DESK, ''))).toBe(true);
    expect(FORBIDDEN.test(code('// never the odds\nconst goals = 2;'))).toBe(false);
  });
});
