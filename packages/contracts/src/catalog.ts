/**
 * Read endpoints over the catalog (T-010 tables). Only what a page needs so
 * far: the country list for registration, and the team and competition lists
 * for following. The competition page (T-035) is the first full shape; team
 * and player pages follow.
 */

import type { TeamHeadCoach } from './coaches';
import type { Confederation } from './confederation';
import type { CoverageState, Covered } from './coverage';
import type { LeagueZones } from './league-zones';
import type { EntityMedia } from './media';
import type { Freshness, StageSource } from './scores';
import type { AbsenceReasonCode, ExpectedGoalsMetric, ExpectedGoalsSource } from './match-centre';

export interface CountrySummary {
  id: string;
  /** FIFA trigram, e.g. `ENG`. */
  code: string;
  /** ISO 3166-1 alpha-2 where one exists. */
  iso2: string | null;
  name: string;
}

/**
 * A country as a page names it beside something else: a competition's
 * country, a team's, a player's nationality. `flag` is the country's flag
 * from our own origin (T-1611, D-282), when the answer asked for it; a
 * continental or international competition has no country, so no flag.
 */
export interface CountryRef {
  id: string;
  name: string;
  /** FIFA trigram, e.g. `ENG`. */
  code: string;
  flag?: EntityMedia;
}

/** `GET /countries`, sorted by name. */
export interface CountriesResponse {
  countries: CountrySummary[];
}

export interface TeamSummary {
  id: string;
  name: string;
  short_name: string | null;
  code: string | null;
  kind: 'club' | 'national';
  country_id: string | null;
  /** From our own origin; only when asked for (`GET /teams?crests=1`, T-2271). */
  crest?: EntityMedia;
}

/** `GET /teams`, sorted by name; `?crests=1` puts each team's crest on it. */
export interface TeamsResponse {
  teams: TeamSummary[];
}

/** How many clubs `GET /teams/popular` names. */
export const POPULAR_TEAMS = 12;
/** The days of news `GET /teams/popular` counts. */
export const POPULAR_TEAMS_DAYS = 60;

/** A club to pick from, with its crest from our own origin. */
export interface PopularTeam extends TeamSummary {
  crest: EntityMedia;
}

/**
 * `GET /teams/popular?locale=` (T-2271, D-564): the clubs most stories of the
 * last `POPULAR_TEAMS_DAYS` days are about, in the reader's language first and
 * in English after it, up to `POPULAR_TEAMS`. Counted from the stories we
 * hold, never listed by hand; empty when we hold none.
 */
export interface PopularTeamsResponse {
  teams: PopularTeam[];
  /** The ranking, in words a page can repeat. */
  ranked_by: 'news';
}

export interface CompetitionSummary {
  id: string;
  name: string;
  short_name: string | null;
  scope: 'domestic' | 'continental' | 'international';
  country_id: string | null;
}

/** `GET /competitions`, sorted by name. */
export interface CompetitionsResponse {
  competitions: CompetitionSummary[];
}

/**
 * One competition in the directory (T-1433): the header's competitions bar
 * and the All competitions page. Its country is named so a reader can filter
 * by it; a continental or international competition has none.
 */
export interface CompetitionDirectoryEntry {
  id: string;
  name: string;
  short_name: string | null;
  scope: 'domestic' | 'continental' | 'international';
  kind: 'league' | 'cup' | 'super_cup' | 'qualifying' | 'friendly';
  country: CountryRef | null;
  /**
   * The competition's stated place in the reader's language's order (D-207),
   * else the default order (T-504, D-154); `null` when none is stated, and
   * then it comes after every placed one.
   */
  order: number | null;
  /** The competition's logo from our own origin (T-1320). */
  logo: EntityMedia;
  /**
   * The current season's label as the competition page shows it ("2025/26",
   * or the year alone for a season played inside one, D-256); `null` when the
   * competition has no current season (T-1612).
   */
  season: string | null;
  /**
   * When its next match kicks off: the earliest scheduled fixture after the
   * moment of the answer, of any season, ISO 8601 (T-1623, D-292). The
   * matchday rail says "Sat" for a competition with nothing today from it.
   * `null` when no match ahead is known -- never a guessed date (rule 3).
   * Optional so an older answer still reads; the API always sends it.
   */
  next_kickoff_at?: string | null;
  /**
   * The confederation it belongs to (T-1643, D-301), which the header's
   * competitions menu files it by: a domestic competition's by its country,
   * a continental one's by the domestic leagues its clubs play in this
   * season (`continentalConfederation`), none for an international one.
   * `null` when the data does not say -- never a guess (rule 3). Optional so
   * an older answer still reads; the API always sends it.
   */
  confederation?: Confederation | null;
}

/**
 * `GET /competitions/directory?locale=` (T-1433): every active competition
 * in the product's order -- the order the scores page lists them in -- with
 * names in the reader's language (T-1312).
 */
export interface CompetitionDirectoryResponse {
  competitions: CompetitionDirectoryEntry[];
}

/** How many teams `GET /follow-suggestions` names under each competition. */
export const SUGGESTED_TEAMS_PER_COMPETITION = 5;

/** A team suggested to follow, with the count it was ranked by. */
export interface SuggestedTeam extends TeamSummary {
  /** Members following it now. The ranking's only input besides the name. */
  followers: number;
}

export interface SuggestedCompetition {
  competition: CompetitionSummary;
  /**
   * The season the teams come from: the current one, else the newest; `null`
   * when the competition holds no season yet, and then `teams` is empty.
   */
  season: { id: string; label: string } | null;
  /**
   * Up to `SUGGESTED_TEAMS_PER_COMPETITION` teams that play that season's
   * main phase (a league, group or knockout stage; not the qualifying rounds
   * or play-offs alone), most followed first, then by position in the
   * season's table when there is one, then by name. Empty when no fixture of
   * that phase names a team yet -- never filled from anywhere else.
   */
  teams: SuggestedTeam[];
}

