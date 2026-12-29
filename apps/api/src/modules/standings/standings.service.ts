import { Injectable } from '@nestjs/common';
import {
  DEFAULT_RANKING,
  leagueRankingFor,
  leagueZonesFor,
  type ConferenceTable,
  type CoverageState,
  type Covered,
  type GroupTable,
  type LeagueZoneEntry,
  type LeagueZones,
  type TableCount,
  type TableCriterion,
  type TableRow,
} from '@fmip/contracts';
import leagueZoneList from '@fmip/contracts/zones/league-zones.json';
import { covered } from '../fixtures/fixtures.service';
import {
  PostgresStandingsStore,
  type BoardRow,
  type IncidentTally,
  type Scorer,
  type StageSpan,
} from './internal/standings-store';
import { opponentLevels, type OpponentLevels } from './internal/opponent-level';
import { rankGroup, rankTable, type Result } from './internal/table';

// The module's public surface. Other modules import from this file only.
export { FORM_WINDOW, rankGroup, rankTable, type Result } from './internal/table';
export { OUTSIDE_TABLE, type OpponentLevels } from './internal/opponent-level';
export type { BoardRow, IncidentTally, Scorer, StageSpan } from './internal/standings-store';

/** The boards beyond goals as the standings boundary knows them (T-943): no minutes yet. */
export interface Boards {
  assists: Covered<BoardRow<{ assists: number }>[]>;
  clean_sheets: Covered<BoardRow<{ clean_sheets: number; starts_in_goal: number }>[]>;
  cards: Covered<BoardRow<{ yellow_cards: number; red_cards: number }>[]>;
}

/** The committed league list (T-1167, D-171): zones and, for a few leagues, their ranking. */
const LEAGUE_LIST = leagueZoneList as LeagueZoneEntry[];

/** Rows each leader table shows (T-1441: twenty; ties at the cut-off are broken, not all shown). */
export const LEADERS_LIMIT = 20;

/** One group of a group stage as it stands (T-1333; T-1336 adds what the page needs). */
export interface SeasonGroupTable {
  stageId: string;
  stageName: string;
  name: string;
  /** Ranked over the group's finished matches; every team at nought when none is. */
  rows: TableRow[];
  /** Every team of the group, by name. */
  teams: TableRow['team'][];
  /** Finished matches the rows are counted from. */
  counted: number;
  lastUpdatedAt: string | null;
}

/**
 * The standings boundary (02-architecture.md, T-035): league tables and
 * statistical leaders computed from the results and incidents the fixtures
 * boundary stores (D-038). Each answer carries the season's declared coverage
 * for its module, so an empty table is `not_supplied`, never a blank grid.
 */
@Injectable()
export class StandingsService {
  constructor(private readonly store: PostgresStandingsStore) {}

  /**
   * The league table of a season's league stage, or the honest absence of one;
   * with `counts` (T-2420), counted from the clubs' home, away or last five matches.
   */
  async table(seasonId: string, counts: TableCount = 'all'): Promise<Covered<TableRow[]>> {
    return (await this.counted(seasonId, counts)).table;
  }

  /** The league table, and how strong each of its clubs is as an opponent (T-2426, D-654): one read. */
  async tableWithLevels(
    seasonId: string,
  ): Promise<{ table: Covered<TableRow[]>; levels: OpponentLevels }> {
    const { results, table } = await this.counted(seasonId, 'all');
    return { table, levels: opponentLevels(results, table) };
  }

  /** Which of these matches a league's table counts, or will: a play-off or a tie is not one (T-2426). */
  matchesOfTable(fixtureIds: readonly string[]): Promise<Set<string>> {
    return this.store.matchesOfTable(fixtureIds);
  }

