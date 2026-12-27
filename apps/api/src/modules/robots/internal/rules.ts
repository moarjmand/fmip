import type { PredictionReasonTag } from '@fmip/contracts';
import type { MatchFacts, PlayedMatch, SideFacts } from './facts';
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

const points = (match: PlayedMatch): number =>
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

export const RULES: Record<string, Rule> = {
  homeside: { version: 1, judge: homeside },
  form: { version: 1, judge: formRule },
  ledger: { version: 1, judge: ledger },
  skeptic: { version: 1, judge: skeptic },
  coin: { version: 1, judge: tossed },
};