/**
 * `GET /follow-suggestions` (T-622): what a member who follows nothing can
 * follow next, from what the site holds -- every active competition in its
 * scores-page order (T-504), each with the teams of its season that members
 * follow most. Public: it names no member.
 */
export interface FollowSuggestionsResponse {
  competitions: SuggestedCompetition[];
  /** The ranking, in words a page can repeat: followers first (ties by table position, then name). */
  ranked_by: 'followers';
}

// ---------------------------------------------------------------------------
// Competition page (blueprint 5.1, T-035): overview, season selector, table,
// fixtures and results, statistical leaders. Every module carries its
// coverage; the table and the leaders are computed from stored results and
// incidents, never ingested as opaque numbers (D-038).
// ---------------------------------------------------------------------------

export interface SeasonSummary {
  id: string;
  label: string;
  /** ISO 8601 dates. */
  start_date: string;
  end_date: string;
  is_current: boolean;
}

export interface StageSummary {
  id: string;
  name: string;
  kind: 'league' | 'group' | 'knockout' | 'playoff' | 'qualifying';
  sort_order: number;
  legs: 1 | 2;
}

export type FormResult = 'W' | 'D' | 'L';

export interface TableRow {
  position: number;
  /** `crest`: from our own origin (T-1320). */
  team: { id: string; name: string; short_name: string | null; crest?: EntityMedia };
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goals_for: number;
  goals_against: number;
  goal_difference: number;
  points: number;
  /** The last five results, most recent first. */
  form: FormResult[];
}

/**
 * One group of a group stage on the competition page (T-1336), ranked as
 * the match centre's group line ranks it: the stage's finished matches that
 * carry the group's name.
 */
export interface GroupTable {
  /**
   * The group stage it belongs to (e.g. "League A", "Group Stage"). `superseded`
   * (T-1668): a later group stage of the season, begun after this one's last
   * match, has a result -- Argentina's Apertura once the Clausura is played.
   * The page leads with the stages that are not.
   */
  stage: { id: string; name: string; superseded: boolean };
  /** The group's own name ("A", "1"). */
  group: string;
  /** Finished matches the table is counted from; 0 means no positions yet. */
  counted: number;
  /** Ranked rows; empty while `counted` is 0, never a grid of noughts. */
  rows: TableRow[];
  /** Every team of the group, by name: what a group not yet started can still say. */
  teams: TableRow['team'][];
}

/**
 * One conference of a league split into them (T-1671, D-319): Major League
 * Soccer's Eastern and Western Conference. Unlike a group it is a split of
 * the league table by club: each club ranked over all its league matches,
 * those against the other conference included.
 */
export interface ConferenceTable {
  /** The conference's name, e.g. "Eastern Conference". */
  name: string;
  /** Finished league matches of its clubs the table is counted from; 0 means no positions yet. */
  counted: number;
  /** Ranked rows, its own clubs only; empty while `counted` is 0, never a grid of noughts. */
  rows: TableRow[];
  /** Every club of the conference, by name. */
  teams: TableRow['team'][];
}

export interface Leader {
  /** `photo`: from our own origin (T-1320). */
  person: { id: string; name: string; photo?: EntityMedia };
  /** The team the goals were scored for; null when the participant is unknown. */
  team: { id: string; name: string; crest?: EntityMedia } | null;
  goals: number;
  /**
   * The scorer's minutes in this season of the competition, for every team
   * (T-824), under T-823's rule: a total only when every match played
   * carries the feed's minutes.
   */
  minutes: PlayerSeasonMinutes;
  /**
   * Matches the player played in this season of the competition (T-1441):
   * from our line-ups, or the provider's own count when the board is
   * `provider_totals`. Null when no line-up of ours names the player, which
   * is not a season of none.
   */
  appearances: number | null;
}

/**
 * The minimum-minutes filter on the leaders (T-824), `?min_minutes=` on
 * `GET /competitions/:id`. A scorer is listed under a floor only when the
 * record shows the floor was reached: an `available` total at or above it,
 * or a `limited` season whose supplied minutes alone reach it (they are "at
 * least"). A scorer whose record cannot show it -- `limited` below the
 * floor, or `not_supplied` -- is left out and counted in `unproven`, never
 * treated as short and never as long enough.
 */
export interface LeadersFilter {
  /** The floor applied; null when none was asked for. */
  min_minutes: number | null;
  /** Scorers left out because their recorded minutes cannot show the floor. */
  unproven: number;
  /** The floors the page offers as links. */
  presets: number[];
}

/** The floors offered on the competition page (T-824): five, ten and twenty full matches. */
export const LEADERS_MINUTES_PRESETS = [450, 900, 1800] as const;

/** The largest `?min_minutes=` accepted: more than any season holds. */
export const LEADERS_MINUTES_MAX = 10000;

/**
 * One row of a board beyond goals (T-943, D-118): who, for which team, and
 * their season minutes under the same rule as the scorers (T-824).
 */
export interface BoardPlayer {
  /** `photo`: from our own origin (T-1321). */
  person: { id: string; name: string; photo?: EntityMedia };
  /** The team the row counts for; null when the participant is unknown. `crest`: our own origin (T-1321). */
  team: { id: string; name: string; crest?: EntityMedia } | null;
  minutes: PlayerSeasonMinutes;
  /** Matches played (T-1441), as on `Leader`; null when none is recorded. */
  appearances: number | null;
}