  private async counted(
    seasonId: string,
    counts: TableCount,
  ): Promise<{ results: Result[]; table: Covered<TableRow[]> }> {
    const [{ results, lastUpdatedAt }, participants, declared, ranking] = await Promise.all([
      this.store.leagueResults(seasonId),
      this.store.leagueParticipants(seasonId),
      this.store.declared(seasonId, 'standings'),
      this.ranking(seasonId),
    ]);
    const rows = results.length === 0 ? [] : rankTable(results, participants, ranking, counts);
    return { results, table: covered(rows, rows.length === 0, declared, lastUpdatedAt) };
  }

  /**
   * Every group table of a season's group stages as it stands (T-1333), each
   * group ranked on its own; the standings job compares the provider's group
   * tables with these, row by row. Empty when no fixture carries a group.
   */
  async groupTables(seasonId: string): Promise<SeasonGroupTable[]> {
    const groups = await this.store.seasonGroups(seasonId);
    return Promise.all(
      groups.map(async (group) => {
        const [{ results, lastUpdatedAt }, participants] = await Promise.all([
          this.store.groupResults(group.stageId, group.name, null),
          this.store.groupParticipants(group.stageId, group.name),
        ]);
        return {
          ...group,
          rows: rankGroup(results, participants),
          teams: participants,
          counted: results.length,
          lastUpdatedAt,
        };
      }),
    );
  }

  /**
   * The competition page's group tables (T-1336): every group of the
   * season's group stages, ranked exactly as `groupTables` ranks them (the
   * match centre's group line counts the same matches), under the season's
   * declared standings coverage. A group none of whose matches is finished
   * has no positions yet: its rows are empty and its teams are listed, never
   * a grid of noughts ordered by name. No group known at all is the honest
   * absence of the module, not an empty list. A group stage a later one
   * has replaced (T-1668: Argentina's Apertura once the Clausura is under way)
   * is marked `superseded`, so the page opens on the stage being played.
   */
  async groupStandings(seasonId: string): Promise<Covered<GroupTable[]>> {
    const [groups, declared, spans] = await Promise.all([
      this.groupTables(seasonId),
      this.store.declared(seasonId, 'standings'),
      this.store.groupStageSpans(seasonId),
    ]);
    return groupStandingsModule(groups, declared, supersededStages(spans));
  }

  /**
   * The conference tables of a league split into them (T-1671, D-319): each
   * conference the standings job read from the provider's tables, its clubs
   * ranked over every finished league match they played -- the ones against
   * the other conference included -- as the overall table counts them. Null
   * for a season with no conference, whose page is the league table alone.
   */
  async conferenceStandings(seasonId: string): Promise<Covered<ConferenceTable[]> | null> {
    const conferences = await this.store.seasonConferences(seasonId);
    if (conferences.length === 0) return null;
    const [{ results, lastUpdatedAt }, participants, declared, ranking] = await Promise.all([
      this.store.leagueResults(seasonId),
      this.store.leagueParticipants(seasonId),
      this.store.declared(seasonId, 'standings'),
      this.ranking(seasonId),
    ]);
    return conferenceStandingsModule(
      conferences,
      results,
      participants,
      declared,
      lastUpdatedAt,
      ranking,
    );
  }

  /**
   * How a season's league table and conference tables rank clubs (T-1674,
   * D-323): the order its entry in the committed league list gives (MLS 2026:
   * wins after points), else points, goal difference, goals scored. Group
   * tables keep the default.
   */
  async ranking(seasonId: string): Promise<readonly TableCriterion[]> {
    const key = await this.store.listKey(seasonId);
    return key === null
      ? DEFAULT_RANKING
      : leagueRankingFor(LEAGUE_LIST, key.competition, key.label);
  }

  /**
   * The season's zones from the committed list (T-1167, D-171), looked up by
   * the season's stored label: a calendar-year season shown as "2026" is
   * listed as "2026/27" (T-1674 found the page asking for "2026").
   */
  async zones(seasonId: string): Promise<LeagueZones> {
    const key = await this.store.listKey(seasonId);
    if (key === null) return { state: 'not_listed', reason: 'season_not_listed' };
    return leagueZonesFor(LEAGUE_LIST, key.competition, key.label);
  }

