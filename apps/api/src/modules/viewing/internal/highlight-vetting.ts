/**
 * Whether a feed clip is the match's highlights (T-2085): the content editor's
 * check of 2026-12-11 found clips the feed had placed on the right pair of
 * teams that were not that match's highlights -- the clubs' under-19 sides on
 * a senior match, a replayed live show, a vlog, a debrief, an interview -- and
 * clips whose title gives another score. The feed's own verification and our
 * team mapping (rule 1) cannot see either; the clip's title can. A title is
 * read only to refuse a clip, never to place one.
 *
 * Pure: the same rules run before a clip is stored and over stored clips in
 * the link check (`highlight-link-check.service.ts`).
 */

/** What we know of the match a clip is placed on. */
export interface FixtureFacts {
  /** The competition's (`competition.gender`). */
  gender: string;
  /** The competition's (`competition.age_group`); `senior` for a senior side. */
  ageGroup: string;
  /**
   * The match's results a title may quote: full time, after extra time, the
   * current score. Empty when none is stored, and then no score is compared.
   */
  scores: { home: number; away: number }[];
}

export type ClipProblem = 'youth_clip' | 'women_clip' | 'not_highlights' | 'score_differs';

/** Lower case, accents removed, so one word list serves many languages. */
function plain(title: string): string {
  return title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Words that mark another age group's side or competition. */
const YOUTH =
  /\b(?:u|sub|under)[- ]?(?:1[5-9]|2[0-3])\b|\byouth\b|\buyl\b|\bprimavera\b|\bjuvenil\b|\bacademy\b|\breserves\b|\bnext gen\b/;
/** Words that mark a women's side or competition. */
const WOMEN =
  /\bwomen'?s?\b|\bfemenin[oa]\b|\bfeminin[aeo]?\b|\bfrauen\b|\bwsl\b|\bladies\b|\bvrouwen\b|\bdamen\b|\bkobiet\b/;
/**
 * A video about the match that is not its highlights: a replayed live show, a
 * vlog, a debrief, an interview or press conference, a warm-up, the dressing
 * room. ("Full Match Highlights" is MLS's own name for highlights.)
 */
const NOT_HIGHLIGHTS = new RegExp(
  [
    'replay',
    'live match',
    'vlog',
    'debrief',
    'interviews?',
    'press conference',
    'conference de presse',
    'rueda de prensa',
    'pressekonferenz',
    'warm(?:ing)?[- ]?up',
    'pos[- ]jogo',
    'post[- ]?match',
    'pre[- ]?match',
    'reactions?',
    'behind the scenes',
    'dressing room',
    'w szatni',
    'vestiaire',
    'vestuario',
    'watchalong',
    'podcast',
  ]
    .map((word) => `\\b${word}\\b`)
    .join('|'),
);
/** "<someone> on <team>'s ... win": a reaction piece (two Europa League interviews of 2026-10-15). */
const REACTION = /\bon\b[^/|]*\b(?:win|victory|defeat|loss|draw|comeback)\b/;

/**
 * The first score a title gives, as written: two numbers of 0 to 15 joined by
 * a hyphen, a dash or a colon, standing alone. A season (`2026-27`, `26/27`),
 * a kick-off time (`20:45`) or a round is not a score. Null when none.
 */
export function titleScore(title: string): [number, number] | null {
  const pattern = /(?<![\d.,:/\-–])(\d{1,2})\s*[-–:]\s*(\d{1,2})(?![\d.,:/\-–])/g;
  for (const found of title.matchAll(pattern)) {
    const [a, b] = [found[1]!, found[2]!];
    if (/^0\d/.test(a) || /^0\d/.test(b)) continue;
    const [x, y] = [Number(a), Number(b)];
    if (x <= 15 && y <= 15) return [x, y];
  }
  return null;
}

/**
 * Why a clip is not this match's highlights, or null when nothing says so.
 * `facts` absent: only the title's own words are read.
 */
export function clipProblem(title: string, facts?: FixtureFacts): ClipProblem | null {
  const text = plain(title);
  if ((facts === undefined || facts.ageGroup === 'senior') && YOUTH.test(text)) {
    return 'youth_clip';
  }
  if ((facts === undefined || facts.gender === 'men') && WOMEN.test(text)) return 'women_clip';
  if (NOT_HIGHLIGHTS.test(text)) return 'not_highlights';
  const score = titleScore(text);
  if (score === null) return REACTION.test(text) ? 'not_highlights' : null;
  if (facts === undefined || facts.scores.length === 0) return null;
  // Either order: a neutral ground, or the away side's own channel, names it first.
  const fits = facts.scores.some(
    (s) =>
      (s.home === score[0] && s.away === score[1]) || (s.home === score[1] && s.away === score[0]),
  );
  return fits ? null : 'score_differs';
}
