import type {
  CompetitionPage,
  CoverageState,
  FixtureStatus,
  FormResult,
  LeagueZone,
  LeagueZoneKind,
  LeagueZones,
  SeasonFixture,
  SeasonSummary,
} from '@fmip/contracts';
import { LEADERS_MINUTES_MAX } from '@fmip/contracts';
import { formatDate, formatNumber } from '@/i18n/format';
import { DEFAULT_LOCALE, type Locale, directionOf, isLocale } from '@/i18n/locales';
import { type MessageKey, interpolate, t } from '@/i18n/messages';
import { nameIsolate, pairIsolate } from '@/components/score';
import { stageAndRoundLabels, stageLabel } from '@/lib/stage-label';

/**
 * The competition page's pure helpers (T-035): the season the URL selects,
 * the links that keep it, and how a fixture and a form run read.
 */

type SearchParams = Record<string, string | string[] | undefined>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `?season=<id>`; anything that is not an id means the API's default season. */
export function readSeasonParam(params: SearchParams): string | null {
  const raw = Array.isArray(params.season) ? params.season[0] : params.season;
  return raw !== undefined && UUID.test(raw) ? raw.toLowerCase() : null;
}

/**
 * The page for one season; the current season needs no parameter. `tab`
 * keeps the section the reader is on (T-1385); the Overview needs none.
 */
export function seasonHref(
  locale: string,
  competitionId: string,
  season: Pick<SeasonSummary, 'id' | 'is_current'>,
  tab: string | null = null,
): string {
  const base = `/${locale}/competition/${encodeURIComponent(competitionId)}`;
  const query = new URLSearchParams();
  if (!season.is_current) query.set('season', season.id);
  if (tab !== null && tab !== 'overview') query.set('tab', tab);
  const text = query.toString();
  return text === '' ? base : `${base}?${text}`;
}

/**
 * `?min_minutes=` (T-824): a whole number of minutes the API accepts; zero,
 * anything else, or nothing means no floor -- a malformed value is dropped
 * here rather than sent on to be refused.
 */
export function readMinMinutesParam(params: SearchParams): number | null {
  const raw = Array.isArray(params.min_minutes) ? params.min_minutes[0] : params.min_minutes;
  if (raw === undefined || !/^\d{1,5}$/.test(raw)) return null;
  const n = Number(raw);
  return n === 0 || n > LEADERS_MINUTES_MAX ? null : n;
}

/** The `GET /competitions/:id` query string, empty for the default season and no floor. */
export function competitionQuery(
  seasonId: string | null,
  minMinutes: number | null = null,
): string {
  const query = new URLSearchParams();
  if (seasonId !== null) query.set('season', seasonId);
  if (minMinutes !== null) query.set('min_minutes', String(minMinutes));
  const text = query.toString();
  return text === '' ? '' : `?${text}`;
}

/**
 * The page with the leaders under a floor (T-824), keeping the season; null
 * is no floor. The leaders live on the Players tab (T-1385); the fragment
 * brings the reader back to them.
 */
export function leadersHref(
  locale: string,
  competitionId: string,
  season: Pick<SeasonSummary, 'id' | 'is_current'>,
  minMinutes: number | null,
): string {
  const base = `/${locale}/competition/${encodeURIComponent(competitionId)}`;
  const query = new URLSearchParams(
    competitionQuery(season.is_current ? null : season.id, minMinutes).replace(/^\?/, ''),
  );
  query.set('tab', 'players');
  return `${base}?${query.toString()}#leaders`;
}

/** The page's locale as a catalogue locale; anything unknown reads as English. */
export function pageLocale(locale: string): Locale {
  return isLocale(locale) ? locale : DEFAULT_LOCALE;
}

/**
 * A catalogue message as plain text in the page's locale (T-1304), with any
 * `{name}` placeholders filled -- for strings built outside JSX, where
 * `Translated` cannot go.
 */
export function say(locale: string, key: MessageKey, params?: Record<string, string>): string {
  const text = t(pageLocale(locale), key);
  return params === undefined ? text : interpolate(text, params);
}

/**
 * A provider's stage name or round ("League A - 1") in the reader's words
 * (T-1339); `null` for one we cannot name, which is left out (T-1375).
 */
export function stageName(locale: string, text: string): string | null {
  return stageLabel(text, (key) => say(locale, key), locale);
}

/** A fixture's stage and round, each once and each in the reader's words (T-1375). */
export function stageNames(
  locale: string,
  stage: string | null | undefined,
  round: string | null | undefined,
): string[] {
  return stageAndRoundLabels(stage, round, (key) => say(locale, key), locale);
}

/**
 * A list in the reader's language (T-1304): "a, b and c" in English,
 * "الف، ب و ج" in Persian. The joiner and the "and" are the catalogue's.
 */