/** Assists: the scorer's assist on a goal or penalty goal, as the feed records it. */
export interface AssistLeader extends BoardPlayer {
  assists: number;
}

/**
 * Clean sheets: a goalkeeper who started a finished match in goal, was
 * neither substituted nor sent off, and whose side conceded nothing by the
 * latest score (after extra time where it was played; a shoot-out is not
 * conceding).
 */
export interface CleanSheetLeader extends BoardPlayer {
  clean_sheets: number;
  /** Finished matches this keeper started in goal for the team. */
  starts_in_goal: number;
}

/**
 * Cards: a second yellow counts as a red, as on the player page. Each row
 * carries both counts; the yellow board is ranked by yellows and the red
 * board by reds (T-1441).
 */
export interface CardLeader extends BoardPlayer {
  yellow_cards: number;
  red_cards: number;
}

/**
 * The competition page's boards beyond goals (T-943, D-118). Each is its own
 * module with its own coverage: a season whose goals carry no assist is
 * `not_supplied` for assists, never a board of zeros; clean sheets are
 * `limited` when some finished matches have no line-up naming a starting
 * goalkeeper. `leaders_filter`'s floor applies to every board; `unproven`
 * counts, per board, the players left out because their minutes cannot show
 * it.
 */
export interface LeaderBoards {
  assists: Covered<AssistLeader[]>;
  clean_sheets: Covered<CleanSheetLeader[]>;
  /** Players with at least one yellow card, ranked by yellows (T-1441). */
  yellow_cards: Covered<CardLeader[]>;
  /** Players with at least one red card, ranked by reds (T-1441). */
  red_cards: Covered<CardLeader[]>;
  unproven: { assists: number; clean_sheets: number; yellow_cards: number; red_cards: number };
}

/**
 * Where a season's scorers, assists and cards come from (T-1441, D-232):
 * `recorded` is counted from the incidents and line-ups we store, whole or
 * partly; `provider_totals` is API-Football's own season totals
 * (`player_season_stat`, T-1431), used only for a season of which we store no
 * incident at all, and by construction `limited` (only the players the
 * provider has been asked about appear). The clean-sheets board is always
 * `recorded`.
 */
export type LeadersSource = 'recorded' | 'provider_totals';

export interface SeasonFixture {
  id: string;
  kickoff_at: string;
  status: string;
  round: string | null;
  /**
   * `source`: who linked this match to the stage (`fixture.stage_source`,
   * T-2008, D-480). `editor`: an administrator did, and the provider's
   * `round` is not a second name for it (T-2191). Optional: a builder that
   * does not read it says nothing.
   */
  stage: { id: string; name: string; source?: StageSource } | null;
  /**
   * `crest`: from our own origin (T-1617), on the competition, team and
   * player pages' lists; absent where a builder does not attach media.
   */
  home: { id: string; name: string; short_name: string | null; crest?: EntityMedia };
  away: { id: string; name: string; short_name: string | null; crest?: EntityMedia };
  /** Full time when known, else the current score, else null. */
  score: { home: number; away: number } | null;
  /**
   * True when the match's stored scores contradict one another (T-2011,
   * D-481, the guard of D-414): `score` is then withheld (null) and the list
   * says the score is unclear. Absent where a builder does not derive it.
   */
  score_unclear?: boolean;
  /**
   * A qualifying match, before the season's main competition (T-1394,
   * D-209): in a `qualifying` stage, or kicked off before the first match of
   * the season's league or group stage. Set on the competition page's lists
   * only, where the season's figures leave these matches out and say so.
   */
  qualifying?: boolean;
  /**
   * `awaiting_update` when the match is still `scheduled` more than three
   * hours after its kick-off (T-1710, D-343), or at once while the provider
   * refuses every request (T-2198, D-534), derived by the API when it
   * answers, as on a score card; else `null`. Only that word is set on these
   * lists: a live match's staleness is the scores answer's. Absent where a
   * builder does not derive it.
   */
  freshness?: Freshness | null;
  /**
   * True when the match was ever in play (`fixture.first_live_at` is set),
   * whatever its kick-off and status now (T-2047, D-493): picks on it are
   * locked, as the database has it, even when it is back on the calendar.
   * Absent where a builder does not derive it; the page then judges by
   * kick-off and status.
   */
  ever_in_play?: boolean;
}

// ---------------------------------------------------------------------------
// Knockout bracket (blueprint 5.1, T-630): the UEFA cups' rounds after the
// league stage, built from stored fixtures only. A round nobody has drawn is
// said to be undrawn; a tie is never invented to fill it.
// ---------------------------------------------------------------------------

/** The knockout rounds in the order they are played. */
export const KNOCKOUT_ROUNDS = [
  'round_of_32',
  'knockout_playoff',
  'round_of_16',
  'quarter_final',
  'semi_final',
  'final',
] as const;
export type KnockoutRoundKey = (typeof KNOCKOUT_ROUNDS)[number];

export interface KnockoutTeam {
  id: string;
  name: string;
  short_name: string | null;
}

export interface KnockoutLeg {
  fixture_id: string;
  /** 1 or 2 in a two-legged tie; 1 for a single match. */
  leg: number;
  kickoff_at: string;
  status: string;
  home: KnockoutTeam;
  away: KnockoutTeam;
  /** The score after extra time when one was played; null until there is one. */
  score: { home: number; away: number } | null;
  /** Whether our records hold an extra-time score for this match. */
  after_extra_time: boolean;
  /** The shoot-out, when there was one. */
  penalties: { home: number; away: number } | null;
  /**
   * The match's stored scores contradict one another (T-2011, D-481, the
   * guard of D-414): `score` is withheld (null) and `after_extra_time` is
   * false, so no number of it is printed or summed into an aggregate.
   */
  score_unclear: boolean;
}

