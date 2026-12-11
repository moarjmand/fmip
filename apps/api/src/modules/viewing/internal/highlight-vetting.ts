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

/**
 * A side marked as another age group (rev-2026-12-11-07): only the marks a
 * team's name carries ("Slovan Bratislava U19", "Brasil Sub-20"), never a
 * word that may be about anything ("Youth Day", "Academy graduate").
 */
const YOUTH = /\b(?:u|sub|under)[- ]?(?:1[5-9]|2[0-3])\b/;
/** A side marked as the women's ("Arsenal Women", "América Femenil", "Chelsea (W)"). */
const WOMEN =
  /\bwomen'?s?\b|\bfemenin[oa]?\b|\bfemenil\b|\bfeminin[ae]?\b|\bfrauen\b|\bladies\b|\bvrouwen\b|\bdamen\b|\(w\)/;
/** A title that says it is highlights, in the feeds' languages: then no other word refuses it. */
const HIGHLIGHTS =
  /\bhighlights?\b|\bresumen\b|\bresumo\b|\bmelhores momentos\b|\bsintesi\b|\bzusammenfassung\b|\bsamenvatting\b|\bskrot\b|\bozet\b|\bresume\b|\bsazetak\b|\bzostrih\b|\bgolovi\b|ملخص/;
/**
 * A video about the match that is not its highlights, when the title does not
 * also say highlights: a replayed live show, a vlog, a debrief, an interview
 * or press conference, a warm-up, the dressing room.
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

/**
 * The word before a number that makes it something other than a result: a
 * round, a leg, a matchday, a kick-off time, an aggregate.
 */
const NOT_A_RESULT_BEFORE = new Set([
  'jornada',
  'matchday',
  'round',
  'leg',
  'final',
  'semi-final',
  'semifinal',
  'quarter-final',
  'week',
  'gameweek',
  'game',
  'group',
  'kick-off',
  'kickoff',
  'ko',
  'at',
  'from',
  'agg',
  'agg.',
  'aggregate',
  'global',
  'md',
  'gw',
  'j',
  'fecha',
  'rodada',
  'giornata',
  'spieltag',
  'journee',
  'day',
]);
/** What after a score makes it a shoot-out's or an aggregate's. */
const NOT_A_RESULT_AFTER =
  /^\s*[([]?\s*(?:on\s+)?(?:p|pen|pens|penalties|penalty|pso|agg|aggregate|ap|tab|dp)\b/;

/**
 * The full-time result a title gives (rev-2026-12-11-07): a score between a
 * team's name and the next word, `Arsenal 2-1 Chelsea`, two numbers of 0 to
 * 15 joined by a hyphen, a dash or a colon. Not a shoot-out or an aggregate
 * (`4-3 on penalties`, `Agg 4-2`), a leg or a round (`1 - 2nd leg`,
 * `Jornada 12 - 3`), a time (`Kick-off 10:15`) or a season (`2026-27`). The
 * first such score; null when the title gives none plainly.
 */
export function titleScore(title: string): [number, number] | null {
  const pattern = /(?<![\p{L}\p{N}.,:/\-–])(\d{1,2})\s*[-–:]\s*(\d{1,2})(?![\p{L}\p{N}.,:/\-–])/gu;
  for (const found of title.matchAll(pattern)) {
    const [a, b] = [found[1]!, found[2]!];
    if (/^0\d/.test(a) || /^0\d/.test(b)) continue;
    const [x, y] = [Number(a), Number(b)];
    if (x > 15 || y > 15) continue;
    const before = /([\p{L}\p{N}'.-]+)\s*$/u.exec(title.slice(0, found.index))?.[1];
    // A name must stand before it, not a separator or a round's word.
    if (before === undefined || !/\p{L}/u.test(before)) continue;
    if (NOT_A_RESULT_BEFORE.has(before.toLowerCase())) continue;
    if (NOT_A_RESULT_AFTER.test(title.slice(found.index + found[0].length).toLowerCase())) continue;
    return [x, y];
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
  if (!HIGHLIGHTS.test(text) && NOT_HIGHLIGHTS.test(text)) return 'not_highlights';
  const score = titleScore(text);
  if (score === null || facts === undefined || facts.scores.length === 0) return null;
  // Either order: a neutral ground, or the away side's own channel, names it first.
  const fits = facts.scores.some(
    (s) =>
      (s.home === score[0] && s.away === score[1]) || (s.home === score[1] && s.away === score[0]),
  );
  return fits ? null : 'score_differs';
}
