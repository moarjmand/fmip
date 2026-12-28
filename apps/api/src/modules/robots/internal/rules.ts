import type { PredictionReasonTag } from '@fmip/contracts';
import { type MatchFacts, RECENT_MATCHES, type Score, type SideFacts } from './facts';
import { AT_HOME } from './strength';

/**
 * What each robot makes of a match (T-2359, D-610): a fixed rule on the facts
 * and nothing else, so the same facts and version always give the same pick.
 * Too little to go on is a pass with its reason, never a guess (rule 3).
 *
 * The rule in words, and its version, are in `packages/db/scripts/data/robots.json`,
 * the list the robots are made from. A rule changed here is a new version there;
 * `rules.spec.ts` holds the two together and holds each version to its examples.
 */
export interface Pick {
  home: number;
  away: number;
  /** 1 to 5. */
  confidence: number;
  reasons: PredictionReasonTag[];
}

export const PASS_REASONS = [
  'neutral_ground',
  'ground_not_known',
  'too_few_matches',
  'no_table',
  'not_agreed',
  // Nothing in the facts leans the way the rule asks for.
  'too_even',
  'no_sign_of_a_draw',
  'rested_alike',
  'too_few_meetings',
  'chances_not_measured',
] as const;
export type PassReason = (typeof PASS_REASONS)[number];

export type Verdict = { pick: Pick } | { pass: PassReason };
export interface Rule {
  /** The version this code is; a pick is kept under it, so the list must hold the same. */
  version: number;
  judge: (facts: MatchFacts) => Verdict;
}

type Side = 'home' | 'away' | 'neither';

export const FORM_MATCHES = 6;
/**
 * Points over the six by which one side's form must lead: more than half a
 * point a match. Counted whole, since sixths of a point are not exact.
 */
export const FORM_GAP = 3;
export const STRENGTH_GAP = 40;
/** A strength measured in fewer matches is still mostly the number it began with. */
export const STRENGTH_SEEN = 10;

const pick = (
  home: number,
  away: number,
  confidence: number,
  reasons: PredictionReasonTag[] = [],
): Verdict => ({ pick: { home, away, confidence, reasons } });

const towards = (side: Side, confidence: number, reasons: PredictionReasonTag[]): Verdict =>
  side === 'home'
    ? pick(2, 1, confidence, reasons)
    : side === 'away'
      ? pick(1, 2, confidence, reasons)
      : pick(1, 1, confidence, reasons);

const points = (match: Score): number =>
  match.scored > match.conceded ? 3 : match.scored === match.conceded ? 1 : 0;

/** Points from the last six, or null when it has not played six. */
export function form(side: SideFacts): number | null {
  if (side.recent.length < FORM_MATCHES) return null;
  const last = side.recent.slice(0, FORM_MATCHES);
  return last.reduce((sum, match) => sum + points(match), 0);
}

/** Who is ahead, or neither when it is by `gap` or less. */
const ahead = (home: number, away: number, gap: number): Side =>
  home - away > gap ? 'home' : away - home > gap ? 'away' : 'neither';

function byForm(facts: MatchFacts): Side | null {
  const [home, away] = [form(facts.home), form(facts.away)];
  return home === null || away === null ? null : ahead(home, away, FORM_GAP);
}

/**
 * How much stronger the home side is, its ground counted; below zero, the
 * visitors. Null where nobody can say whether the ground counts.
 */
export const strengthGap = (facts: MatchFacts): number | null =>
  facts.at_home === null
    ? null
    : facts.home.strength + (facts.at_home ? AT_HOME : 0) - facts.away.strength;

function byStrength(facts: MatchFacts): { side: Side } | { pass: PassReason } {
  if (facts.home.seen < STRENGTH_SEEN || facts.away.seen < STRENGTH_SEEN)
    return { pass: 'too_few_matches' };
  const gap = strengthGap(facts);
  if (gap === null) return { pass: 'ground_not_known' };
  return { side: gap >= STRENGTH_GAP ? 'home' : gap <= -STRENGTH_GAP ? 'away' : 'neither' };
}

