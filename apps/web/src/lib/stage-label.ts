import type { StageSource } from '@fmip/contracts';
import { formatNumber } from '@/i18n/format';
import { fill } from '@/lib/words';

/**
 * A stage name or a round in the reader's words (T-1339, T-1375). The
 * provider names them in English ("League A", "Group Stage", "Regular Season -
 * 12", "League A - 1", "Friendly International") and the API passes them on as
 * data; the label is the page's to translate. Known names and the forms built
 * from them are looked up in the catalogue. A text none of them matches is
 * **not shown** (`null`), in any locale: the provider's own wording never
 * reaches the page unmapped (rule 2, T-1375), and nothing is guessed. A round
 * number under a stage we cannot name still reads as "Round n".
 *
 * In English every name the provider spells the way we do reads as its input.
 *
 * Pure and catalogue-free, so a client component can use it with the words
 * its server page resolved (`STAGE_KEYS` are in `SCORES_KEYS` and `MATCH_KEYS`).
 */

export const STAGE_KEYS = [
  'stage.name.regularSeason',
  'stage.name.leagueStage',
  'stage.name.groupStage',
  'stage.name.groups',
  'stage.name.preliminaryRound',
  'stage.name.qualifying1',
  'stage.name.qualifying2',
  'stage.name.qualifying3',
  'stage.name.qualifying',
  'stage.name.playOffs',
  'stage.name.knockoutPlayOffs',
  'stage.name.roundOf32',
  'stage.name.roundOf16',
  'stage.name.quarterFinals',
  'stage.name.semiFinals',
  'stage.name.final',
  'stage.name.thirdPlace',
  'stage.name.friendly',
  'stage.name.championshipRound',
  'stage.name.relegationRound',
  'stage.name.apertura',
  'stage.name.clausura',
  'stage.name.wildCard',
  'stage.name.roundOne',
  'stage.name.conferenceSemifinals',
  'stage.name.conferenceFinals',
  'stage.name.mlsCup',
  'stage.name.extraPreliminaryRound',
  'stage.name.roundQualifying1',
  'stage.name.roundQualifying2',
  'stage.name.roundQualifying3',
  'stage.name.roundQualifying4',
  'stage.name.roundProper1',
  'stage.name.roundProper2',
  'stage.name.roundProper3',
  'stage.name.roundProper4',
  'stage.name.roundProper5',
  'stage.league',
  'stage.group',
  'stage.round',
  'stage.phase',
  'stage.matchday',
  'stage.roundNumber',
  'stage.roundOf',
  'stage.qualifyingNumber',
  'stage.replays',
] as const;

export type StageKey = (typeof STAGE_KEYS)[number];

