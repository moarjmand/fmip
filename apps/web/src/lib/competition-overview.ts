import type {
  AccuracyMetrics,
  AccuracyPoint,
  CompetitionPage,
  CompetitionTable,
  CoverageState,
  PublicModelAccuracyResponse,
  SeasonFixture,
  SeasonSummary,
  TableCount,
} from '@fmip/contracts';
import { ACCURACY_MINIMUM_MATCHES, TABLE_COUNTS } from '@fmip/contracts';
import { formatNumber, intlLocale } from '@/i18n/format';
import { competitionQuery, stageNames } from '@/lib/competition';
import { roundBesideStage } from '@/lib/stage-label';
import { awaitingUpdate } from '@/lib/live';

/**
 * The Hybrid competition page's pure helpers (T-1385, D-203): which tab the
 * URL opens, the links that keep the season, the round the Overview calls
 * "this matchweek", fixtures grouped by round, and the league's figures
 * counted from its stored results. Nothing here asks the API.
 */

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * The page's sections, in the order the tab bar shows them (T-1498, D-274):
 * the Stadiomind canvas's six. Fixtures and results are one Matches tab.
 */
export const COMPETITION_TABS = [
  'overview',
  'table',
  'matches',
  'players',
  'model',
  'news',
] as const;
export type CompetitionTab = (typeof COMPETITION_TABS)[number];

/**
 * The Hybrid page's tab addresses (T-1385), kept working: a shared link to
 * `?tab=fixtures` or `?tab=results` opens Matches, `?tab=stats` the Overview,
 * whose coverage module it held.
 */
const RETIRED_TABS: Record<string, CompetitionTab> = {
  fixtures: 'matches',
  results: 'matches',
  stats: 'overview',
};

/** `?tab=`: one of the page's sections; anything else (or nothing) is the Overview. */
export function readTabParam(params: SearchParams): CompetitionTab {
  const raw = (Array.isArray(params.tab) ? params.tab[0] : params.tab) ?? '';
  if ((COMPETITION_TABS as readonly string[]).includes(raw)) return raw as CompetitionTab;
  return RETIRED_TABS[raw] ?? 'overview';
}

/**
 * Whether the season has a table to show (T-1385). A league always has one
 * to speak of, rows or a "not supplied" sentence; a season with a group
 * stage has its groups; a cup played only in knockout rounds (a domestic
 * cup) has none, and the page says so instead of drawing an empty grid.
 */
export function hasTable(
  page: Pick<CompetitionPage, 'table' | 'group_tables'> & {
    competition: Pick<CompetitionPage['competition'], 'kind'>;
  },
): boolean {
  if (page.group_tables !== null) return true;
  if ((page.table.data ?? []).length > 0) return true;
  return page.competition.kind === 'league';
}

/**
 * The tabs this season has: the Table tab only when there is a table or a
 * knockout bracket to put in it (a domestic cup has neither).
 */
export function availableTabs(
  page: Pick<CompetitionPage, 'table' | 'group_tables' | 'bracket'> & {
    competition: Pick<CompetitionPage['competition'], 'kind'>;
  },
): CompetitionTab[] {
  const table = hasTable(page) || page.bracket !== null;
  return COMPETITION_TABS.filter((tab) => tab !== 'table' || table);
}

/** One tab's address, keeping the season and the scorers' floor; the Overview needs no `tab`. */
export function tabHref(
  locale: string,
  competitionId: string,
  season: Pick<SeasonSummary, 'id' | 'is_current'>,
  tab: CompetitionTab,
  minMinutes: number | null = null,
): string {
  const base = `/${locale}/competition/${encodeURIComponent(competitionId)}`;
  const query = new URLSearchParams(
    competitionQuery(season.is_current ? null : season.id, minMinutes).replace(/^\?/, ''),
  );
  if (tab !== 'overview') query.set('tab', tab);
  const text = query.toString();
  return text === '' ? base : `${base}?${text}`;
}

/** At most this many matches of a round on the Overview; the Fixtures tab has them all. */
export const MATCHWEEK_LIMIT = 12;

export interface Matchweek {
  /** The round in the reader's words, or null when we cannot name it (D-193). */
  label: string | null;
  /** `next`: the round being played or about to be; `latest`: the season's last round played. */
  state: 'next' | 'latest';
  /** The round's matches by kick-off, at most `MATCHWEEK_LIMIT`. */
  fixtures: SeasonFixture[];
  /** Matches the round has beyond the ones shown. */
  more: number;
}

const byKickoff = (a: SeasonFixture, b: SeasonFixture): number =>
  a.kickoff_at === b.kickoff_at ? a.id.localeCompare(b.id) : a.kickoff_at < b.kickoff_at ? -1 : 1;

const sameRound = (a: SeasonFixture, b: SeasonFixture): boolean =>
  a.round === b.round && (a.stage?.id ?? null) === (b.stage?.id ?? null);

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The round the Overview shows (T-1385): the one a live match belongs to,
 * the page's own round first when two are being played (D-640 point 5), else the next scheduled match's, with every match of that round played or
 * not; when the season has nothing left to play, its last round. A
 * catch-up match of a round the season has moved past names its round only
 * when nothing else is to come (T-2053, as `defaultRound`). A match
 * whose round is not stored brings the week of matches from it instead,
 * unnamed. A postponed match from an old round does not set the round.
 * Null when the season has no match at all.
 */