  /**
   * A table as it stood before `before` (T-840): the season's league stage,
   * or one group of a group stage. `counted` is how many finished matches it
   * is built from; with none, there are no positions yet and `data` is null
   * under the declared state rather than a grid of noughts ordered by name.
   */
  async tableBefore(
    seasonId: string,
    before: string,
    group: { stageId: string; name: string } | null = null,
  ): Promise<{
    table: Covered<TableRow[]>;
    counted: number;
    teams: number;
    declared: CoverageState | null;
  }> {
    const [{ results, lastUpdatedAt }, participants, declared, ranking] = await Promise.all([
      group === null
        ? this.store.leagueResults(seasonId, before)
        : this.store.groupResults(group.stageId, group.name, before),
      group === null
        ? this.store.leagueParticipants(seasonId)
        : this.store.groupParticipants(group.stageId, group.name),
      this.store.declared(seasonId, 'standings'),
      group === null ? this.ranking(seasonId) : Promise.resolve(DEFAULT_RANKING),
    ]);
    const rows =
      results.length === 0
        ? []
        : group === null
          ? rankTable(results, participants, ranking)
          : rankGroup(results, participants);
    return {
      table: covered(rows, rows.length === 0, declared, lastUpdatedAt),
      counted: results.length,
      teams: participants.length,
      declared,
    };
  }

  /** Top goalscorers of a season from recorded goal incidents; every scorer when `limit` is null. */
  async leaders(
    seasonId: string,
    limit: number | null = LEADERS_LIMIT,
  ): Promise<Covered<Scorer[]>> {
    const [{ leaders, lastUpdatedAt }, declared] = await Promise.all([
      this.store.scorers(seasonId, limit),
      this.store.declared(seasonId, 'incidents'),
    ]);
    return covered(leaders, leaders.length === 0, declared, lastUpdatedAt);
  }

  /** How much of the season's main competition the stored incidents cover (T-1441). */
  incidentTally(seasonId: string): Promise<IncidentTally> {
    return this.store.incidentTally(seasonId);
  }

  /**
   * Assists, clean sheets and cards for a season (T-943, D-118), every row,
   * each its own module:
   *
   * - assists under the declared `incidents` state; `not_supplied` when the
   *   season's goals name no assist at all, since a list of nobody would
   *   read as a season without assists;
   * - cards under the declared `incidents` state;
   * - clean sheets under the declared `lineups` state, `limited` when some
   *   finished sides could not be judged (no line-up naming one starting
   *   goalkeeper), and `not_supplied` when none could. A season where every
   *   judged keeper conceded is an empty list, not an absence.
   */
  async boards(seasonId: string): Promise<Boards> {
    const [assisters, booked, keepers, incidents, lineups] = await Promise.all([
      this.store.assisters(seasonId),
      this.store.booked(seasonId),
      this.store.keepers(seasonId),
      this.store.declared(seasonId, 'incidents'),
      this.store.declared(seasonId, 'lineups'),
    ]);
    return {
      assists: covered(
        assisters.rows,
        assisters.assisted === 0,
        incidents,
        assisters.lastUpdatedAt,
      ),
      cards: covered(booked.rows, booked.rows.length === 0, incidents, booked.lastUpdatedAt),
      clean_sheets: cleanSheetsModule(keepers, lineups),
    };
  }
}

/**
 * The clean-sheets module's state (T-943): nothing judged is `not_supplied`
 * (or `delayed` when declared so); every side judged takes the declared
 * state as `covered` does; some sides unjudged is `limited` at best. The list
 * may be empty while judged sides exist -- nobody has kept one yet.
 */
