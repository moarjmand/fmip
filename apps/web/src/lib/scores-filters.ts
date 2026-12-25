import type { ScoreCard, ScoresGroup, ScoresResponse } from '@fmip/contracts';

/**
 * The scores page's country, competition and stage filters (T-633, blueprint
 * 4.1). They narrow the day the API already returned, in the web layer, so
 * the page can offer only the values that day actually holds and the live
 * stream stays one shared question per day (T-073). Pure: the page, the live
 * list and the tests all run the same code.
 */

/** Stage kinds as the catalogue stores them (`stage_kind_check`), in the order offered. */
export const STAGE_KINDS = ['league', 'group', 'knockout', 'playoff', 'qualifying'] as const;
export type StageKind = (typeof STAGE_KINDS)[number];

export const STAGE_LABEL: Record<StageKind, string> = {
  league: 'League stage',
  group: 'Group stage',
  knockout: 'Knockout',
  playoff: 'Play-off',
  qualifying: 'Qualifying',
};

/**
 * The filters' own words in the reader's language (T-2156: the Persian page
 * offered "Group stage" and "International" in English). The page passes
 * them from its catalogue; the English here is the default the tests read.
 */
export interface FilterWords {
  stages: Record<StageKind, string>;
  international: string;
  notOnThisDay: string;
}

export const ENGLISH_FILTER_WORDS: FilterWords = {
  stages: STAGE_LABEL,
  international: 'International',
  notOnThisDay: 'Not on this day',
};

/** The country value for continental and international competitions (no country). */
export const INTERNATIONAL = 'intl';

export interface ScoresFilterSelection {
  /** A country id, `INTERNATIONAL`, or `null` for every country. */
  country: string | null;
  competition: string | null;
  stage: StageKind | null;
}

export const NO_FILTERS: ScoresFilterSelection = { country: null, competition: null, stage: null };

type Params = Record<string, string | string[] | undefined>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const first = (v: string | string[] | undefined): string | undefined =>
  Array.isArray(v) ? v[0] : v;

const isStageKind = (v: string): v is StageKind => (STAGE_KINDS as readonly string[]).includes(v);

/**
 * Reads `?country=`, `?competition=` and `?stage=`. A value that cannot be
 * one (not an id, not a stored stage kind) is ignored rather than turned into
 * an error page, as a bad date is; an empty value (a GET form's "All") is no filter.
 */
export function readFilterSelection(params: Params): ScoresFilterSelection {
  const country = first(params.country)?.toLowerCase();
  const competition = first(params.competition)?.toLowerCase();
  const stage = first(params.stage);
  return {
    country:
      country !== undefined && (country === INTERNATIONAL || UUID.test(country)) ? country : null,
    competition: competition !== undefined && UUID.test(competition) ? competition : null,
    stage: stage !== undefined && isStageKind(stage) ? stage : null,
  };
}

export function isFiltered(s: ScoresFilterSelection): boolean {
  return s.country !== null || s.competition !== null || s.stage !== null;
}

/** The selection as query pairs, only the ones set. */
export function filterParams(s: ScoresFilterSelection): [string, string][] {
  const out: [string, string][] = [];
  if (s.country !== null) out.push(['country', s.country]);
  if (s.competition !== null) out.push(['competition', s.competition]);
  if (s.stage !== null) out.push(['stage', s.stage]);
  return out;
}

export function matchesFilters(card: ScoreCard, s: ScoresFilterSelection): boolean {
  if (s.country !== null) {
    const country = card.competition.country_id ?? INTERNATIONAL;
    if (country.toLowerCase() !== s.country) return false;
  }
  if (s.competition !== null && card.competition.id.toLowerCase() !== s.competition) return false;
  if (s.stage !== null && card.stage?.kind !== s.stage) return false;
  return true;
}

/**
 * The response with only the cards the selection keeps: pinned cards
 * filtered, groups filtered and dropped when empty, `total` recounted.
 */
export function applyFilters(res: ScoresResponse, s: ScoresFilterSelection): ScoresResponse {
  if (!isFiltered(s)) return res;
  const pinned = res.pinned.filter((c) => matchesFilters(c, s));
  const groups: ScoresGroup[] = [];
  for (const group of res.groups) {
    const fixtures = group.fixtures.filter((c) => matchesFilters(c, s));
    if (fixtures.length > 0) groups.push({ ...group, fixtures });
  }
  const total = pinned.length + groups.reduce((n, g) => n + g.fixtures.length, 0);
  return { ...res, pinned, groups, total };
}

/**
 * The same day with a guest's own teams on top (T-2271): the teams they chose
 * in the first run live in their browser, so the API answers with nothing
 * pinned and their matches are lifted out of the groups here, as it does for
 * a member's favourites, in the same order (kick-off). Nothing is
 * dropped, so `total` stands.
 */