export function currentMatchweek(
  locale: string,
  page: Pick<CompetitionPage, 'results' | 'fixtures'>,
): Matchweek | null {
  // A catch-up match of a round the season has moved past (T-2053) does not
  // name the round while another round has a match to come. Only numbered
  // rounds are ever moved past, and those are grouped by their names, so the
  // zone the rounds are built in does not change the answer (review 2026-12-08, minor 4).
  const rounds = seasonRounds(locale, page, 'UTC');
  const past = new Set([...movedPast(rounds)].flatMap((r) => r.fixtures));
  const live = (f: SeasonFixture): boolean => f.status === 'live';
  const anchor =
    defaultRound(rounds)?.fixtures.find(live) ??
    page.fixtures.find(live) ??
    page.fixtures.find((f) => toCome(f) && !past.has(f)) ??
    page.fixtures.find((f) => toCome(f)) ??
    page.results[0];
  if (anchor === undefined) return null;
  const state = page.fixtures.includes(anchor) ? 'next' : 'latest';
  const all = [...page.results, ...page.fixtures].sort(byKickoff);
  let round: SeasonFixture[];
  if (anchor.round !== null) {
    round = all.filter((f) => sameRound(f, anchor));
  } else {
    const at = Date.parse(anchor.kickoff_at);
    round = all.filter((f) => {
      const t = Date.parse(f.kickoff_at);
      return state === 'next' ? t >= at && t - at < WEEK_MS : t <= at && at - t < WEEK_MS;
    });
  }
  const labels = stageNames(
    locale,
    anchor.stage?.name,
    roundBesideStage(anchor.stage, anchor.round),
  );
  return {
    label: anchor.round === null || labels.length === 0 ? null : labels.join(' · '),
    state,
    fixtures: round.slice(0, MATCHWEEK_LIMIT),
    more: Math.max(0, round.length - MATCHWEEK_LIMIT),
  };
}

export interface LeagueNumbers {
  coverage: CoverageState;
  /** Finished matches with a score: what every figure is counted over. */
  counted: number;
  /** Finished matches stored without a score, left out of every figure. */
  unscored: number;
  /**
   * Finished qualifying matches, before the season's main competition (the
   * API's `qualifying`), left out of every figure and named (T-1394, D-209).
   */
  qualifying: number;
  goals: number;
  homeWins: number;
  draws: number;
  goalless: number;
}

/**
 * The season in figures (T-1385), counted from the stored results alone:
 * goals per match, home wins, draws and goalless draws. A finished match
 * with no score is left out and counted, so the figures say what they are
 * over (`limited`); no result with a score is `not_supplied`, never a row
 * of noughts.
 *
 * A cup's figures are its main competition's (T-1394, D-209): a qualifying
 * match is left out and counted apart, so "108 results" is not 18 of the
 * Champions League and 90 of its qualifying rounds read as one season.
 */
export function leagueNumbers(results: readonly SeasonFixture[]): LeagueNumbers {
  let counted = 0;
  let unscored = 0;
  let qualifying = 0;
  let goals = 0;
  let homeWins = 0;
  let draws = 0;
  let goalless = 0;
  for (const f of results) {
    if (f.status !== 'finished') continue;
    if (f.qualifying === true) {
      qualifying += 1;
      continue;
    }
    if (f.score === null) {
      unscored += 1;
      continue;
    }
    counted += 1;
    goals += f.score.home + f.score.away;
    if (f.score.home > f.score.away) homeWins += 1;
    if (f.score.home === f.score.away) {
      draws += 1;
      if (f.score.home === 0) goalless += 1;
    }
  }
  const coverage: CoverageState =
    counted === 0 ? 'not_supplied' : unscored > 0 ? 'limited' : 'available';
  return { coverage, counted, unscored, qualifying, goals, homeWins, draws, goalless };
}

/** The season's matches of its main competition: what the band counts as played (D-209). */
export function mainResults<T extends Pick<SeasonFixture, 'qualifying'>>(
  results: readonly T[],
): T[] {
  return results.filter((f) => f.qualifying !== true);
}

/** A share as a whole percentage in the locale's digits: "37%", «۳۷٪». */
export function sharePercent(locale: string, part: number, whole: number): string {
  if (whole === 0) return formatNumber(locale, 0);
  return new Intl.NumberFormat(intlLocale(locale), {
    style: 'percent',
    maximumFractionDigits: 0,
  }).format(part / whole);
}