export interface KnockoutTie {
  /** The two teams, the first leg's hosts first. */
  teams: [KnockoutTeam, KnockoutTeam];
  /** Every match of the tie our records hold, in kick-off order. */
  legs: KnockoutLeg[];
  /**
   * Goals over the whole tie, in the order of `teams`; null until every leg
   * the round plays is finished. Null for a single-match round.
   */
  aggregate: [number, number] | null;
  /** Null until the finished legs decide the tie. */
  winner: KnockoutTeam | null;
  /** How the tie was decided; null while it is not. */
  decided_by: 'score' | 'aggregate' | 'penalties' | null;
}

export interface KnockoutRound {
  key: KnockoutRoundKey;
  /**
   * `drawn` — at least one tie of the round is in our records;
   * `not_drawn` — the season is still running and nothing of this round exists yet;
   * `not_supplied` — the round should exist (a later one does, or the season is over)
   * but our records hold none of its matches.
   */
  state: 'drawn' | 'not_drawn' | 'not_supplied';
  /** Matches per tie: 2, or 1 for the final. */
  legs: 1 | 2;
  /** Ties the round has in the format; more than `ties.length` means some are not known yet. */
  expected_ties: number;
  ties: KnockoutTie[];
}

export interface KnockoutBracket {
  rounds: KnockoutRound[];
}

/** `GET /competitions/:id?season=`. */
export interface CompetitionPage {
  competition: {
    id: string;
    name: string;
    /**
     * The name in the language the reader asked for (`?locale=`), or `null`
     * when nobody has written one (T-303). Beside `name`, never in its place:
     * the canonical name is the entity's, and a page that shows the localised
     * one still knows what it is a name for.
     */
    localised_name: string | null;
    short_name: string | null;
    kind: 'league' | 'cup' | 'super_cup' | 'qualifying' | 'friendly';
    scope: 'domestic' | 'continental' | 'international';
    gender: 'men' | 'women';
    age_group: string;
    tier: number | null;
    country: CountryRef | null;
    /** The competition's logo from our own origin (T-1320). */
    logo?: EntityMedia;
  };
  /** Newest first. */
  seasons: SeasonSummary[];
  /** The selected season: `?season=`, else the current one, else the newest. */
  season: SeasonSummary & { stages: StageSummary[] };
  /** League table over the season's league-stage results. */
  table: Covered<TableRow[]>;
  /**
   * Every group's table of the season's group stages (T-1336), in stage
   * order then group order; null for a season with no group stage, whose
   * page is `table` alone as before. `not_supplied` when a group stage
   * exists but no match of it carries a group yet.
   */
  group_tables: Covered<GroupTable[]> | null;
  /**
   * The conference tables of a league split into them (T-1671, D-319), by
   * name; null for any other season, whose page is as before. `table` stays
   * the overall table. `limited` when a club playing in the league is in no
   * conference the provider's tables named.
   */
  conference_tables: Covered<ConferenceTable[]> | null;
  /**
   * The matches of `fixtures` in play that `table` counts once they finish
   * (T-2091), by the table's own rule: a play-off or a cup tie never reaches
   * it, though the feed may not have named its stage yet (D-325).
   */
  table_live?: string[];
  /**
   * The season's qualification and relegation places from the committed
   * list (T-1167, D-171), or why there are none.
   */
  zones: LeagueZones;
  /** Finished matches, most recent first. */
  results: SeasonFixture[];
  /** Everything not finished, soonest first. */
  fixtures: SeasonFixture[];
  /** Top goalscorers from recorded goals, behind `leaders_filter` when one is asked for. */
  leaders: Covered<Leader[]>;
  leaders_filter: LeadersFilter;
  /** Assists, clean sheets and yellow and red cards, each its own module (T-943, T-1441). */
  boards: LeaderBoards;
  /** Where the scorers, assists and cards come from (T-1441). */
  leaders_source: LeadersSource;
  /**
   * The knockout rounds for a continental cup (T-630); null for a
   * competition that does not play them.
   */
  bracket: KnockoutBracket | null;
  /** The season's declared coverage per module. */
  coverage: Record<string, CoverageState>;
  /** Newest change to any fixture of the season; null when none is stored. */
  last_updated_at: string | null;
  /**
   * When the season's whole fixture list was last answered by the provider,
   * changed or not (T-1633, D-296; D-189's check for a whole list): the
   * newest whole-season ask across providers. Null when none is recorded.
   * `last_updated_at` stays the last change.
   */
  last_checked_at?: string | null;
}

/**
 * `GET /competitions/:id/table` (T-1460): the competition, the selected
 * season and its league table with the crests -- what the homepage's top
 * five and the lead match's places read -- without the page's fixtures,
 * leaders, boards and group tables, which it never shows.
 */
export type CompetitionTable = Pick<CompetitionPage, 'competition' | 'table'> & {
  season: SeasonSummary;
  /** What the rows are counted from: `?counts=` as it was understood. */
  counts: TableCount;
};

/**
 * What a league table is counted from (T-2420): every match, each club's home
 * or away matches alone, or each club's last five. Only `all` is the table the
 * league goes by: no place in another earns or costs anything, so no zone is
 * ever marked on one.
 */
export const TABLE_COUNTS = ['all', 'home', 'away', 'form'] as const;
export type TableCount = (typeof TABLE_COUNTS)[number];

// ---------------------------------------------------------------------------
// Team page (blueprint 5.2, T-036): overview, current competitions with the
// table context, next and previous match, fixtures and results, squad,
// follower count.
// ---------------------------------------------------------------------------