export function cleanSheetsModule<T>(
  keepers: { rows: T[]; sides: number; judged: number; lastUpdatedAt: string | null },
  declared: CoverageState | null,
): Covered<T[]> {
  if (keepers.judged === 0) return covered<T[]>(null, true, declared, keepers.lastUpdatedAt);
  const whole = covered(keepers.rows, false, declared, keepers.lastUpdatedAt);
  const coverage =
    keepers.judged < keepers.sides && whole.coverage === 'available' ? 'limited' : whole.coverage;
  return { ...whole, coverage };
}

/**
 * The group tables as the competition page carries them (T-1336), pure so
 * a unit spec holds it: each group under its stage, rows only once a match
 * of the group is finished, the newest change across the groups, and the
 * declared state as `covered` gives it -- no group at all is `not_supplied`
 * (or `delayed` when declared so).
 */
export function groupStandingsModule(
  groups: SeasonGroupTable[],
  declared: CoverageState | null,
  superseded: ReadonlySet<string> = new Set(),
): Covered<GroupTable[]> {
  let last: string | null = null;
  for (const g of groups)
    if (g.lastUpdatedAt !== null && (last === null || g.lastUpdatedAt > last))
      last = g.lastUpdatedAt;
  const data = groups.map((g): GroupTable => ({
    stage: { id: g.stageId, name: g.stageName, superseded: superseded.has(g.stageId) },
    group: g.name,
    counted: g.counted,
    rows: g.counted === 0 ? [] : g.rows,
    teams: g.teams,
  }));
  return covered(data, data.length === 0, declared, last);
}

/**
 * The group stages a later one has replaced (T-1668): a stage is superseded
 * once another group stage of the season that began after its last kick-off
 * has a finished match. Argentina's Apertura and Clausura are played one
 * after the other, so the Apertura is superseded from the Clausura's first
 * result -- and not before, while the Clausura is only a list of fixtures.
 * Stages played side by side (the Nations League's League A..D) overlap in
 * time and never supersede one another; a single group stage never is.
 */
export function supersededStages(spans: readonly StageSpan[]): Set<string> {
  const out = new Set<string>();
  for (const s of spans) {
    if (s.last === null) continue;
    const last = s.last;
    if (
      spans.some(
        (t) => t.stageId !== s.stageId && t.played > 0 && t.first !== null && t.first > last,
      )
    )
      out.add(s.stageId);
  }
  return out;
}

/**
 * The conference tables as the competition page carries them (T-1671,
 * D-319), pure so a unit spec holds it. Each conference keeps the league's
 * finished results in which one of its clubs played and ranks its own clubs
 * on them (`rankGroup`): a match against the other conference counts for the
 * member who played it. Rows only once one of them is finished. A club that
 * plays in the league and is in no conference makes the module `limited` at
 * best -- a table that would read as whole and is not (rule 3). `ranking` is
 * the league's own order (T-1674, D-323).
 */
export function conferenceStandingsModule(
  conferences: readonly { name: string; teams: TableRow['team'][] }[],
  results: readonly Result[],
  participants: readonly TableRow['team'][],
  declared: CoverageState | null,
  lastUpdatedAt: string | null,
  ranking: readonly TableCriterion[] = DEFAULT_RANKING,
): Covered<ConferenceTable[]> {
  const data = conferences.map((c): ConferenceTable => {
    const ids = new Set(c.teams.map((t) => t.id));
    const played = results.filter((r) => ids.has(r.home.id) || ids.has(r.away.id));
    return {
      name: c.name,
      counted: played.length,
      rows: played.length === 0 ? [] : rankGroup(played, c.teams, ranking),
      teams: c.teams,
    };
  });
  const placed = new Set(conferences.flatMap((c) => c.teams.map((t) => t.id)));
  const whole = covered(data, data.length === 0, declared, lastUpdatedAt);
  const unplaced = participants.some((p) => !placed.has(p.id));
  const coverage = unplaced && whole.coverage === 'available' ? 'limited' : whole.coverage;
  return { ...whole, coverage };
}