/** Goals per match to two decimals, in the locale's digits: "1.75", «۱٫۷۵». */
export function perMatch(locale: string, total: number, matches: number): string {
  return new Intl.NumberFormat(intlLocale(locale), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(matches === 0 ? 0 : total / matches);
}

/**
 * A season label ("2026/27", "2026") in the locale's digits (D-193: Persian
 * digits everywhere on `/fa`). The label is ours (the season's own), so only
 * its digits change.
 */
export function seasonDigits(locale: string, label: string): string {
  return label.replace(/\d+/g, (digits) =>
    // Keep a leading zero ("2026/07") and never group a year ("2,026").
    digits
      .split('')
      .map((d) => formatNumber(locale, Number(d)))
      .join(''),
  );
}

/** The teams on the season's table, or null when it has no rows to count. */
export function clubCount(page: Pick<CompetitionPage, 'table'>): number | null {
  const rows = page.table.data ?? [];
  return rows.length === 0 ? null : rows.length;
}

// ---------------------------------------------------------------------------
// The day's matches (T-1498)
// ---------------------------------------------------------------------------

/** A calendar day in the reader's zone, `YYYY-MM-DD`. */
export function dayKey(iso: string, timeZone: string): string {
  // en-CA writes the ISO order; the digits are Latin whatever the page's locale.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

export interface MatchDay {
  /** `YYYY-MM-DD` in the reader's zone. */
  day: string;
  /** That day's matches by kick-off, played, playing or to come. */
  fixtures: SeasonFixture[];
}

/**
 * A scheduled match still to come: not one the API says is awaiting an update
 * (T-1710, D-343: still scheduled over three hours after its kick-off). Such a
 * match does not make its day "the next match day" or its round the one the
 * page opens on: it is late news, not the plan. The rule is the API's; the
 * page reads its word and keeps no clock of its own (it kept six hours before).
 */
function toCome(f: SeasonFixture): boolean {
  return f.status === 'scheduled' && !awaitingUpdate(f);
}

/**
 * Being played or still to come (T-1710, D-343): the only matches the page
 * asks the model about and draws its bar on. A postponed, cancelled or
 * abandoned match, or one awaiting an update, is neither: it keeps its
 * status on its row and no model slot (code review, 2026-11-07).
 */
/**
 * A match that will not be played: cancelled, abandoned or awarded (settled,
 * as the season outlook reads them). Never counted as upcoming (T-2035).
 */
export function settledUnplayed(f: Pick<SeasonFixture, 'status'>): boolean {
  return f.status === 'cancelled' || f.status === 'abandoned' || f.status === 'awarded';
}

/**
 * Counted on the Matches tab's Upcoming switch (T-2035, T-2073): a match not
 * settled unplayed and not postponed. A postponed match has no date to be
 * played on, so it is not "scheduled to be played", as the empty view's
 * sentence reads; it stays in the rounds menu with its status. A suspended
 * match is still counted: it resumes.
 */
export function countedUpcoming(f: Pick<SeasonFixture, 'status'>): boolean {
  return !settledUnplayed(f) && f.status !== 'postponed';
}

export function stillToCome(f: Pick<SeasonFixture, 'status' | 'freshness'>): boolean {
  return f.status === 'live' || (f.status === 'scheduled' && !awaitingUpdate(f));
}

function sameDay(
  page: Pick<CompetitionPage, 'results' | 'fixtures'>,
  day: string,
  timeZone: string,
): SeasonFixture[] {
  return [...page.fixtures, ...page.results]
    .filter((f) => dayKey(f.kickoff_at, timeZone) === day)
    .sort(byKickoff);
}

/**
 * The Overview's day of matches (T-1498): the day, in the reader's zone, of
 * the first match being played or still to come, with every match of the
 * competition that day, finished ones included. Null when the season has
 * nothing left to play: the page says so rather than showing an old day.
 */
export function nextMatchDay(
  page: Pick<CompetitionPage, 'results' | 'fixtures'>,
  timeZone: string,
): MatchDay | null {
  const first = [...page.fixtures]
    .filter((f) => f.status === 'live' || toCome(f))
    .sort(byKickoff)[0];
  if (first === undefined) return null;
  const day = dayKey(first.kickoff_at, timeZone);
  return { day, fixtures: sameDay(page, day, timeZone) };
}

/**
 * The latest day with a result before `before` (the Overview's match day,
 * whose own results it already shows), in the reader's zone; null with none.
 */
export function lastResultDay(
  page: Pick<CompetitionPage, 'results' | 'fixtures'>,
  timeZone: string,
  before: string | null,
): MatchDay | null {
  const days = page.results
    .filter((f) => f.status === 'finished')
    .map((f) => dayKey(f.kickoff_at, timeZone))
    .filter((d) => before === null || d < before)
    .sort();
  const day = days[days.length - 1];
  if (day === undefined) return null;
  return {
    day,
    fixtures: sameDay(page, day, timeZone).filter((f) => f.status === 'finished'),
  };
}

// ---------------------------------------------------------------------------
// The season round by round (T-1636, D-298)
// ---------------------------------------------------------------------------

export interface SeasonRound {
  /**
   * Its place in the season's order of rounds, from 1: the page's `round`
   * parameter, so a round can be linked ("?round=9").
   */
  number: number;
  /** The stage and round in the reader's words; null when we cannot name it (D-193). */
  label: string | null;
  /** Its first and last kick-off: the dates that stand in for a label we do not have. */
  first: string;
  last: string;
  /** Every match of it, played, playing or to come, by kick-off. */
  fixtures: SeasonFixture[];
  /**
   * True when this is one week of a provider round too large to show at once
   * (`ROUND_SPLIT_AT`, T-2073): its title names the round and the week's dates.
   */
  week?: true;
}

/**
 * A provider round holding more matches than this is shown a week at a time
 * (T-2073): Friendlies 2026 arrive as one round of 390 matches. No round of a
 * league or cup we hold comes near it (a Champions League matchday is 18, a
 * 48-team World Cup group matchday 24).
 */
export const ROUND_SPLIT_AT = 60;

/** The Monday of the week a day (YYYY-MM-DD) falls in. */
function weekOf(day: string): string {
  const at = new Date(`${day}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() - ((at.getUTCDay() + 6) % 7));
  return at.toISOString().slice(0, 10);
}

/** A round too large to show at once, as its weeks in the reader's zone (T-2073). */
function byWeek(fixtures: SeasonFixture[], timeZone: string): SeasonFixture[][] {
  if (fixtures.length <= ROUND_SPLIT_AT) return [fixtures];
  const weeks = new Map<string, SeasonFixture[]>();
  for (const f of fixtures) {
    const key = weekOf(dayKey(f.kickoff_at, timeZone));
    const week = weeks.get(key);
    if (week === undefined) weeks.set(key, [f]);
    else week.push(f);
  }
  return [...weeks.values()];
}

/**
 * The season's rounds, in the order they are played (T-1636): every match
 * stored for the season, results and fixtures alike, grouped by the round
 * the provider gives it within its stage (T-1391), each round once, ordered
 * by its first kick-off. A cup's two legs share their round; a group stage's
 * matchday is one round across its groups; a qualifying round is its own. A
 * match stored without a round is grouped by its day in the reader's zone
 * instead, so nothing is left out and nothing is guessed. A match moved to
 * another date stays in its round. The numbered rounds of one stage ("Regular
 * Season - 7") keep their numbers' order among the places they hold (T-2053):
 * a matchweek played weeks late is still listed after the one before it. A
 * round of more than `ROUND_SPLIT_AT` matches is listed a week at a time
 * (Monday to Sunday in the reader's zone, T-2073), each week its own round.
 */
export function seasonRounds(
  locale: string,
  page: Pick<CompetitionPage, 'results' | 'fixtures'>,
  timeZone: string,
): SeasonRound[] {
  const groups = new Map<string, SeasonFixture[]>();
  for (const f of [...page.results, ...page.fixtures].sort(byKickoff)) {
    const key =
      f.round === null
        ? `day|${dayKey(f.kickoff_at, timeZone)}`
        : `round|${f.stage?.id ?? ''}|${f.round}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [f]);
    else group.push(f);
  }
  // A Map keeps the order its keys arrived in: each round's first kick-off.
  return inNumberOrder([...groups.values()])
    .flatMap((fixtures) => {
      const weeks = byWeek(fixtures, timeZone);
      return weeks.map((part) => ({ part, week: weeks.length > 1 }));
    })
    .map(({ part: fixtures, week }, index) => {
      const anchor = fixtures[0]!;
      const labels =
        anchor.round === null
          ? []
          : stageNames(locale, anchor.stage?.name, roundBesideStage(anchor.stage, anchor.round));
      return {
        number: index + 1,
        label: labels.length === 0 ? null : labels.join(' · '),
        first: anchor.kickoff_at,
        last: fixtures[fixtures.length - 1]!.kickoff_at,
        fixtures,
        ...(week ? { week: true as const } : {}),
      };
    });
}

/** "Regular Season - 7": the words before the number, and the number. */
/**
 * A numbered round, as the providers write it: "Regular Season - 7",
 * "Championship Round - 3" (API-Football), "Matchday 11" (football-data.org),
 * "Matchweek 11", "Round 11". "Round of 16" and "Last 16" are not numbered
 * rounds: their number is how many clubs are left.
 */
const NUMBERED_ROUND = [
  /^(.*\S)\s+-\s+(\d+)$/,
  /^(matchday|match day|matchweek|gameweek|week|round)\s+(\d+)$/i,
] as const;

/** A round's family and number: one stage, the same words before the number. */
function numbered(f: SeasonFixture): { family: string; number: number } | null {
  if (f.round === null) return null;
  for (const re of NUMBERED_ROUND) {
    const m = re.exec(f.round.trim());
    if (m !== null) {
      return { family: `${f.stage?.id ?? ''}|${m[1]!.toLowerCase()}`, number: Number(m[2]) };
    }
  }
  return null;
}

/**
 * The season's groups of matches with the numbered rounds of each stage in
 * their numbers' order (T-2053). Each family (one stage, the same words
 * before the number) keeps the places its rounds hold in kick-off order and
 * is sorted by number within them, so a cup's rounds, other stages and
 * matches without a round stay where their first kick-off puts them. UAE Pro
 * League 2026/27: Matchweek 7, whose one played match was on 28 November and
 * the rest in late December, is listed seventh, not after Matchweek 9.
 */
function inNumberOrder(groups: SeasonFixture[][]): SeasonFixture[][] {
  const families = new Map<string, { at: number[]; number: number[] }>();
  groups.forEach((fixtures, at) => {
    const n = numbered(fixtures[0]!);
    if (n === null) return;
    const family = families.get(n.family) ?? { at: [], number: [] };
    family.at.push(at);
    family.number.push(n.number);
    families.set(n.family, family);
  });
  const out = [...groups];
  for (const { at, number } of families.values()) {
    const order = at.map((_, i) => i).sort((a, b) => number[a]! - number[b]! || at[a]! - at[b]!);
    order.forEach((from, i) => {
      out[at[i]!] = groups[at[from]!]!;
    });
  }
  return out;
}

/**
 * The rounds the season has moved past while they still have a match to come
 * (T-2053): a round with a match still to come, after which, in the season's
 * order, a round is complete (a result, and nothing being played or to
 * come). Its matches still to play are catch-up matches: the rest of its
 * round was played weeks ago. Persian Gulf Pro League 2026/27 on 8 December:
 * Matchweek 11 was played on 30 and 31 October but for three matches moved
 * to 12-14 December, and Matchweeks 12 to 15 have been played since. A
 * round with a match brought forward, the rest of it to come, is not
 * complete, so it never pushes the round before it into the past. Nor is a
 * round of which only a match or two is stored, or played with the rest
 * postponed: complete is at least half as many results as the stage's rounds
 * commonly have matches, their median (D-640 point 4).
 *
 * Only a later round of the same family counts (review rev-2026-12-07-09):
 * the same stage and the same words before the number, so a split league's
 * "Relegation Round - 1", played out on Saturday, never moves "Championship
 * Round - 1", with a match on Sunday, into the past. A round that is not
 * numbered (a cup's "Round of 16", a day of matches stored without a round)
 * is never moved past: the season's order alone cannot say it was left
 * behind, and this keeps the rule free of the reader's time zone.
 */
function movedPast(rounds: readonly SeasonRound[]): Set<SeasonRound> {
  const past = new Set<SeasonRound>();
  const completeLater = new Set<string>();
  const sizes = new Map<string, number[]>();
  for (const round of rounds) {
    const family = numbered(round.fixtures[0]!)?.family;
    if (family === undefined) continue;
    sizes.set(family, [...(sizes.get(family) ?? []), round.fixtures.length]);
  }
  // The median, so that one unusually large round does not raise the bar for the rest.
  const usual = (family: string): number => {
    const sorted = [...sizes.get(family)!].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)]!;
  };
  for (let i = rounds.length - 1; i >= 0; i -= 1) {
    const round = rounds[i]!;
    const n = numbered(round.fixtures[0]!);
    if (n === null) continue;
    const open = round.fixtures.some((f) => f.status === 'live' || toCome(f));
    if (open && completeLater.has(n.family)) past.add(round);
    const results = round.fixtures.filter((f) => f.status === 'finished').length;
    if (!open && results * 2 >= usual(n.family)) completeLater.add(n.family);
  }
  return past;
}