export function pinTeams(res: ScoresResponse, teams: readonly string[]): ScoresResponse {
  if (teams.length === 0) return res;
  const chosen = new Set(teams);
  const theirs = (c: ScoreCard): boolean => chosen.has(c.home.id) || chosen.has(c.away.id);
  const lifted: ScoreCard[] = [];
  const groups: ScoresGroup[] = [];
  for (const group of res.groups) {
    const rest = group.fixtures.filter((c) => !theirs(c));
    if (rest.length === group.fixtures.length) {
      groups.push(group);
      continue;
    }
    lifted.push(...group.fixtures.filter(theirs));
    if (rest.length > 0) groups.push({ ...group, fixtures: rest });
  }
  if (lifted.length === 0) return res;
  lifted.sort((a, b) => a.kickoff_at.localeCompare(b.kickoff_at) || a.id.localeCompare(b.id));
  return {
    ...res,
    pinned: [...res.pinned, ...lifted.map((c) => ({ ...c, pinned: true }))],
    groups,
  };
}

/**
 * A match the reader can still pick: not started, kick-off not yet reached
 * (D-206), and never in play (T-2043, D-493).
 */
export function isOpenForPick(
  card: Pick<ScoreCard, 'status' | 'kickoff_at' | 'ever_in_play'>,
  now: number,
): boolean {
  return (
    card.status === 'scheduled' && card.ever_in_play !== true && Date.parse(card.kickoff_at) > now
  );
}

/**
 * A day with no match still open for a pick (T-1964): none at all, or every
 * one kicked off. "Not picked yet" then points at the next day with a match,
 * as the All view does for an empty day (T-1331), so a new member who lands
 * there after /welcome late in the evening is never left on a day with
 * nothing to pick and no way on.
 */
export function nothingToPick(
  cards: readonly Pick<ScoreCard, 'status' | 'kickoff_at'>[],
  now: number,
): boolean {
  return !cards.some((card) => isOpenForPick(card, now));
}

/**
 * "Not picked yet" (T-1496): only the matches still open for a pick that the
 * member has not picked, pinned and grouped as before, `total` recounted.
 * Applied to every snapshot, so a match that kicks off leaves the view.
 */
export function onlyUnpicked(
  res: ScoresResponse,
  picked: ReadonlySet<string>,
  now: number,
): ScoresResponse {
  const keep = (card: ScoreCard): boolean => isOpenForPick(card, now) && !picked.has(card.id);
  const pinned = res.pinned.filter(keep);
  const groups: ScoresGroup[] = [];
  for (const group of res.groups) {
    const fixtures = group.fixtures.filter(keep);
    if (fixtures.length > 0) groups.push({ ...group, fixtures });
  }
  const total = pinned.length + groups.reduce((n, g) => n + g.fixtures.length, 0);
  return { ...res, pinned, groups, total };
}

export interface FilterOption {
  value: string;
  label: string;
}

export interface FilterOptions {
  countries: FilterOption[];
  competitions: FilterOption[];
  stages: FilterOption[];
}

/**
 * The values the day holds, and nothing else. Countries come from the groups
 * (the only place a country's name is carried), by name, with the
 * international competitions last; competitions in the list's own order
 * (favourites, then the stated order of T-504); stage kinds in catalogue order.
 */
export function filterOptions(
  res: ScoresResponse,
  words: FilterWords = ENGLISH_FILTER_WORDS,
): FilterOptions {
  const countries = new Map<string, string>();
  let international = false;
  const competitions = new Map<string, string>();
  const stages = new Set<StageKind>();

  const seeCard = (card: ScoreCard): void => {
    if (!competitions.has(card.competition.id)) {
      competitions.set(card.competition.id, card.competition.name);
    }
    const kind = card.stage?.kind;
    if (kind !== undefined && isStageKind(kind)) stages.add(kind);
  };

  res.pinned.forEach(seeCard);
  for (const group of res.groups) {
    if (group.fixtures.length === 0) continue;
    if (group.country === null) international = true;
    else countries.set(group.country.id, group.country.name);
    group.fixtures.forEach(seeCard);
  }

  const countryOptions = [...countries]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'en'));
  if (international) countryOptions.push({ value: INTERNATIONAL, label: words.international });

  return {
    countries: countryOptions,
    competitions: [...competitions].map(([value, label]) => ({ value, label })),
    stages: STAGE_KINDS.filter((k) => stages.has(k)).map((k) => ({
      value: k,
      label: words.stages[k],
    })),
  };
}

/**
 * The options with the current selection kept visible: a value carried over
 * from another day that this day does not hold is listed as such, so the
 * select never reads "All" while a filter is in force.
 */
export function withSelected(
  options: FilterOption[],
  selected: string | null,
  notOnThisDay = ENGLISH_FILTER_WORDS.notOnThisDay,
): FilterOption[] {
  if (selected === null || options.some((o) => o.value === selected)) return options;
  return [...options, { value: selected, label: notOnThisDay }];
}