/** Goals let in over the last ten, under which a defence is a wall. */
export const WALL_GOALS = 8;
/** Beyond this gap the weaker side is not picked to win. */
export const UPSET_GAP = 150;
/** Draws in the two sides' last twenty, more than which is often: thirty per cent. */
export const DRAWS_USUAL = 6;
export const CLOSE_GAP = 25;
/** Goals over the last ten by which one side must have scored more: 0.3 a match. */
export const GOALS_GAP = 3;
/** Days more of rest, to the minute, that make a side the fresher one. */
export const REST_GAP = 2;
/** Days of rest beyond which more makes no difference. */
export const REST_CAP = 7;
export const FEWEST_MEETINGS = 3;
export const CHANCES_MATCHES = 6;
/** In expected goals a match. */
export const CHANCES_GAP = 0.5;

/** What a side scored, let in and drew in its last ten; null when it has not played ten. */
export function lastTen(
  side: SideFacts,
): { scored: number; conceded: number; draws: number } | null {
  if (side.recent.length < RECENT_MATCHES) return null;
  const last = side.recent.slice(0, RECENT_MATCHES);
  return {
    scored: last.reduce((sum, match) => sum + match.scored, 0),
    conceded: last.reduce((sum, match) => sum + match.conceded, 0),
    draws: last.filter((match) => match.scored === match.conceded).length,
  };
}

const DAY_MS = 86_400_000;
const restMs = (side: SideFacts, facts: MatchFacts): number | null =>
  side.last_match_at === null
    ? null
    : Date.parse(facts.kickoff_at) - Date.parse(side.last_match_at);

/**
 * Whole days between a side's last match and this one, for a sentence; null
 * with none before. The rule compares the time itself: twenty-five hours can
 * be two whole days apart.
 */
export function rest(side: SideFacts, facts: MatchFacts): number | null {
  const ms = restMs(side, facts);
  return ms === null ? null : Math.floor(ms / DAY_MS);
}

/** Wins of each side in their meetings. */
export const meetingWins = (facts: MatchFacts): { home: number; away: number } => ({
  home: facts.meetings.filter((match) => match.scored > match.conceded).length,
  away: facts.meetings.filter((match) => match.scored < match.conceded).length,
});

/**
 * Expected goals made and allowed over the last six that were measured of
 * those kept, in hundredths, as the feed gives them: whole, so that half a
 * goal a match is exactly that. Null with fewer than six.
 */
export function chances(side: SideFacts): { made: number; allowed: number } | null {
  const measured = side.recent
    .flatMap(({ xg, xg_against }) =>
      xg === null || xg_against === null ? [] : [{ xg, xg_against }],
    )
    .slice(0, CHANCES_MATCHES);
  if (measured.length < CHANCES_MATCHES) return null;
  return {
    made: Math.round(measured.reduce((sum, match) => sum + match.xg, 0) * 100),
    allowed: Math.round(measured.reduce((sum, match) => sum + match.xg_against, 0) * 100),
  };
}

/** The three faces of a coin, from the match's own id: FNV-1a over its characters. */
export function coin(fixtureId: string): number {
  let hash = 0x811c9dc5;
  for (const letter of fixtureId.toLowerCase()) {
    hash = Math.imul(hash ^ letter.charCodeAt(0), 0x01000193) >>> 0;
  }
  // The low bits of FNV repeat themselves; the high ones decide.
  return (hash >>> 8) % 3;
}

const homeside = (facts: MatchFacts): Verdict =>
  facts.at_home === null
    ? { pass: 'ground_not_known' }
    : facts.at_home
      ? pick(2, 1, 3, ['home_advantage'])
      : { pass: 'neutral_ground' };

function formRule(facts: MatchFacts): Verdict {
  const side = byForm(facts);
  if (side === null) return { pass: 'too_few_matches' };
  return towards(side, side === 'neither' ? 2 : 3, ['form']);
}

function ledger(facts: MatchFacts): Verdict {
  const strong = byStrength(facts);
  if ('pass' in strong) return strong;
  return towards(strong.side, strong.side === 'neither' ? 2 : 3, []);
}

function skeptic(facts: MatchFacts): Verdict {
  const recent = byForm(facts);
  if (recent === null) return { pass: 'too_few_matches' };
  const strong = byStrength(facts);
  if ('pass' in strong) return strong;
  const { home, away } = facts;
  if (home.rank === null || away.rank === null) return { pass: 'no_table' };
  const higher: Side = home.rank < away.rank ? 'home' : away.rank < home.rank ? 'away' : 'neither';
  if (recent === 'neither' || recent !== strong.side || recent !== higher)
    return { pass: 'not_agreed' };
  return towards(recent, 4, ['form']);
}