/**
 * The round the page opens on (T-1636), as the season's figures name it: the
 * one a match is being played in, a round not moved past before one that is
 * (D-640 point 5); else the one whose match comes next (a
 * match marked to come hours after its kick-off is late news, not the plan,
 * as for the next match day); else the last round with a result. A round of
 * postponed matches alone never sets it. A round the season has moved past
 * (`movedPast`, T-2053) sets it only when no other round has a match to
 * come: its catch-up matches are in its own round, not the current one.
 * Null for a season with no match.
 */
export function defaultRound(rounds: readonly SeasonRound[]): SeasonRound | null {
  const past = movedPast(rounds);
  const playing = rounds.filter((r) => r.fixtures.some((f) => f.status === 'live'));
  const live = playing.find((r) => !past.has(r)) ?? playing[0];
  if (live !== undefined) return live;
  let next: { round: SeasonRound; at: number } | null = null;
  let catchUp: { round: SeasonRound; at: number } | null = null;
  let played: { round: SeasonRound; at: number } | null = null;
  for (const round of rounds) {
    for (const f of round.fixtures) {
      const at = Date.parse(f.kickoff_at);
      if (toCome(f)) {
        if (past.has(round)) {
          if (catchUp === null || at < catchUp.at) catchUp = { round, at };
        } else if (next === null || at < next.at) next = { round, at };
      }
      if (f.status === 'finished' && (played === null || at > played.at)) played = { round, at };
    }
  }
  return next?.round ?? catchUp?.round ?? played?.round ?? rounds[0] ?? null;
}