/** A fixture as the team page lists it: the competition and season named, since the list spans them. */
export interface TeamFixture extends SeasonFixture {
  /** `logo`: from our own origin (T-1617); absent where a builder does not attach media. */
  competition: { id: string; name: string; short_name: string | null; logo?: EntityMedia };
  season: { id: string; label: string };
}

/**
 * How strong the opponent of a coming match is at that ground, counted from
 * the league table (T-2426, D-654): its points a match this season, moved by
 * the league's own gap between home and away. It is the same for every club
 * that meets it there, it is a chance of nothing, and it is not the model's
 * forecast (rule 6). A changed number of the rule is a new `rule`.
 */
export interface OpponentLevel {
  rule: 'opponent-level@1';
  /** The third of the league's clubs, each at home and away, it falls in. */
  level: 'harder' | 'middle' | 'easier';
  /** What the reader can check in the table: the opponent's place, points a match and matches. */
  position: number;
  points_per_match: number;
  played: number;
}

/**
 * Why a coming match has no level: `outside_table` where the match is not one
 * of a league's one table (a cup, its league phase included, a play-off, a
 * league played in groups); `few_matches` while the opponent, or the league,
 * has too few finished ones.
 */
export type OpponentLevelReason = 'outside_table' | 'few_matches';

/** The level under its coverage: `limited` while the opponent has played five to nine. */
export interface OpponentLevelModule extends Covered<OpponentLevel> {
  reason: OpponentLevelReason | null;
}

/** A fixture on the team page's own lists (T-632): the extra time and the shoot-out said. */
export interface TeamPageFixture extends TeamFixture {
  /** The opponent's level (T-2426), on a match to come only; absent from an older API. */
  opponent_level?: OpponentLevelModule;
  /**
   * `score` is the latest we hold: after extra time where it was played, as
   * the bracket reads it (T-632), so the result letter agrees with the
   * team's figures. True when an extra-time score is on record.
   */
  after_extra_time: boolean;
  /** The shoot-out, when there was one; it decides the tie, not the match (a draw). */
  penalties: { home: number; away: number } | null;
}

/** Where the team stands: its row and up to two neighbours either side. */
export interface TableContext {
  position: number;
  /** Rows on the whole table. */
  total: number;
  points: number;
  rows: TableRow[];
}

/**
 * The kinds of competition, as our catalogue records them (never a
 * provider's word for it).
 */
export type CompetitionKind = 'league' | 'cup' | 'super_cup' | 'qualifying' | 'friendly';

/** Where a competition is played from: one country, one confederation, or the world. */
export type CompetitionScope = 'domestic' | 'continental' | 'international';

/**
 * The groups of a club's competitions, first to last (T-1764, D-379): the
 * domestic league, then continental and international competitions (a
 * league or a cup), then domestic cups, super cups, qualifying competitions
 * and friendlies. One rule for every reader that has to choose "the first"
 * competition: the API's order of a team page (`teamSeasonOrder`) and the
 * player comparison's default (T-1857).
 */
export function competitionOrderGroup(kind: CompetitionKind, scope: CompetitionScope): number {
  if (kind === 'league' && scope === 'domestic') return 0;
  if ((kind === 'league' || kind === 'cup') && scope !== 'domestic') return 1;
  if (kind === 'cup') return 2;
  if (kind === 'super_cup') return 3;
  if (kind === 'qualifying') return 4;
  return 5;
}

export interface TeamCompetition {
  /**
   * `logo`: from our own origin (T-1617). `kind` and `scope` (T-1764,
   * D-379): our catalogue's own fields, the ones `TeamPage.competitions` is
   * ordered by.
   */
  competition: {
    id: string;
    name: string;
    short_name: string | null;
    kind: CompetitionKind;
    scope: CompetitionScope;
    logo?: EntityMedia;
  };
  season: { id: string; label: string; is_current: boolean };
  context: Covered<TableContext>;
  /**
   * Whether this competition's season has a table (T-1764, D-379), by the
   * competition page's own rules: a league always does; a season with a
   * group stage has its group tables; a continental cup has a league phase
   * or groups before its knockout rounds, held or not; anything else when
   * the season's table holds rows. False only for a cup played in knockout
   * rounds alone -- that is its format, not missing data, so the page names
   * it a cup with no table rather than "not supplied". True with
   * `context.data` null is a table that does not place the club (a group
   * table, which `context` does not slice, or one we do not hold): that one
   * is said as missing data.
   */
  has_table: boolean;
}

export type SquadPosition = 'goalkeeper' | 'defender' | 'midfielder' | 'forward';

export interface SquadPlayer {
  /** `photo`: from our own origin (T-1321). */
  person: { id: string; name: string; photo?: EntityMedia };
  shirt_number: number | null;
  position: SquadPosition | null;
  on_loan: boolean;
  /**
   * ISO 8601 date the spell began; `null` for a player who is in the club's
   * squad listing without a spell of ours, since a listing does not say when
   * they joined (T-1428).
   */
  since: string | null;
  /**
   * Minutes for this team in the seasons the page covers (T-824), under
   * T-823's rule. `matches` zero means no line-up of ours names the player.
   */
  minutes: PlayerSeasonMinutes;
}

/**
 * Team statistics averaged per match on the team page (T-632), from the
 * team's own side of `fixture_stat`. A closed list, in display order.
 */
export const TEAM_AVERAGE_METRICS = [
  'possession_pct',
  'shots',
  'shots_on_target',
  'corners',
  'fouls',
  'pass_accuracy_pct',
  'expected_goals',
] as const;
export type TeamAverageMetric = (typeof TEAM_AVERAGE_METRICS)[number];