export function listText(locale: string, items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return say(locale, 'competitionPage.list.and', {
    list: items.slice(0, -1).join(say(locale, 'competitionPage.list.separator')),
    last: items[items.length - 1]!,
  });
}

/**
 * Two numbers joined by an en dash, "3–1", in the locale's digits. On a
 * right-to-left page the pair is one run isolated right to left, so its first
 * number sits on the right, beside the home side of a mirrored line (T-153,
 * T-1375); an English string is left exactly as it was.
 */
export function pairText(locale: string, a: number, b: number): string {
  const text = `${formatNumber(locale, a)}–${formatNumber(locale, b)}`;
  return directionOf(locale) === 'rtl' ? pairIsolate(locale, text) : text;
}

/**
 * "ALP 3–1 BET" after the match, "ALP v BET" before; short names when there
 * are any. On a right-to-left page each name is isolated too (T-1375), or an
 * English name would turn the line left to right and put the home goals
 * beside the away side.
 */
export function fixtureLine(locale: string, fixture: SeasonFixture): string {
  const rtl = directionOf(locale) === 'rtl';
  const side = (name: string): string => (rtl ? nameIsolate(name) : name);
  const home = side(fixture.home.short_name ?? fixture.home.name);
  const away = side(fixture.away.short_name ?? fixture.away.name);
  return fixture.score === null
    ? say(locale, 'competitionPage.versus', { home, away })
    : say(locale, 'competitionPage.scoreLine', {
        home,
        away,
        score: pairText(locale, fixture.score.home, fixture.score.away),
      });
}

/** The form letters: W, D and L in English; ب، م and ش in Persian. */
export const FORM_KEY: Record<FormResult, MessageKey> = {
  W: 'competitionPage.form.won',
  D: 'competitionPage.form.drawn',
  L: 'competitionPage.form.lost',
};

/** The form run as letters, most recent first, e.g. "W D L". */
export function formLine(locale: string, form: FormResult[]): string {
  return form.map((result) => say(locale, FORM_KEY[result])).join(' ');
}

/** A fixture's status where it says something beyond "scheduled" or "finished". */
export const STATUS_KEY: Partial<Record<FixtureStatus, MessageKey>> = {
  live: 'competitionPage.status.live',
  postponed: 'competitionPage.status.postponed',
  suspended: 'competitionPage.status.suspended',
  cancelled: 'competitionPage.status.cancelled',
  abandoned: 'competitionPage.status.abandoned',
  awarded: 'competitionPage.status.awarded',
};

/** " · postponed" beside a fixture's date; nothing for a scheduled or finished one. */
export function statusSuffix(locale: string, status: string): string {
  if (status === 'finished' || status === 'scheduled') return '';
  const key = STATUS_KEY[status as FixtureStatus];
  return ` · ${key === undefined ? status : say(locale, key)}`;
}

/** A module's coverage state, the small label beside its heading (rule 3). */
export const COVERAGE_KEY: Record<CoverageState, MessageKey> = {
  available: 'competitionPage.coverageState.available',
  limited: 'competitionPage.coverageState.limited',
  not_supplied: 'competitionPage.coverageState.notSupplied',
  delayed: 'competitionPage.coverageState.delayed',
};

export function coverageText(locale: string, coverage: CoverageState): string {
  return say(locale, COVERAGE_KEY[coverage]);
}