/**
 * The matches put off from rounds the season has moved past that are played
 * before the page's own round goes on (T-2393, D-640; qa-2026-12-28-01): the
 * page opens on that round (`defaultRound`), so without them it says nothing
 * of a match tomorrow. Being played or still to come, by kick-off, each with
 * its round. "Before" is before the first match still to come of the rounds
 * the season has not moved past; with none of those left, every one of them.
 * The round shown (`shown`) lists its own, so it is left out.
 */
export interface CatchUpMatch {
  round: SeasonRound;
  fixture: SeasonFixture;
}

export function catchUpMatches(
  rounds: readonly SeasonRound[],
  shown: SeasonRound | null,
): CatchUpMatch[] {
  const past = movedPast(rounds);
  const ahead = rounds
    .filter((r) => !past.has(r))
    .flatMap((r) => r.fixtures.filter(toCome).map((f) => Date.parse(f.kickoff_at)));
  const until = ahead.length === 0 ? Infinity : Math.min(...ahead);
  return [...past]
    .filter((r) => r !== shown)
    .flatMap((round) =>
      round.fixtures
        .filter((f) => f.status === 'live' || (toCome(f) && Date.parse(f.kickoff_at) < until))
        .map((fixture) => ({ round, fixture })),
    )
    .sort((a, b) => byKickoff(a.fixture, b.fixture));
}

/**
 * The catch-up matches a tab shows over its round (D-640): on the Overview and
 * on the Matches tab's Upcoming, and only beside the round the page opens on.
 * Another round the reader picked stands alone, and results have none.
 */
export function catchUpsOver(
  tab: CompetitionTab,
  rounds: readonly SeasonRound[],
  round: SeasonRound | null,
  list: MatchList | null,
): CatchUpMatch[] {
  const opening = defaultRound(rounds);
  if (tab === 'overview') return round === opening ? catchUpMatches(rounds, round) : [];
  if (list === null || list.view !== 'upcoming' || list.round !== opening) return [];
  return catchUpMatches(rounds, list.round);
}

/** One heading of the card of catch-up matches: a day and a round (T-2393). */
export interface CatchUpGroup {
  day: string;
  round: SeasonRound;
  fixtures: SeasonFixture[];
}

/** The catch-up matches under a heading for each day and round, in the order they are played. */
export function catchUpGroups(matches: readonly CatchUpMatch[], timeZone: string): CatchUpGroup[] {
  const groups: CatchUpGroup[] = [];
  for (const { round, fixture } of matches) {
    const day = dayKey(fixture.kickoff_at, timeZone);
    const group = groups.find((g) => g.day === day && g.round === round);
    if (group === undefined) groups.push({ day, round, fixtures: [fixture] });
    else group.fixtures.push(fixture);
  }
  return groups;
}