/** Results and goals over one split (home, away or both) of the counted matches. */
export interface TeamSplitRecord {
  played: number;
  won: number;
  /** Includes a match decided by a penalty shoot-out: the shoot-out is not a result. */
  drawn: number;
  lost: number;
  /** After extra time where it was played; never the shoot-out. */
  goals_for: number;
  goals_against: number;
  clean_sheets: number;
}

/** One statistic averaged per match, per split. */
export interface TeamStatAverage {
  metric: TeamAverageMetric;
  /**
   * `available` — every counted match holds the figure, so all three averages
   * are complete; `limited` — some do, and a split is averaged only when every
   * one of its matches holds it; `not_supplied` — none does.
   */
  coverage: 'available' | 'limited' | 'not_supplied';
  /** Counted matches holding the figure, per split. */
  matches_with_figure: { home: number; away: number; total: number };
  /**
   * The mean over every match of the split, rounded to two places; null when
   * the split has no match or any of its matches lacks the figure — never a
   * partial average presented as complete.
   */
  home: number | null;
  away: number | null;
  total: number | null;
}

/**
 * A team's figures in one competition's season (blueprint 5.2, T-632),
 * computed from our stored finished fixtures only.
 */
export interface TeamCompetitionSplits {
  competition: { id: string; name: string; short_name: string | null };
  season: { id: string; label: string; is_current: boolean };
  home: TeamSplitRecord;
  away: TeamSplitRecord;
  total: TeamSplitRecord;
  /** Counted matches that went to a shoot-out (in `drawn`). */
  penalty_shootouts: number;
  /** Finished matches we hold no score for: not counted anywhere above. */
  finished_without_score: number;
  /** One entry per `TEAM_AVERAGE_METRICS`, in that order; empty when nothing is counted. */
  averages: TeamStatAverage[];
  /** Newest change to a counted match; null when none is counted. */
  last_updated_at: string | null;
}

/** A club's scorer in one competition's season (T-1528): goals for this club only. */
export interface TeamScorer {
  /** `photo`: from our own origin (T-1321). */
  person: { id: string; name: string; photo?: EntityMedia };
  goals: number;
}

/**
 * The club's top scorer in one competition's season (T-1528, D-275), counted
 * as the competition page counts its scorers: our recorded goal incidents of
 * the main competition (D-209, D-232), goals for this club only. `scorers` is
 * every player level on the most goals, by name; empty when the club has no
 * recorded goal. Its coverage is the season's scorers' coverage: `limited`
 * while the season's recorded goals fall short of its scores, `not_supplied`
 * when no incidents are held for the season.
 */
export interface TeamTopScorers {
  competition: { id: string; name: string; short_name: string | null };
  season: { id: string; label: string; is_current: boolean };
  scorers: Covered<TeamScorer[]>;
}

/** `GET /teams/:id`. */
export interface TeamPage {
  team: {
    id: string;
    name: string;
    /**
     * The name in the language the reader asked for (`?locale=`), or `null`
     * when nobody has written one (T-303). Beside `name`, never in its place:
     * the canonical name is the entity's, and a page that shows the localised
     * one still knows what it is a name for.
     */
    localised_name: string | null;
    short_name: string | null;
    code: string | null;
    kind: 'club' | 'national';
    gender: 'men' | 'women';
    age_group: string;
    founded_year: number | null;
    country: CountryRef | null;
    venue: { id: string; name: string; city: string | null; capacity: number | null } | null;
    /** The team's crest from our own origin (T-1320). */
    crest?: EntityMedia;
    /**
     * The club's colour, `#rrggbb` (T-1418, D-218): derived from the shirts it
     * wore at home, or set by an editor. Absent or null when none is known.
     * For the top band of the club page only (D-204).
     */
    colour?: string | null;
  };
  /**
   * Competitions with a current season, or one the team still has matches in,
   * in the page's order (T-1764, D-379), so "the first" is the club's main
   * competition: the domestic league first (top tier first where tiers are
   * recorded), then continental and international competitions (league or
   * cup), then domestic cups, then super cups, then qualifying competitions,
   * then friendlies. Within a group: a current season before an older one
   * still being played, then the tier (unrecorded last), then the name, then
   * the newest season, then the id -- the same answer every time.
   * `splits` and `top_scorers` follow this order.
   */
  competitions: TeamCompetition[];
  /** The soonest match still to play (`stillToPlay`, T-1560), and the most recent finished one. */
  next_match: TeamPageFixture | null;
  previous_match: TeamPageFixture | null;
  /** Not finished, soonest first; finished, newest first. Across the seasons above. */
  fixtures: TeamPageFixture[];
  results: TeamPageFixture[];
  /** Open player spells. Derived from our own records: `not_supplied` when none. */
  squad: Covered<SquadPlayer[]>;
  /**
   * Home / away / total figures per competition (T-632), one entry per
   * `competitions` entry and in the same order.
   */
  splits: TeamCompetitionSplits[];
  /**
   * The top scorer per competition (T-1528), one entry per `competitions`
   * entry and in the same order. Optional: an API older than T-1528 does not
   * send it, which reads as `not_supplied`.
   */
  top_scorers?: TeamTopScorers[];
  /** The coach named on the team's most recent line-up (T-944, D-119). */
  manager: TeamManager;
  /**
   * The head coach by the provider's coaches endpoint (T-1439, D-230).
   * Optional: an API older than T-1439 does not send it, which reads as
   * `not_supplied`.
   */
  head_coach?: Covered<TeamHeadCoach>;
  /**
   * Where the club plays at home this season when no home ground is recorded
   * for it (`team.venue` null; T-1394, D-209): the ground most of its home
   * matches of the current seasons name, read from those fixtures, with how
   * many of the home matches that name a ground it was. A fact about those
   * matches, never stored as the club's ground. Null when a ground is
   * recorded, or when no such match names one.
   */
  fixture_ground?: {
    venue: { id: string; name: string; city: string | null };
    matches: number;
    home_matches: number;
  } | null;
  followers: number;
  /** Newest change to any of the team's matches on the page; null when none is stored. */
  last_updated_at: string | null;
  /**
   * When every match on the page was last answered by the provider, changed
   * or not (T-1633, D-296): per season the newest whole-season ask across
   * providers, the oldest of those over the page's seasons. Null when a
   * season has none. `last_updated_at` stays the last change.
   */
  last_checked_at?: string | null;
  /**
   * Set only when the id asked for is a club merged into another (a
   * tombstone, T-2013, D-483): the survivor's id. The rest of the page is
   * then the survivor's, as D-453 has it for persons; the web redirects
   * permanently to the survivor's page.
   */
  moved_to?: string;
}