/** "Mon, 1 Sept 2025, 18:30" in the viewer's zone. */
export function formatFixtureDate(locale: string, iso: string, timeZone: string): string {
  return formatDate(locale, iso, timeZone, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}

export const KIND_KEY: Record<string, MessageKey> = {
  league: 'competitionPage.kind.league',
  cup: 'competitionPage.kind.cup',
  super_cup: 'competitionPage.kind.superCup',
  qualifying: 'competitionPage.kind.qualifying',
  friendly: 'competitionPage.kind.friendly',
};

/**
 * The league zones (T-1167, D-171): what each place is called on the table,
 * and the start-edge mark it carries. Colour is never the only sign: the
 * place cell names the zone for a screen reader and the legend below the
 * table says it in words.
 */
export const ZONE_KEY: Record<LeagueZoneKind, MessageKey> = {
  champions_league: 'competitionPage.zone.championsLeague',
  afc_champions_league: 'competitionPage.zone.afcChampionsLeague',
  afc_champions_league_elite: 'competitionPage.zone.afcChampionsLeagueElite',
  copa_libertadores: 'competitionPage.zone.copaLibertadores',
  title_playoffs: 'competitionPage.zone.titlePlayoffs',
  title_playoffs_wild_card: 'competitionPage.zone.titlePlayoffsWildCard',
  promotion: 'competitionPage.zone.promotion',
  promotion_playoff: 'competitionPage.zone.promotionPlayoff',
  relegation_playoff: 'competitionPage.zone.relegationPlayoff',
  relegation: 'competitionPage.zone.relegation',
  // A cup's league phase (T-1761, D-381): the round of 16, the play-offs, out.
  league_phase_round_of_16: 'competitionPage.zone.leaguePhaseRoundOf16',
  league_phase_playoff: 'competitionPage.zone.leaguePhasePlayoff',
  league_phase_out: 'competitionPage.zone.leaguePhaseOut',
};

export const ZONE_MARK: Record<LeagueZoneKind, string> = {
  champions_league: 'border-s-accent',
  afc_champions_league: 'border-s-accent',
  afc_champions_league_elite: 'border-s-accent',
  copa_libertadores: 'border-s-accent',
  // A conference's play-off places (T-1674, D-323): a prize, then the round before it.
  title_playoffs: 'border-s-accent',
  title_playoffs_wild_card: 'border-s-strong',
  promotion: 'border-s-accent',
  promotion_playoff: 'border-s-strong',
  relegation_playoff: 'border-s-warning',
  relegation: 'border-s-danger',
  // A cup's league phase (T-1761, D-381): a prize, the round before it, and
  // no mark for the places that are out -- the existing marks, no new token.
  league_phase_round_of_16: 'border-s-accent',
  league_phase_playoff: 'border-s-strong',
  league_phase_out: 'border-s-transparent',
};

/**
 * The page's zones without any kind this web does not know (code review,
 * 2026-11-07): an API deployed before the web -- every rollout replaces the
 * API first -- or a kind added later sends one `ZONE_KEY` has no words for.
 * Its places then carry no mark and no legend line, and every row is still
 * drawn, rather than the whole table failing on a missing message.
 */
export function knownZones(zones: LeagueZones): LeagueZones {
  if (zones.state !== 'listed') return zones;
  const known = zones.zones.filter((z) => Object.hasOwn(ZONE_KEY, z.kind));
  return known.length === zones.zones.length ? zones : { ...zones, zones: known };
}

/** The competition page as it draws it: `knownZones` applied once, where it arrives. */
export function withKnownZones<T extends { zones: LeagueZones }>(page: T): T {
  const zones = knownZones(page.zones);
  return zones === page.zones ? page : { ...page, zones };
}

/** "1-4" or "18": a band of places as the legend reads it. */
export function zoneBand(locale: string, zone: LeagueZone): string {
  return zone.from === zone.to
    ? formatNumber(locale, zone.from)
    : pairText(locale, zone.from, zone.to);
}

/** Why a league table shows no zones (rule 3); null for a cup, which has none to show. */
export function zonesAbsentLine(locale: string, zones: LeagueZones): string | null {
  if (zones.state === 'listed') return null;
  if (zones.reason === 'not_a_league') return null;
  return say(locale, 'competitionPage.zones.absent');
}

/** A club's next match in the competition, as the table's last column shows it (T-2096). */
export interface TableNext {
  fixture_id: string;
  kickoff_at: string;
  /** Whether the club of the row is the home side. */
  home: boolean;
  opponent: SeasonFixture['home'];
}

/**
 * The next match of every club among the season's matches still to come
 * (T-2096), by team id: the soonest one with a kick-off ahead of `now`. A
 * postponed, suspended or cancelled match has no time to stand on and is no
 * club's next; one in play is not still to come.
 */
export function nextMatches(
  fixtures: readonly SeasonFixture[],
  now: number,
): ReadonlyMap<string, TableNext> {
  const next = new Map<string, TableNext>();
  for (const f of fixtures) {
    if (f.status !== 'scheduled' || Date.parse(f.kickoff_at) <= now) continue;
    for (const [own, opponent, home] of [
      [f.home, f.away, true],
      [f.away, f.home, false],
    ] as const) {
      const held = next.get(own.id);
      if (held === undefined || f.kickoff_at < held.kickoff_at)
        next.set(own.id, { fixture_id: f.id, kickoff_at: f.kickoff_at, home, opponent });
    }
  }
  return next;
}

/** A match this long after its kick-off is one the feed left behind, not one in play. */
const IN_PLAY_AT_MOST_MS = 4 * 60 * 60 * 1000;

/**
 * How many matches the table will count once they finish are in play at `now`
 * (T-2091). Which ones is the API's answer, by the table's own rule
 * (`table_live`); an API that does not say so yet gives none.
 */
export function liveForTable(
  page: Pick<CompetitionPage, 'fixtures' | 'table_live'>,
  now: number,
): number {
  const counted = new Set(page.table_live);
  return page.fixtures.filter(
    (f) =>
      f.status === 'live' &&
      counted.has(f.id) &&
      now - Date.parse(f.kickoff_at) <= IN_PLAY_AT_MOST_MS,
  ).length;
}