/**
 * The day the latest results card counts back from (T-1636): the first day
 * of the round the page opens on, while that round still has a match to
 * play, so the card shows the day before it rather than what the round
 * already lists. A season with nothing left to play counts from the next
 * match day as before (none), so its card shows its last results and never
 * says there are none when there are (rule 3).
 *
 * A round the season has moved past (`movedPast`, T-2053), opened for a
 * catch-up match being played or because only catch-ups are left, counts
 * from the day of its first match being played or to come instead of its
 * first kick-off, so the card shows the season's latest results, not those
 * before the round's own weeks-old start (review rev-2026-12-07-10). Pass
 * the season's `rounds` for that; without them the round is taken as current.
 */
export function resultsBefore(
  opening: SeasonRound | null,
  page: Pick<CompetitionPage, 'results' | 'fixtures'>,
  timeZone: string,
  rounds: readonly SeasonRound[] = [],
): string | null {
  if (opening !== null && opening.fixtures.some((f) => f.status !== 'finished')) {
    if (movedPast(rounds).has(opening)) {
      const open = opening.fixtures.find((f) => f.status === 'live' || toCome(f));
      if (open !== undefined) return dayKey(open.kickoff_at, timeZone);
    }
    return dayKey(opening.first, timeZone);
  }
  return nextMatchDay(page, timeZone)?.day ?? null;
}

// ---------------------------------------------------------------------------
// What comes next when nothing is near (T-2009, readiness 846499ba)
// ---------------------------------------------------------------------------

/** How far ahead the Overview's round counts as "soon": two weeks. */
export const OUTLOOK_HORIZON_DAYS = 14;

/**
 * What the Overview says of the season's next match when none is near
 * (T-2009). `soon`: a match is live or one is to come within
 * `OUTLOOK_HORIZON_DAYS`, and the round card already shows it, so nothing is
 * added. `next`: the first match still to come is further away, at `at`.
 * `finished`: nothing is left to come, the season has a result, no match of
 * it is pending, and its dates are over (or it is not the current season).
 * `none`: nothing is to come, but the season is not over by its dates (a cup
 * between rounds before a draw) or a match of it is pending (postponed or
 * suspended with no new date, or awaiting an update): no match is scheduled,
 * and the season is never called over while a match is pending (rule 3);
 * `postponed`, `suspended` and `awaiting` count the pending matches by
 * kind, each said beside it as the reason. Null for a
 * season with no match stored, whose card already says so. Only stored
 * kick-offs are read; a date is never made up.
 */
export type SeasonOutlook =
  | { state: 'soon' }
  | { state: 'next'; at: string }
  | { state: 'none'; postponed: number; suspended: number; awaiting: number }
  | { state: 'finished' };

export function seasonOutlook(
  page: Pick<CompetitionPage, 'season' | 'results' | 'fixtures'>,
  now: number,
): SeasonOutlook | null {
  if (page.results.length === 0 && page.fixtures.length === 0) return null;
  if (page.fixtures.some((f) => f.status === 'live')) return { state: 'soon' };
  const first = page.fixtures.filter(toCome).sort(byKickoff)[0];
  if (first !== undefined) {
    const horizon = now + OUTLOOK_HORIZON_DAYS * 24 * 60 * 60 * 1000;
    return Date.parse(first.kickoff_at) <= horizon
      ? { state: 'soon' }
      : { state: 'next', at: first.kickoff_at };
  }
  const played = page.results.some((f) => f.status === 'finished');
  // Not settled yet: postponed or suspended, or still scheduled past its
  // kick-off with no word (awaiting an update). Cancelled, abandoned and
  // awarded matches are settled.
  const pending = page.fixtures.filter(
    (f) => f.status === 'postponed' || f.status === 'suspended' || f.status === 'scheduled',
  );
  const count = (status: SeasonFixture['status']) =>
    pending.filter((f) => f.status === status).length;
  // The season's last day is over in every zone once its UTC day has ended.
  const over = Date.parse(`${page.season.end_date.slice(0, 10)}T23:59:59.999Z`) < now;
  return played && pending.length === 0 && (over || !page.season.is_current)
    ? { state: 'finished' }
    : {
        state: 'none',
        postponed: count('postponed'),
        suspended: count('suspended'),
        // Still scheduled, past its kick-off with no word from the feed.
        awaiting: count('scheduled'),
      };
}

/** `?round=`: a round's number in this season; anything else (or nothing) is the page's own. */
export function readRoundParam(params: SearchParams, count: number): number | null {
  const raw = (Array.isArray(params.round) ? params.round[0] : params.round) ?? '';
  if (!/^[1-9][0-9]{0,3}$/.test(raw)) return null;
  const n = Number(raw);
  return n <= count ? n : null;
}

/**
 * A round's address on the Overview, keeping the season, and opening at the
 * card (`#match-day`) when the page is loaded from it; inside the page the
 * picker's links keep the scroll where it is.
 */
export function roundHref(
  locale: string,
  competitionId: string,
  season: Pick<SeasonSummary, 'id' | 'is_current'>,
  round: number,
): string {
  const base = tabHref(locale, competitionId, season, 'overview');
  return `${base}${base.includes('?') ? '&' : '?'}round=${round}#match-day`;
}

// ---------------------------------------------------------------------------
// The Matches tab, one round at a time (T-1762, D-378)
// ---------------------------------------------------------------------------