/** The provider's names, exactly as it spells them. */
const NAMES: ReadonlyMap<string, StageKey> = new Map([
  ['Regular Season', 'stage.name.regularSeason'],
  ['League Stage', 'stage.name.leagueStage'],
  ['Group Stage', 'stage.name.groupStage'],
  ['Groups', 'stage.name.groups'],
  ['Preliminary Round', 'stage.name.preliminaryRound'],
  ['1st Qualifying Round', 'stage.name.qualifying1'],
  ['2nd Qualifying Round', 'stage.name.qualifying2'],
  ['3rd Qualifying Round', 'stage.name.qualifying3'],
  ['Qualifying Round', 'stage.name.qualifying'],
  ['Qualifying', 'stage.name.qualifying'],
  ['Play-offs', 'stage.name.playOffs'],
  ['Knockout Round Play-offs', 'stage.name.knockoutPlayOffs'],
  ['Round of 32', 'stage.name.roundOf32'],
  ['Round of 16', 'stage.name.roundOf16'],
  ['Quarter-finals', 'stage.name.quarterFinals'],
  ['Semi-finals', 'stage.name.semiFinals'],
  ['Final', 'stage.name.final'],
  ['3rd Place Final', 'stage.name.thirdPlace'],
  ['Friendly International', 'stage.name.friendly'],
  ['Friendlies', 'stage.name.friendly'],
  ['Club Friendlies', 'stage.name.friendly'],
  ['Championship Round', 'stage.name.championshipRound'],
  ['Relegation Round', 'stage.name.relegationRound'],
  // A season played in two halves, each a group stage of two zones (T-1668).
  ['Apertura', 'stage.name.apertura'],
  ['Clausura', 'stage.name.clausura'],
  // The MLS Cup play-offs, in the league's own names as the adapter writes
  // them in place of the provider's "Round of 32" and "Round of 16" (T-1946).
  ['Wild Card', 'stage.name.wildCard'],
  ['Round One', 'stage.name.roundOne'],
  ['Conference Semifinals', 'stage.name.conferenceSemifinals'],
  ['Conference Finals', 'stage.name.conferenceFinals'],
  ['MLS Cup', 'stage.name.mlsCup'],
  // The FA Cup's rounds (T-2191), as the provider names its qualifying ones
  // and as the editor names the rounds proper (`catalog.mjs --add-stage`),
  // after the FA's own list (thefa.com, "Round dates").
  ['Extra Preliminary Round', 'stage.name.extraPreliminaryRound'],
  ['1st Round Qualifying', 'stage.name.roundQualifying1'],
  ['2nd Round Qualifying', 'stage.name.roundQualifying2'],
  ['3rd Round Qualifying', 'stage.name.roundQualifying3'],
  ['4th Round Qualifying', 'stage.name.roundQualifying4'],
  ['First Round Qualifying', 'stage.name.roundQualifying1'],
  ['Second Round Qualifying', 'stage.name.roundQualifying2'],
  ['Third Round Qualifying', 'stage.name.roundQualifying3'],
  ['Fourth Round Qualifying', 'stage.name.roundQualifying4'],
  ['First Round Proper', 'stage.name.roundProper1'],
  ['Second Round Proper', 'stage.name.roundProper2'],
  ['Third Round Proper', 'stage.name.roundProper3'],
  ['Fourth Round Proper', 'stage.name.roundProper4'],
  ['Fifth Round Proper', 'stage.name.roundProper5'],
  ['Quarter-final', 'stage.name.quarterFinals'],
  ['Quarter-Final', 'stage.name.quarterFinals'],
  ['Quarter-Finals', 'stage.name.quarterFinals'],
  ['Semi-final', 'stage.name.semiFinals'],
  ['Semi-Final', 'stage.name.semiFinals'],
  ['Semi-Finals', 'stage.name.semiFinals'],
]);

/** A count or a round as the provider writes it: no leading zero. */
const N = '([1-9][0-9]{0,2})';
const LEAGUE = /^League ([A-Z])$/;
const GROUP_LETTER = /^Group ([A-Z])$/;
const GROUP_NUMBER = /^Group ([1-9][0-9]?)$/;
/** "<stage> - <n>": the provider's round within a stage. */
const ROUND = new RegExp(`^(.+) - ${N}$`);
/** "<stage> - <named round>": a knockout round of one half ("Apertura - Final", T-1676). */
const PHASE = /^(.+?) - (.+)$/;
/** "Round of 64": a knockout round by the clubs left in it. */
const ROUND_OF = new RegExp(`^Round of ${N}$`);
/** "1st Round", "Round 3", "Matchday 4", "Matchweek 20": a numbered round. */
const ROUND_NUMBER = new RegExp(
  `^(?:${N}(?:st|nd|rd|th) Round|(?:Round|Matchday|Matchweek) ${N})$`,
);
/** "4th Qualifying Round": past the three the catalogue spells out. */
const QUALIFYING_NUMBER = new RegExp(`^${N}(?:st|nd|rd|th) Qualifying Round$`);
/** "1st Round Qualifying Replays": the replays of a round we can name (T-2191). */
const REPLAYS = /^(.+) Replays$/;

type Say = (key: StageKey) => string;

function nameOf(text: string, say: Say, locale: string): string | null {
  const key = NAMES.get(text);
  if (key !== undefined) return say(key);
  const number = (digits: string): string => formatNumber(locale, Number(digits));
  const league = LEAGUE.exec(text);
  if (league?.[1] !== undefined) return fill(say('stage.league'), { letter: league[1] });
  const letter = GROUP_LETTER.exec(text);
  if (letter?.[1] !== undefined) return fill(say('stage.group'), { group: letter[1] });
  const group = GROUP_NUMBER.exec(text);
  if (group?.[1] !== undefined) return fill(say('stage.group'), { group: number(group[1]) });
  const roundOf = ROUND_OF.exec(text);
  if (roundOf?.[1] !== undefined) return fill(say('stage.roundOf'), { count: number(roundOf[1]) });
  const qualifying = QUALIFYING_NUMBER.exec(text);
  if (qualifying?.[1] !== undefined) {
    return fill(say('stage.qualifyingNumber'), { round: number(qualifying[1]) });
  }
  const numbered = ROUND_NUMBER.exec(text);
  const n = numbered?.[1] ?? numbered?.[2];
  if (n !== undefined) return fill(say('stage.roundNumber'), { round: number(n) });
  const replays = REPLAYS.exec(text);
  if (replays?.[1] !== undefined) {
    const stage = nameOf(replays[1], say, locale);
    if (stage !== null) return fill(say('stage.replays'), { stage });
  }
  return null;
}