/**
 * The team's manager (blueprint 5.2, T-944, D-119): the coach the feed named
 * on the team's most recent stored line-up -- a fact about that match, never
 * a guess about the club. `coach` is `not_supplied` when that line-up names
 * no coach, or when no line-up of the team is stored (`lineup_fixture` null).
 */
export interface TeamManager {
  coach: Covered<{ id: string; name: string }>;
  /** The match whose line-up was read; null when the team has no stored line-up. */
  lineup_fixture: { id: string; kickoff_at: string } | null;
}

// ---------------------------------------------------------------------------
// Player page (blueprint 5.3, T-037): identity, current team, career spells,
// a record per season and competition from line-ups and incidents, and the
// recent-match log. Every lineup, squad and scorer name links here.
// ---------------------------------------------------------------------------

export interface PlayerSpell {
  team: {
    id: string;
    name: string;
    short_name: string | null;
    /** The club's colour (T-1418, D-218), for the player page's band; absent or null when none is known. */
    colour?: string | null;
    /** The club's crest from our own origin (T-1617); absent where a builder does not attach media. */
    crest?: EntityMedia;
  };
  /** ISO 8601 dates; `end_date` null while the spell is open. */
  start_date: string;
  end_date: string | null;
  shirt_number: number | null;
  position: SquadPosition | null;
  on_loan: boolean;
}

/** What our line-ups and incidents say about one season with one team in one competition. */
export interface PlayerSeasonRecord {
  season: { id: string; label: string };
  /**
   * `kind` and `scope` (T-1857, D-379): our catalogue's own fields, the ones
   * the player comparison orders a season's competitions by
   * (`competitionOrderGroup`), so it opens on the domestic league rather than
   * a cup. Always sent by the API; optional like the page's other later
   * additions.
   */
  competition: {
    id: string;
    name: string;
    short_name: string | null;
    kind?: CompetitionKind;
    scope?: CompetitionScope;
  };
  /** `crest`: from our own origin (T-1617). */
  team: { id: string; name: string; crest?: EntityMedia };
  starts: number;
  /** Named on the bench and brought on. */
  sub_appearances: number;
  /**
   * Matches in which no line-up we hold names the player, but an event
   * proves he played: a goal of his, or his coming on (T-2220, D-537). A
   * card alone proves nothing (the bench is booked too). In neither count
   * above, so with any the appearances are "at least"; the row's goals,
   * assists and cards include theirs, their minutes are not known. Absent
   * is zero.
   */
  events_only?: number;
  goals: number;
  assists: number;
  yellow_cards: number;
  red_cards: number;
  /** Minutes played, from the feed's per-player statistics (T-823). */
  minutes: PlayerSeasonMinutes;
}

/**
 * Minutes in one season row (T-823), from the feed's per-match `minutes`
 * (`fixture_player_stat`), never estimated from starts. The matches that
 * should carry minutes are the ones the player played: a start, a
 * substitution on, or minutes above zero on record.
 *
 * - `available`: every one of them has minutes, and `total` is their sum
 *   (zero when the player was only an unused substitute).
 * - `limited`: some do and some do not; `total` is null, because the sum of
 *   the matches that have them is smaller than the season and must not be
 *   read as it. `supplied_minutes` is that sum, for a reader told it is
 *   "at least" and over how many matches.
 * - `not_supplied`: the player played and the feed sent minutes for none of
 *   those matches.
 */
export interface PlayerSeasonMinutes {
  coverage: 'available' | 'limited' | 'not_supplied';
  total: number | null;
  /** Matches the player played in (see above). */
  matches: number;
  /** Of those, how many carry the feed's minutes. */
  matches_with_minutes: number;
  /** The sum over `matches_with_minutes`: the whole season only when `available`. */
  supplied_minutes: number;
}

export interface PlayerMatch {
  /**
   * The latest score, after extra time where it was played, and the
   * shoot-out beside it -- as the team page reads it (T-822).
   */
  fixture: TeamPageFixture;
  team: { id: string; name: string };
  role: 'starter' | 'bench';
  /** For a bench role: whether a substitution brought the player on. */
  came_on: boolean;
  goals: number;
  assists: number;
  yellow_cards: number;
  red_cards: number;
  /**
   * The player's expected goals in this match from their one source
   * (T-1432, D-224), named so a reader is told whose figures they are. Null
   * when that source has none for the player in this match; a figure missing
   * from `figures` was not supplied, never 0.
   */
  expected_goals: {
    source: ExpectedGoalsSource;
    figures: Partial<Record<ExpectedGoalsMetric, number>>;
  } | null;
}

/** A player's position and its source (T-1603). */
export interface PlayerPosition {
  value: SquadPosition;
  basis: 'spell' | 'squad' | 'lineup';
}

/** A team as the player page's header and the compare page name it (T-1629). */
export interface PlayerTeamRef {
  id: string;
  name: string;
  short_name: string | null;
  /** The club's colour (T-1418), when one is known. */
  colour?: string | null;
  /** The crest from our own origin (T-1617). */
  crest?: EntityMedia;
}