/** The Matches tab's two lists: what is still to be played, and what has been. */
export const MATCH_VIEWS = ['upcoming', 'results'] as const;
export type MatchView = (typeof MATCH_VIEWS)[number];

/**
 * `?view=`: `results`, or anything else is `upcoming`; with no view, the
 * Hybrid page's old `?tab=results` (`RETIRED_TABS`) opens Results.
 */
export function readViewParam(params: SearchParams): MatchView {
  const first = (value: string | string[] | undefined) =>
    (Array.isArray(value) ? value[0] : value) ?? '';
  const raw = first(params.view);
  if (raw === '') return first(params.tab) === 'results' ? 'results' : 'upcoming';
  return raw === 'results' ? 'results' : 'upcoming';
}

/**
 * A list of the Matches tab: the season's rounds that hold a match of this
 * view, and the round it shows. A round belongs to Upcoming while one of its
 * matches is not in the season's results (to come, live, postponed), and to
 * Results once one of them is: a half-played round is in both, each list
 * holding only its own matches. `number` stays the season's own (the
 * Overview's `?round=`), so a round has one address on both tabs.
 */
export interface MatchList {
  view: MatchView;
  /** The rounds the picker lists and steps through, in the season's order. */
  rounds: SeasonRound[];
  /** The round shown, one of `rounds`; null when the view holds none. */
  round: SeasonRound | null;
  /** The shown round's matches that belong to this view, by kick-off. */
  fixtures: SeasonFixture[];
}

/**
 * The Matches tab's list (T-1762, D-378). Upcoming opens at the round the
 * Overview opens on (`defaultRound`: the live round, else the next match's)
 * when it still has a match to play, else at the view's first round with
 * one; a round holding only postponed, cancelled or abandoned matches, or
 * ones awaiting an update, never sets it (code review, 2026-11-07: one such
 * match left at the season's end opened Upcoming on its old round), so with
 * nothing else to come Upcoming shows no round, its picker still listing
 * those. Results at the round of the latest result. `asked` (`?round=`) wins
 * when it names a round of this view; a round the view does not hold falls
 * back to its own.
 */
export function matchList(
  view: MatchView,
  rounds: readonly SeasonRound[],
  page: Pick<CompetitionPage, 'results'>,
  asked: number | null,
): MatchList {
  const played = new Set(page.results.map((f) => f.id));
  const mine = (f: SeasonFixture): boolean => (view === 'results') === played.has(f.id);
  const listed = rounds.filter((r) => r.fixtures.some(mine));
  let round: SeasonRound | null = listed.find((r) => r.number === asked) ?? null;
  if (round === null && view === 'upcoming') {
    const opening = defaultRound(rounds);
    const playable = listed.filter((r) => r.fixtures.some((f) => mine(f) && stillToCome(f)));
    round = playable.find((r) => r === opening) ?? playable[0] ?? null;
  }
  if (round === null && view === 'results') {
    let latest: { round: SeasonRound; at: string } | null = null;
    for (const r of listed) {
      for (const f of r.fixtures) {
        if (played.has(f.id) && (latest === null || f.kickoff_at > latest.at)) {
          latest = { round: r, at: f.kickoff_at };
        }
      }
    }
    round = latest?.round ?? null;
  }
  return {
    view,
    rounds: listed,
    round,
    fixtures: round === null ? [] : round.fixtures.filter(mine),
  };
}

/**
 * A list's address on the Matches tab, keeping the season:
 * `?tab=matches&view=upcoming|results`, and `&round=<n>` for one round (no
 * round: the view opens on its own).
 */
export function matchesHref(
  locale: string,
  competitionId: string,
  season: Pick<SeasonSummary, 'id' | 'is_current'>,
  view: MatchView,
  round: number | null = null,
): string {
  const base = tabHref(locale, competitionId, season, 'matches');
  const tail = round === null ? `view=${view}` : `view=${view}&round=${round}`;
  return `${base}${base.includes('?') ? '&' : '?'}${tail}`;
}

/** `?table=` on the Table tab (T-2421): home, away or the last five; anything else is the whole table. */
export function readTableParam(params: SearchParams): TableCount {
  const raw = Array.isArray(params.table) ? params.table[0] : params.table;
  return TABLE_COUNTS.find((counts) => counts === raw) ?? 'all';
}

/** One of the Table tab's tables, keeping the season; the whole table needs no `table`. */
export function tableHref(
  locale: string,
  competitionId: string,
  season: Pick<SeasonSummary, 'id' | 'is_current'>,
  counts: TableCount,
): string {
  const base = tabHref(locale, competitionId, season, 'table');
  return counts === 'all' ? base : `${base}&table=${counts}`;
}

/**
 * Whether the season has part tables to switch to: a league with one table and
 * a result in it. A league of groups or conferences has several tables, and a
 * cup's league phase is eight matches with bands of their own.
 */
export function hasPartTables(
  page: Pick<CompetitionPage, 'table' | 'group_tables' | 'conference_tables'> & {
    competition: Pick<CompetitionPage['competition'], 'kind'>;
  },
): boolean {
  return (
    page.competition.kind === 'league' &&
    page.group_tables === null &&
    page.conference_tables === null &&
    (page.table.data ?? []).some((row) => row.played > 0)
  );
}

/**
 * The part table that was asked for, of the season on the page, or null. An API
 * that does not know `counts` answers with the whole table, which is never
 * shown under a part table's name (rule 3).
 */