/**
 * "League A - 1" → «لیگ A، هفته‌ی ۱»; "Regular Season - 12" → «هفته‌ی ۱۲»;
 * "Group Stage" → «مرحله‌ی گروهی»; "Apertura - Round of 16" → «آپرتورا، یک‌هشتم
 * نهایی»; "Something New - 3" → «دور ۳». A text
 * nothing here recognises is `null`: leave the label out, never print it.
 */
export function stageLabel(text: string, say: Say, locale: string): string | null {
  const name = nameOf(text, say, locale);
  if (name !== null) return name;
  const round = ROUND.exec(text);
  if (round?.[1] !== undefined && round[2] !== undefined) {
    const n = formatNumber(locale, Number(round[2]));
    if (round[1] === 'Regular Season') return fill(say('stage.matchday'), { round: n });
    const stage = nameOf(round[1], say, locale);
    if (stage !== null) return fill(say('stage.round'), { stage, round: n });
    // A stage we cannot name: its round number is still ours to say.
    return fill(say('stage.roundNumber'), { round: n });
  }
  // Both halves named, or nothing: a half's knockout round we can name under
  // a stage we cannot would read as the season's own (T-1676).
  const phase = PHASE.exec(text);
  if (phase?.[1] !== undefined && phase[2] !== undefined) {
    const stage = nameOf(phase[1], say, locale);
    const named = nameOf(phase[2], say, locale);
    if (stage !== null && named !== null) return fill(say('stage.phase'), { stage, phase: named });
  }
  return null;
}

/**
 * The labels for a stage and a round, each once (T-1343) and each in the
 * reader's words, the ones we cannot name left out (T-1375).
 */
export function stageAndRoundLabels(
  stage: string | null | undefined,
  round: string | null | undefined,
  say: Say,
  locale: string,
): string[] {
  return stageAndRound(stage, round)
    .map((text) => stageLabel(text, say, locale))
    .filter((label): label is string => label !== null && label !== '');
}

/**
 * The provider's round to show beside a fixture's stage: none when an
 * administrator linked the stage by hand (`source: 'editor'`, T-2008, D-480),
 * whose name is the round's own -- the feed's round would be a second, often
 * different name for it ("Second Round Proper" beside "Round of 128",
 * T-2191). A stage from the feed, or one whose source is not said, keeps it.
 */
export function roundBesideStage(
  stage: { source?: StageSource } | null | undefined,
  round: string | null | undefined,
): string | null {
  if (stage?.source === 'editor') return null;
  return typeof round === 'string' ? round : null;
}

/**
 * The one text naming a fixture's round, for a place that shows a single
 * name (the home page's hero and group headings, the team share card): an
 * editor's stage is the round's name (T-2191, D-480), else the feed's round.
 */
export function roundText(
  stage: { name: string; source?: StageSource } | null | undefined,
  round: string | null | undefined,
): string | null {
  if (stage?.source === 'editor') return stage.name;
  return typeof round === 'string' ? round : null;
}

/**
 * The provider's stage and round to show, each once (T-1343): the stage is
 * left out when the round already names it ("League A" with "League A - 2"
 * is only «لیگ A، هفته‌ی ۲»; "Regular Season" with "Regular Season - 12" is
 * only «هفته‌ی ۱۲»). Raw provider texts in, raw texts out, in reading order;
 * `stageAndRoundLabels` is what a page shows.
 */
export function stageAndRound(
  stage: string | null | undefined,
  round: string | null | undefined,
): string[] {
  const s = typeof stage === 'string' && stage !== '' ? stage : null;
  const r = typeof round === 'string' && round !== '' ? round : null;
  if (s !== null && r !== null && (r === s || r.startsWith(`${s} - `))) return [r];
  return [s, r].filter((text): text is string => text !== null);
}
