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
  'too_few_matches',
  'no_table',
  'not_agreed',
] as const;
export type PassReason = (typeof PASS_REASONS)[number];

export type Verdict = { pick: Pick } | { pass: PassReason };
export type Rule = (facts: MatchFacts) => Verdict;

type Side = 'home' | 'away' | 'neither';

export const FORM_MATCHES = 6;
/** Points a match by which one side's form must lead. */
export const FORM_GAP = 0.5;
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

/** Points a match over the last six, or null when it has not played six. */
export function form(side: SideFacts): number | null {
  if (side.recent.length < FORM_MATCHES) return null;
  const last = side.recent.slice(0, FORM_MATCHES);
  return last.reduce((sum, match) => sum + points(match), 0) / FORM_MATCHES;
}

/** Who is ahead, or neither when it is by `gap` or less. */
const ahead = (home: number, away: number, gap: number): Side =>
  home - away > gap ? 'home' : away - home > gap ? 'away' : 'neither';

function byForm(facts: MatchFacts): Side | null {
  const [home, away] = [form(facts.home), form(facts.away)];
  return home === null || away === null ? null : ahead(home, away, FORM_GAP);
}

/** How much stronger the home side is, its ground counted; below zero, the visitors. */
export const strengthGap = (facts: MatchFacts): number =>
  facts.home.strength + (facts.neutral ? 0 : AT_HOME) - facts.away.strength;

function byStrength(facts: MatchFacts): Side | null {
  if (facts.home.seen < STRENGTH_SEEN || facts.away.seen < STRENGTH_SEEN) return null;
  const gap = strengthGap(facts);
  return gap >= STRENGTH_GAP ? 'home' : gap <= -STRENGTH_GAP ? 'away' : 'neither';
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

export const RULES: Record<string, Rule> = {
  homeside: (facts) =>
    facts.neutral ? { pass: 'neutral_ground' } : pick(2, 1, 3, ['home_advantage']),

  form: (facts) => {
    const side = byForm(facts);
    if (side === null) return { pass: 'too_few_matches' };
    return towards(side, side === 'neither' ? 2 : 3, ['form']);
  },

  ledger: (facts) => {
    const side = byStrength(facts);
    if (side === null) return { pass: 'too_few_matches' };
    return towards(side, side === 'neither' ? 2 : 3, []);
  },

  skeptic: (facts) => {
    const [recent, strong] = [byForm(facts), byStrength(facts)];
    if (recent === null || strong === null) return { pass: 'too_few_matches' };
    const { home, away } = facts;
    if (home.rank === null || away.rank === null) return { pass: 'no_table' };
    const higher: Side =
      home.rank < away.rank ? 'home' : away.rank < home.rank ? 'away' : 'neither';
    if (recent === 'neither' || recent !== strong || recent !== higher)
      return { pass: 'not_agreed' };
    return towards(recent, 4, ['form']);
  },

  coin: (facts) => towards((['home', 'neither', 'away'] as const)[coin(facts.fixture_id)]!, 1, []),
};