const tossed = (facts: MatchFacts): Verdict =>
  towards((['home', 'neither', 'away'] as const)[coin(facts.fixture_id)]!, 1, []);

function wall(facts: MatchFacts): Verdict {
  const [home, away] = [lastTen(facts.home), lastTen(facts.away)];
  if (home === null || away === null) return { pass: 'too_few_matches' };
  if (home.conceded < WALL_GOALS && away.conceded < WALL_GOALS) return pick(0, 0, 2);
  if (home.conceded === away.conceded) return { pass: 'too_even' };
  return home.conceded < away.conceded ? pick(1, 0, 3) : pick(0, 1, 3);
}

function underdog(facts: MatchFacts): Verdict {
  const strong = byStrength(facts);
  if ('pass' in strong) return strong;
  if (strong.side === 'neither') return { pass: 'too_even' };
  if (Math.abs(strengthGap(facts)!) > UPSET_GAP) return towards('neither', 1, []);
  return towards(strong.side === 'home' ? 'away' : 'home', 2, []);
}

/** The two reasons Deadlock has for a draw. */
export function drawish(facts: MatchFacts): { often: boolean; close: boolean } {
  const [home, away] = [lastTen(facts.home), lastTen(facts.away)];
  const gap = strengthGap(facts);
  return {
    often: home !== null && away !== null && home.draws + away.draws > DRAWS_USUAL,
    close: !('pass' in byStrength(facts)) && gap !== null && Math.abs(gap) <= CLOSE_GAP,
  };
}

function deadlock(facts: MatchFacts): Verdict {
  if (lastTen(facts.home) === null || lastTen(facts.away) === null)
    return { pass: 'too_few_matches' };
  const { often, close } = drawish(facts);
  if (often || close) return towards('neither', 2, []);
  const strong = byStrength(facts);
  return 'pass' in strong ? strong : { pass: 'no_sign_of_a_draw' };
}

function goals(facts: MatchFacts): Verdict {
  const [home, away] = [lastTen(facts.home), lastTen(facts.away)];
  if (home === null || away === null) return { pass: 'too_few_matches' };
  const side = ahead(home.scored, away.scored, GOALS_GAP);
  return side === 'home' ? pick(3, 2, 2) : side === 'away' ? pick(2, 3, 2) : pick(2, 2, 2);
}

function freshLegs(facts: MatchFacts): Verdict {
  const [home, away] = [restMs(facts.home, facts), restMs(facts.away, facts)];
  if (home === null || away === null) return { pass: 'too_few_matches' };
  const more = Math.min(home, REST_CAP * DAY_MS) - Math.min(away, REST_CAP * DAY_MS);
  if (Math.abs(more) < REST_GAP * DAY_MS) return { pass: 'rested_alike' };
  return towards(more > 0 ? 'home' : 'away', 2, ['fatigue']);
}

function memory(facts: MatchFacts): Verdict {
  if (facts.meetings.length < FEWEST_MEETINGS) return { pass: 'too_few_meetings' };
  const wins = meetingWins(facts);
  const side = ahead(wins.home, wins.away, 0);
  return towards(side, side === 'neither' ? 2 : 3, ['head_to_head']);
}

function byChances(facts: MatchFacts): Verdict {
  const [home, away] = [chances(facts.home), chances(facts.away)];
  if (home === null || away === null) return { pass: 'chances_not_measured' };
  const side = ahead(
    home.made - home.allowed,
    away.made - away.allowed,
    CHANCES_GAP * CHANCES_MATCHES * 100,
  );
  return towards(side, side === 'neither' ? 2 : 3, ['form']);
}

export const RULES: Record<string, Rule> = {
  homeside: { version: 1, judge: homeside },
  form: { version: 1, judge: formRule },
  ledger: { version: 1, judge: ledger },
  skeptic: { version: 1, judge: skeptic },
  coin: { version: 1, judge: tossed },
  wall: { version: 1, judge: wall },
  underdog: { version: 1, judge: underdog },
  deadlock: { version: 1, judge: deadlock },
  goals: { version: 1, judge: goals },
  'fresh-legs': { version: 1, judge: freshLegs },
  memory: { version: 1, judge: memory },
  chances: { version: 1, judge: byChances },
};