export function partTableOf(
  answer: CompetitionTable | null,
  counts: TableCount,
  seasonId: string,
): CompetitionTable['table'] | null {
  if (answer === null || answer.counts !== counts || answer.season.id !== seasonId) return null;
  return answer.table;
}

/** A knockout round's chip on the Table tab (T-1763): `?tab=table&stage=<key>#bracket`, keeping the season. */
export function stageHref(
  locale: string,
  competitionId: string,
  season: Pick<SeasonSummary, 'id' | 'is_current'>,
  stage: string,
): string {
  const base = tabHref(locale, competitionId, season, 'table');
  return `${base}${base.includes('?') ? '&' : '?'}stage=${encodeURIComponent(stage)}#bracket`;
}

/**
 * A season with knockout rounds but no league-phase or group table in our
 * records (T-1763, D-378's D13; UEFA Champions League 2025/26): every
 * continental cup we hold plays one before its knockout rounds, so its
 * absence is data we lack, said in a line, never a page that silently opens
 * on the bracket.
 */
export function tableMissing(
  page: Pick<CompetitionPage, 'table' | 'group_tables' | 'bracket'> & {
    competition: Pick<CompetitionPage['competition'], 'kind'>;
  },
): boolean {
  return page.bracket !== null && !hasTable(page);
}

/** A round's matches by day in the reader's zone, each day once, in kick-off order. */
export function roundDays(round: Pick<SeasonRound, 'fixtures'>, timeZone: string): MatchDay[] {
  const days: MatchDay[] = [];
  for (const f of round.fixtures) {
    const day = dayKey(f.kickoff_at, timeZone);
    const last = days[days.length - 1];
    if (last !== undefined && last.day === day) last.fixtures.push(f);
    else days.push({ day, fixtures: [f] });
  }
  return days;
}

// ---------------------------------------------------------------------------
// The model in this league (T-1498)
// ---------------------------------------------------------------------------

/**
 * How the statistical model's published pre-kick-off forecasts have scored
 * in this competition (`GET /model/accuracy`, T-1369): only the model, never
 * the founder's analysis or the community (rule 6). `unreachable`: the
 * answer did not come; `not_supplied`: nothing in this league is scored yet,
 * or the model has not forecast it -- no figure is shown (rule 3).
 */
export type LeagueModel =
  | { state: 'unreachable' }
  | { state: 'not_supplied' }
  | {
      state: 'scored';
      /** The newest month with a scored match. */
      latest: AccuracyPoint;
      /** Every month with a scored match, newest first. */
      months: AccuracyPoint[];
      total: AccuracyMetrics;
      modelVersions: string[];
      lastUpdatedAt: string | null;
    };

export function leagueModel(
  answer: PublicModelAccuracyResponse | null,
  competitionId: string,
  /** The season on the page: only its months count (T-1556, D-278). */
  season?: Pick<SeasonSummary, 'start_date' | 'end_date'>,
): LeagueModel {
  if (answer === null) return { state: 'unreachable' };
  const series = answer.competitions.find((s) => s.competition?.id === competitionId);
  const points = series?.points ?? [];
  const inSeason =
    season === undefined ? points : points.filter((p) => monthInSeason(p.period_start, season));
  const months = inSeason.filter((p) => p.coverage !== 'not_supplied' && p.matches > 0).reverse();
  const latest = months[0];
  if (series === undefined || latest === undefined) return { state: 'not_supplied' };
  return {
    state: 'scored',
    latest,
    months,
    // Every month is the season's: the API's own total stands. Otherwise
    // the season's months are summed here, each figure weighted by matches.
    total: inSeason.length === points.length ? series.total : monthsTotal(months),
    modelVersions: series.model_versions,
    lastUpdatedAt: answer.last_updated_at,
  };
}

/**
 * Whether a month (`YYYY-MM-01`) shares a day with the season. A month that
 * straddles two seasons counts on both pages: the record is kept by month.
 */
export function monthInSeason(
  periodStart: string,
  season: Pick<SeasonSummary, 'start_date' | 'end_date'>,
): boolean {
  const first = periodStart.slice(0, 10);
  // Lexical comparison of ISO dates; "-31" is past every month's last day.
  const last = `${periodStart.slice(0, 7)}-31`;
  return first <= season.end_date.slice(0, 10) && last >= season.start_date.slice(0, 10);
}

/**
 * Several months as one row: the matches and forecasts added up, every
 * figure the average over the matches (each month's figure weighted by its
 * matches, which is exact: a match is scored in one month only), and the
 * coverage read from the matches as the API reads it.
 */
export function monthsTotal(months: readonly AccuracyMetrics[]): AccuracyMetrics {
  const matches = months.reduce((sum, m) => sum + m.matches, 0);
  const mean = (pick: (m: AccuracyMetrics) => number | null): number | null => {
    let weight = 0;
    let sum = 0;
    for (const m of months) {
      const value = pick(m);
      if (value === null || m.matches === 0) continue;
      weight += m.matches;
      sum += value * m.matches;
    }
    return weight === 0 ? null : sum / weight;
  };
  return {
    forecasts: months.reduce((sum, m) => sum + m.forecasts, 0),
    matches,
    coverage:
      matches === 0 ? 'not_supplied' : matches < ACCURACY_MINIMUM_MATCHES ? 'limited' : 'available',
    log_loss: mean((m) => m.log_loss),
    brier: mean((m) => m.brier),
    rps: mean((m) => m.rps),
    accuracy: mean((m) => m.accuracy),
    uniform_rps: mean((m) => m.uniform_rps),
  };
}