/**
 * The club our records last place the player at (T-1629, D-295), and what
 * says so. Only a club: a national team is `PlayerPage.national_team`.
 *
 * - `spell`: an open spell (`since` its start).
 * - `squad`: the provider's current squad list of the club (`since` the day we
 *   read it).
 * - `transfer`: a move into the club the provider recorded (`since` its day),
 *   newer than his last line-up for another club.
 * - `lineup`: his latest line-up for a club (`since` that match's day): what he
 *   played for, not a registration.
 *
 * Without an open spell, the newest of the other three wins; a line-up wins a
 * tie, being a match he was named for.
 */
export interface PlayerClub {
  team: PlayerTeamRef;
  basis: 'spell' | 'squad' | 'transfer' | 'lineup';
  /** `YYYY-MM-DD`. */
  since: string;
  /** On loan there, as the spell or the provider's latest move into the club says. */
  on_loan: boolean;
}

/** The senior national team the player was last named for in a line-up (T-1629). */
export interface PlayerNationalTeam {
  team: PlayerTeamRef;
  /** That line-up's match day, `YYYY-MM-DD`. */
  last_lineup: string;
}

/** `GET /players/:id`. */
export interface PlayerPage {
  person: {
    id: string;
    full_name: string;
    known_as: string | null;
    /**
     * The name in the language the reader asked for (`?locale=`), or `null`
     * when nobody has written one (T-303). Beside `name`, never in its place:
     * the canonical name is the entity's, and a page that shows the localised
     * one still knows what it is a name for.
     */
    localised_name: string | null;
    /** ISO 8601 date, when recorded. */
    date_of_birth: string | null;
    nationality: CountryRef | null;
    height_cm: number | null;
    preferred_foot: 'left' | 'right' | 'both' | null;
    /** The player's photo from our own origin (T-1320). */
    photo?: EntityMedia;
  };
  current_spell: PlayerSpell | null;
  /**
   * Where the player plays (T-1603), and what says so: the open spell's
   * position, else the newest squad listing's (both `available`), else the
   * position the player held most often in their last ten line-ups
   * (`limited`: what they played, not what they are registered as).
   * `not_supplied` when none of the three names one; never guessed. Always
   * sent, optional for older readers.
   */
  position?: Covered<PlayerPosition>;
  /**
   * The player's club and what says so (T-1629, D-295): `available` from a
   * spell, a squad list or a recorded move, `limited` from a line-up,
   * `not_supplied` when nothing names a club. Always sent, optional for older
   * readers, who read `current_spell` and the latest line-up instead.
   */
  club?: Covered<PlayerClub>;
  /** His senior national team by his latest line-up for one; null when none names him (T-1629). */
  national_team?: PlayerNationalTeam | null;
  /** Newest first. */
  spells: PlayerSpell[];
  /** Newest season first. Derived from line-ups: `not_supplied` when the player is in none. */
  record: Covered<PlayerSeasonRecord[]>;
  /** The last matches the player was named for, newest first. */
  recent_matches: Covered<PlayerMatch[]>;
  /** Whether the feed lists the player out or doubtful for their team's next match (T-1007, D-127). */
  availability: PlayerAvailability;
  last_updated_at: string | null;
  /**
   * Set only when the id asked for is a merged-away duplicate (a tombstone,
   * T-1865a, D-446 point 7, D-453): the survivor's id. The rest of the page is
   * then the survivor's, so a reader that ignores this field still shows the
   * right person; the web redirects permanently to the survivor's page.
   */
  moved_to?: string;
}

/**
 * Why a player's availability says nothing (T-1007, D-127).
 *
 * - `no_team`: no open spell and no stored line-up names the player, so there
 *   is no team whose next match to read.
 * - `no_next_match`: the team has no scheduled match ahead in our records.
 * - `not_asked`: the feed has not yet been asked who misses that match; an
 *   empty list nobody asked for is not "not listed" (T-103).
 */
export type PlayerAvailabilityReason = 'no_team' | 'no_next_match' | 'not_asked';

/**
 * What the feed says about one player for one match, as the key players'
 * `KeyPlayerAvailability` says it: `out` or `doubtful` as the feed lists
 * them, `not_listed` when the feed was asked and does not list the player.
 * Never "fit": the feed never says that (T-103).
 */
export interface PlayerAvailabilityListing {
  status: 'out' | 'doubtful' | 'not_listed';
  kind: 'injury' | 'suspension' | 'illness' | 'other' | null;
  /** The feed's own words for the reason, when it gave any; English whatever the reader's language. */
  reason: string | null;
  /** The reason in our words (T-1601); always sent, optional for older readers. */
  reason_code?: AbsenceReasonCode | null;
  /** When the feed first said this, or last changed it; `null` when not listed. */
  reported_at: string | null;
}

/**
 * The player page's current availability (blueprint 5.3, T-1007, D-127): the
 * team's next scheduled match and what the feed's absence list says about the
 * player for it. `listing.last_updated_at` is when the feed was last asked.
 */
export interface PlayerAvailability {
  /**
   * The team read: an open spell's (`spell`), else the team of the latest
   * stored line-up that names the player (`lineup`). With several open spells,
   * the one whose next match comes first.
   */
  team: { id: string; name: string; short_name: string | null; basis: 'spell' | 'lineup' } | null;
  fixture: {
    id: string;
    kickoff_at: string;
    opponent: { id: string; name: string; short_name: string | null } | null;
  } | null;
  listing: Covered<PlayerAvailabilityListing>;
  reason: PlayerAvailabilityReason | null;
}
