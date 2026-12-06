import type { DataQualityCheck } from '@fmip/contracts';

/**
 * The data-quality checks (T-820), each a pure function from rows the store
 * read to a finding or nothing. No clock and no I/O here: `now` and every row
 * are arguments, so each check is tested on its own against recorded shapes.
 *
 * A check says what it found and never what the answer should be: nothing is
 * corrected automatically (E82). A row a check cannot judge -- no timeline to
 * count, no score to count against -- is not a finding: absence is coverage's
 * business (rule 3), not a contradiction.
 */

export type Side = 'home' | 'away';

/** One thing a check found, as the store records it. */
export interface Finding {
  check: DataQualityCheck;
  /** Stable across sweeps within one check: what the finding is about. */
  subjectKey: string;
  fixtureId: string | null;
  relatedFixtureId: string | null;
  teamId: string | null;
  seasonId: string | null;
  competitionId: string | null;
  detail: string;
}

/** Where a fixture sits, for the finding's links and its competition. */
export interface FixtureRef {
  fixtureId: string;
  seasonId: string;
  competitionId: string;
}

function onFixture(
  check: DataQualityCheck,
  ref: FixtureRef,
  detail: string,
  subjectKey: string = ref.fixtureId,
): Finding {
  return {
    check,
    subjectKey,
    fixtureId: ref.fixtureId,
    relatedFixtureId: null,
    teamId: null,
    seasonId: ref.seasonId,
    competitionId: ref.competitionId,
    detail,
  };
}

// ---------------------------------------------------------------------------
// A finished match without a full-time score
// ---------------------------------------------------------------------------

export interface ScoreKindsRow extends FixtureRef {
  status: string;
  /** The `fixture_score` kinds stored for the fixture. */
  kinds: string[];
}

/**
 * `finished` with no `full_time` row. Every adapter writes one for a finished
 * match (API-Football falls back to its final goals), so its absence is a
 * write that went wrong, not a provider that left it out.
 */
export function finishedWithoutScore(row: ScoreKindsRow): Finding | null {
  if (row.status !== 'finished' || row.kinds.includes('full_time')) return null;
  const detail =
    row.kinds.length === 0
      ? 'finished with no score stored at all'
      : `finished with no full-time score (stored: ${[...row.kinds].sort().join(', ')})`;
  return onFixture('finished_without_score', row, detail);
}

// ---------------------------------------------------------------------------
// Goals in the timeline against the score
// ---------------------------------------------------------------------------

export type GoalKind = 'goal' | 'own_goal' | 'penalty_goal';
export interface Score {
  home: number;
  away: number;
}

export interface GoalsRow extends FixtureRef {
  status: string;
  /** Scores by `fixture_score.kind`. */
  scores: Partial<Record<string, Score>>;
  /** Every incident of the fixture, of any kind. */
  incidents: number;
  /**
   * The goal incidents, with the side of the participant credited (null: none
   * named); a shoot-out's marked kicks are not among them (T-1673).
   */
  goals: { kind: GoalKind; side: Side | null; minute: number }[];
}

/**
 * The score the timeline should add up to: `current` while live; once
 * finished `current` too (every adapter's final, extra time included), then
 * the after-extra-time score, then the 90-minute one.
 */
export function expectedScore(row: Pick<GoalsRow, 'status' | 'scores'>): Score | null {
  const s = row.scores;
  if (row.status === 'live') return s.current ?? null;
  if (row.status === 'finished') return s.current ?? s.extra_time ?? s.full_time ?? null;
  return null;
}

/**
 * A shoot-out penalty looks like a penalty goal at 120 in some feeds. The
 * marked kicks never reach `tally` (T-1673); this reading stays for the kicks
 * no mark or reading of the score found.
 */
const SHOOTOUT_MINUTE = 120;

function tally(
  goals: GoalsRow['goals'],
  ownOnCredited: boolean,
  dropShootout: boolean,
): Score & { unattributed: number } {
  let home = 0;
  let away = 0;
  let unattributed = 0;
  for (const goal of goals) {
    if (dropShootout && goal.kind === 'penalty_goal' && goal.minute >= SHOOTOUT_MINUTE) continue;
    if (goal.side === null) {
      unattributed += 1;
      continue;
    }
    const side =
      goal.kind === 'own_goal' && !ownOnCredited
        ? goal.side === 'home'
          ? 'away'
          : 'home'
        : goal.side;
    if (side === 'home') home += 1;
    else away += 1;
  }
  return { home, away, unattributed };
}

/**
 * The timeline's goals against the score. Judged only where both exist: a
 * fixture with no incident stored has no timeline to disagree (that is the
 * `incidents` coverage, not a contradiction).
 *
 * Two readings are accepted because feeds differ and neither is a
 * contradiction of the score: an own goal filed under the side credited
 * (`incident.participant_id`'s meaning) or under the scorer's own side; and,
 * when a shoot-out was recorded, shoot-out kicks filed as penalty goals at
 * 120. A goal with no side counts toward the total only.
 */
export function goalsDisagree(row: GoalsRow): Finding | null {
  if (row.incidents === 0) return null;
  const expected = expectedScore(row);
  if (expected === null) return null;
  const shootout = row.scores.penalties !== undefined;
  const readings = [false, true].flatMap((drop) =>
    drop && !shootout ? [] : [tally(row.goals, true, drop), tally(row.goals, false, drop)],
  );
  const agrees = readings.some((t) =>
    t.unattributed === 0
      ? t.home === expected.home && t.away === expected.away
      : t.home + t.away + t.unattributed === expected.home + expected.away &&
        t.home <= expected.home &&
        t.away <= expected.away,
  );
  if (agrees) return null;
  // With a shoot-out on record, the finding says what the match's own goals
  // add up to: "0-6 against 2-2" counted the kicks, which are not goals of
  // the score, and sent a reviewer looking for the wrong fault (T-1640).
  const shown = readings[shootout ? 2 : 0]!;
  const unnamed = shown.unattributed > 0 ? ` and ${shown.unattributed} with no side` : '';
  return onFixture(
    'goals_disagree',
    row,
    `the timeline has ${shown.home}-${shown.away}${unnamed}, the score is ${expected.home}-${expected.away}`,
  );
}

// ---------------------------------------------------------------------------
// A live match far past its expected length
// ---------------------------------------------------------------------------

/**
 * Minutes after kick-off at which a match still `live` is a finding. Ninety
 * minutes, a fifteen-minute interval, stoppage time, extra time with its
 * break and a shoot-out come to about two and three-quarter hours; three
 * hours is past all of it (D-097).
 */
export const LIVE_OVERRUN_MINUTES = 180;

export interface LiveRow extends FixtureRef {
  status: string;
  kickoffAt: Date;
  minute: number | null;
}

export function liveOverrun(row: LiveRow, now: Date): Finding | null {
  if (row.status !== 'live') return null;
  const minutes = Math.floor((now.getTime() - row.kickoffAt.getTime()) / 60_000);
  if (minutes < LIVE_OVERRUN_MINUTES) return null;
  const hours = Math.floor(minutes / 60);
  const clock = row.minute === null ? 'no minute stored' : `the clock says ${row.minute}'`;
  return onFixture(
    'live_overrun',
    row,
    `still live more than ${hours} hour${hours === 1 ? '' : 's'} after kick-off (${clock})`,
  );
}

// ---------------------------------------------------------------------------
// A line-up that is not eleven
// ---------------------------------------------------------------------------

export const STARTERS = 11;

export interface LineupRow extends FixtureRef {
  side: Side;
  teamId: string;
  starters: number;
  bench: number;
}

/** One side's stored line-up with other than eleven starters. No line-up stored is not a finding. */
export function lineupNotEleven(row: LineupRow): Finding | null {
  if (row.starters + row.bench === 0 || row.starters === STARTERS) return null;
  return {
    ...onFixture(
      'lineup_not_eleven',
      row,
      `the ${row.side} line-up has ${row.starters} starter${row.starters === 1 ? '' : 's'}`,
      `${row.fixtureId}:${row.side}`,
    ),
    teamId: row.teamId,
  };
}

// ---------------------------------------------------------------------------
// One match stored twice
// ---------------------------------------------------------------------------

export interface MappingRow extends FixtureRef {
  provider: string;
  ids: number;
}

/**
 * One fixture carrying more than one id from the same provider: the provider
 * has two records for what we hold as one match, and every refresh of either
 * writes over the other. (The other direction -- one provider id on two of
 * our fixtures -- is refused by `provider_mapping`'s unique key.)
 */
export function fixtureMappedTwice(row: MappingRow): Finding | null {
  if (row.ids < 2) return null;
  return onFixture(
    'fixture_mapped_twice',
    row,
    `${row.ids} ids from ${row.provider} point at this fixture`,
    `${row.fixtureId}:${row.provider}`,
  );
}

/** Two fixtures this close with the same home and away teams are one match (D-097). */
export const DUPLICATE_WINDOW_DAYS = 3;

/**
 * Two finished fixtures at least this far apart were both played (T-1473):
 * national teams meet twice in a friendly double-header, and MLS paired
 * clubs within three days in 2020. One match is not played on two days.
 */
export const BOTH_PLAYED_APART_HOURS = 24;

/**
 * Two fixtures of the same two teams with home and away swapped are one match
 * only when they kick off within this many hours of each other (T-1475): the
 * provider's second record of a friendly, sides reversed. A two-legged tie's
 * legs are days apart.
 */
export const SWAPPED_WINDOW_HOURS = 3;

export interface PairRow extends FixtureRef {
  otherFixtureId: string;
  kickoffAt: Date;
  otherKickoffAt: Date;
  status: string;
  otherStatus: string;
  /** The other fixture has this one's home team away and its away team at home (T-1475). */
  swapped?: boolean;
}

/**
 * Two fixtures of one season, the same home team and the same away team,
 * kicking off within three days: the provider issued a second id for one
 * match (a rearrangement, a re-import) and both are on the scores page. A
 * cancelled one is the provider saying so, and not a duplicate; nor are two
 * that were both played on different days (T-1473). The same two teams with
 * sides swapped at the same time are one match too (T-1475).
 */
export function duplicateFixture(row: PairRow): Finding | null {
  if (row.fixtureId === row.otherFixtureId) return null;
  if (row.status === 'cancelled' || row.otherStatus === 'cancelled') return null;
  const apart = Math.abs(row.kickoffAt.getTime() - row.otherKickoffAt.getTime());
  if (apart > DUPLICATE_WINDOW_DAYS * 24 * 60 * 60 * 1000) return null;
  const swapped = row.swapped === true;
  if (swapped && apart > SWAPPED_WINDOW_HOURS * 60 * 60 * 1000) return null;
  const bothPlayed = row.status === 'finished' && row.otherStatus === 'finished';
  if (!swapped && bothPlayed && apart >= BOTH_PLAYED_APART_HOURS * 60 * 60 * 1000) return null;
  const [first, second] = [row.fixtureId, row.otherFixtureId].sort() as [string, string];
  // The statuses in kick-off order, so the detail reads the same whichever way round the pair was read.
  const ordered = [
    { at: row.kickoffAt.getTime(), id: row.fixtureId, status: row.status },
    { at: row.otherKickoffAt.getTime(), id: row.otherFixtureId, status: row.otherStatus },
  ].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  return {
    ...onFixture(
      'duplicate_fixture',
      { ...row, fixtureId: first },
      swapped
        ? `the same two teams at the same time, home and away swapped (${ordered[0]!.status}, then ${ordered[1]!.status})`
        : `the same home and away teams twice within ${DUPLICATE_WINDOW_DAYS} days (${ordered[0]!.status}, then ${ordered[1]!.status})`,
      `${first}:${second}`,
    ),
    relatedFixtureId: second,
  };
}

// ---------------------------------------------------------------------------
// The provider's table against ours
// ---------------------------------------------------------------------------

export interface TableComparison {
  teamId: string;
  providerPlayed: number;
  /** `undefined`: the team has no row in the table we compute (D-038). */
  ourPlayed: number | undefined;
}

/**
 * The standings job's comparison (T-030) as findings: a team whose played
 * count here is not the provider's has a result we have not stored (or one
 * we should not have), and the table on its page is wrong by that much. A
 * team the provider has not seen play yet is no gap. Teams in the provider's
 * table with no mapping are one finding for the season.
 */
export function tableDisagreements(
  season: { seasonId: string; competitionId: string },
  comparisons: readonly TableComparison[],
  unmapped: number,
): Finding[] {
  const out: Finding[] = [];
  const base = {
    check: 'table_disagrees' as const,
    fixtureId: null,
    relatedFixtureId: null,
    seasonId: season.seasonId,
    competitionId: season.competitionId,
  };
  for (const c of comparisons) {
    if (c.ourPlayed === c.providerPlayed) continue;
    if (c.ourPlayed === undefined && c.providerPlayed === 0) continue;
    out.push({
      ...base,
      subjectKey: `${season.seasonId}:${c.teamId}`,
      teamId: c.teamId,
      detail:
        c.ourPlayed === undefined
          ? `the provider's table has ${c.providerPlayed} played, ours has no row`
          : `the provider's table has ${c.providerPlayed} played, ours ${c.ourPlayed}`,
    });
  }
  if (unmapped > 0) {
    out.push({
      ...base,
      subjectKey: `${season.seasonId}:unmapped`,
      teamId: null,
      detail: `${unmapped} team${unmapped === 1 ? '' : 's'} in the provider's table ha${unmapped === 1 ? 's' : 've'} no mapping`,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Two persons that may be one human
// ---------------------------------------------------------------------------

/**
 * One row of `person_duplicate_candidates()` (T-1864, D-446), with the two
 * rows' name and birth date for the detail. The database function decides
 * which pairs are candidates -- the same `search_key(full_name)`, or one's
 * full name the other's `known_as`, and the same birth date; neither a
 * tombstone; not in `person_not_duplicate`; not on one line-up nor named
 * together by one incident -- and which row the rule proposes to keep, so
 * the sweep and `catalog.mjs --person-candidates` never disagree.
 */
export interface PersonPairRow {
  lowPersonId: string;
  highPersonId: string;
  lowName: string;
  highName: string;
  dateOfBirth: string;
  matchedOn: 'full_name' | 'known_as';
  sameNationality: boolean | null;
  commonTeams: string[];
  lowLineups: number;
  highLineups: number;
  appearancesDisjoint: boolean | null;
  lowCoachOnly: boolean;
  highCoachOnly: boolean;
  proposedInto: string;
  proposedBecause: 'player_row' | 'more_lineups' | 'older_row' | 'lower_id';
}

const PROPOSED_BECAUSE: Record<PersonPairRow['proposedBecause'], string> = {
  player_row: 'the player row of a player and coach pair',
  more_lineups: 'more line-ups',
  older_row: 'the older row',
  lower_id: 'the lower id',
};

function yesNo(value: boolean | null): string {
  return value === null ? 'unknown' : value ? 'yes' : 'no';
}

/**
 * A pair of persons that may be one human the provider supplies under two
 * ids, with the signals a person judges it by: the same nationality, clubs in
 * common, each row's line-ups, whether the two appearance periods are
 * disjoint, and the survivor the rule proposes. A candidate is a question,
 * never a merge (D-446 point 4). Which pairs are candidates is the database
 * function's: two persons on one line-up, or named together by one incident,
 * are two humans and never one (point 3). The subject is the two ids, low
 * first, so a pair read either way round is one finding.
 */
export function personDuplicateCandidate(row: PersonPairRow): Finding | null {
  if (row.lowPersonId === row.highPersonId) return null;
  const [low, high] = [row.lowPersonId, row.highPersonId].sort() as [string, string];
  const role = (coachOnly: boolean) => (coachOnly ? ', a coach id only' : '');
  const loser = row.proposedInto === low ? high : low;
  const detail = [
    `${row.lowName} (${row.lowPersonId}${role(row.lowCoachOnly)}) and ${row.highName} (${row.highPersonId}${role(row.highCoachOnly)}), born ${row.dateOfBirth}`,
    row.matchedOn === 'full_name' ? 'the same full name' : "one's full name the other's known-as",
    `same nationality: ${yesNo(row.sameNationality)}`,
    `clubs in common: ${row.commonTeams.length === 0 ? 'none' : row.commonTeams.join(', ')}`,
    `line-ups: ${row.lowLineups} and ${row.highLineups}`,
    `appearances disjoint: ${yesNo(row.appearancesDisjoint)}`,
    `proposed: --from ${loser} --into ${row.proposedInto} (${PROPOSED_BECAUSE[row.proposedBecause]})`,
  ].join('; ');
  return {
    check: 'person_duplicate_candidate',
    subjectKey: `${low}:${high}`,
    fixtureId: null,
    relatedFixtureId: null,
    teamId: null,
    seasonId: null,
    competitionId: null,
    detail,
  };
}

// ---------------------------------------------------------------------------
// Past seasons' table findings (T-2012)
// ---------------------------------------------------------------------------

/**
 * T-2012 (aud-2026-12-03-03, D-482): the hourly standings job compares current
 * seasons only, and a season's `table_disagrees` findings are resolved only by
 * a later comparison of that season -- so a past season's findings stayed open
 * for good after the gap was fixed (82 rows of MLS 2021-2025 open since
 * 2026-10-31, all of them no longer true). After each scheduled standings run
 * one past season whose open table findings no comparison has seen for
 * `PAST_TABLE_RECHECK_HOURS` is compared again, through the operator's own
 * path (`standingsFor`, one provider request) and the same `recordTable`
 * write: what no longer holds is resolved, what still holds is seen again and
 * waits another day. The path also rewrites the season's groups and
 * conferences from the provider's tables, as the operator's command always
 * has (T-1677). When each season was last asked is kept in
 * `data_quality_table_recheck`, so each such season costs at most one request
 * a day, a run at most one, and the season asked longest ago goes first.
 */
export const PAST_TABLE_RECHECK_HOURS = 24;
/** How many candidate seasons the store reads for one pick. */
export const PAST_TABLE_CANDIDATES = 10;

/** A past season with open table findings not seen since the cut-off. */
export interface PastTableSeason {
  seasonId: string;
  seasonLabel: string;
  competitionId: string;
  lastSeenAt: Date;
  /** When the standings job last asked for it again; null: never. */
  askedAt: Date | null;
}

/**
 * The past season to compare again: of those whose findings no comparison has
 * seen, and which nobody asked again, within `PAST_TABLE_RECHECK_HOURS`, the
 * one never asked first, then the one asked longest ago, then the oldest
 * sighting. Rotating on the ask, not the sighting, keeps a season the
 * provider has no table for (its findings never move) from starving the
 * others. Null when none is due. Pure.
 */
export function pastTableSeasonDue(
  candidates: readonly PastTableSeason[],
  now: Date,
): PastTableSeason | null {
  const cutoff = now.getTime() - PAST_TABLE_RECHECK_HOURS * 3600 * 1000;
  const due = candidates.filter(
    (s) => s.lastSeenAt.getTime() < cutoff && (s.askedAt === null || s.askedAt.getTime() < cutoff),
  );
  const asked = (s: PastTableSeason) => (s.askedAt === null ? -Infinity : s.askedAt.getTime());
  due.sort(
    (a, b) =>
      asked(a) - asked(b) ||
      a.lastSeenAt.getTime() - b.lastSeenAt.getTime() ||
      a.seasonId.localeCompare(b.seasonId),
  );
  return due[0] ?? null;
}

/** The checks one sweep runs over the stored data; `table_disagrees` comes from the standings job. */
export const SWEPT_CHECKS: readonly DataQualityCheck[] = [
  'finished_without_score',
  'goals_disagree',
  'live_overrun',
  'lineup_not_eleven',
  'fixture_mapped_twice',
  'duplicate_fixture',
  'person_duplicate_candidate',
];

/**
 * How often each check runs, in seconds (T-2025, D-492, amending D-097): the
 * recent sweep every five minutes, the full sweep over every stored fixture
 * hourly, the table with the hourly standings job. A check whose newest run
 * is older than three of its intervals is `stale`, and "no findings" from it
 * is not a clean bill (rule 4).
 */
export const SWEEP_INTERVAL_SECONDS = 5 * 60;
export const FULL_SWEEP_INTERVAL_SECONDS = 60 * 60;
export const TABLE_INTERVAL_SECONDS = 60 * 60;
export const STALE_AFTER_INTERVALS = 3;

/**
 * The recent sweep's window (T-2025, D-492): every fixture `live` or
 * `suspended` whatever its kick-off, every fixture kicking off between
 * `RECENT_WINDOW_PAST_HOURS` ago and `RECENT_WINDOW_AHEAD_HOURS` ahead, and
 * every fixture whose queued re-ask (D-110) was fetched in the last
 * `RECENT_REFETCH_HOURS`. The past side must cover the watchdog's
 * `LIVE_HORIZON_MINUTES`, so the recent sweep's stamp is true for what the
 * watchdog counts (a unit spec holds it).
 */
export const RECENT_WINDOW_PAST_HOURS = 72;
export const RECENT_WINDOW_AHEAD_HOURS = 24;
export const RECENT_REFETCH_HOURS = 24;

/**
 * What one sweep reads and resolves (T-2025, D-492). `all` is every stored
 * fixture (the hourly full sweep); `season` one season's fixtures (the
 * standings job's table, and the specs); `recent` the fixture ids read once
 * at the start of a recent sweep, which are the scope of both its reads and
 * its resolving -- a fixture leaving the window mid-sweep is not resolved.
 */
export type SweepScope =
  | { kind: 'all' }
  | { kind: 'season'; seasonId: string }
  | { kind: 'recent'; fixtureIds: readonly string[] };

/**
 * T-1864: `person_duplicate_candidate` runs hourly. Its function reads every
 * person (3-4 s and ~14 MB of temporary files at production's 111k persons),
 * its answer changes only when a person is written or merged, and its reader
 * is an operator who looks once a day. Since T-2025 it runs in every full
 * sweep, which is itself hourly, and in no other: in the recent and season
 * sweeps it is neither read nor recorded, so its open findings stay open and
 * its run stays where it was.
 */
export const PERSON_CANDIDATE_INTERVAL_SECONDS = FULL_SWEEP_INTERVAL_SECONDS;

/**
 * The checks a sweep runs: every swept check, the person check only in a full
 * sweep (a season or a window of fixtures has no persons of its own).
 */
export function checksToSweep(scope: SweepScope['kind']): readonly DataQualityCheck[] {
  return SWEPT_CHECKS.filter((check) => scope === 'all' || check !== 'person_duplicate_candidate');
}

/**
 * The admin page's freshness of a check's newest **full** run (`checked_at`):
 * a recent sweep's stamp never makes the whole history read as checked.
 */
export function checkFreshness(
  check: DataQualityCheck,
  checkedAt: Date | null,
  now: Date,
): 'current' | 'stale' | 'never_run' {
  if (checkedAt === null) return 'never_run';
  const interval =
    check === 'table_disagrees'
      ? TABLE_INTERVAL_SECONDS
      : check === 'person_duplicate_candidate'
        ? PERSON_CANDIDATE_INTERVAL_SECONDS
        : FULL_SWEEP_INTERVAL_SECONDS;
  return now.getTime() - checkedAt.getTime() > STALE_AFTER_INTERVALS * interval * 1000
    ? 'stale'
    : 'current';
}

/** The freshness of a check's newest recent run, judged on the five-minute interval. Pure. */
export function recentFreshness(
  recentAt: Date | null,
  now: Date,
): 'current' | 'stale' | 'never_run' {
  if (recentAt === null) return 'never_run';
  return now.getTime() - recentAt.getTime() > STALE_AFTER_INTERVALS * SWEEP_INTERVAL_SECONDS * 1000
    ? 'stale'
    : 'current';
}

/** A check's two stamps: its newest full run and its newest recent run (`null`: never). */
export interface CheckRun {
  checkedAt: Date | null;
  recentAt: Date | null;
}

/**
 * How fresh the sweep is for the watchdog (T-2025, D-492): per swept check
 * (the hourly person check left out, as T-1864), the later of its full and
 * recent runs; then the oldest across checks, so one check that stopped makes
 * the sweep read as old. `null` when any of them has never run. Pure.
 */
export function sweptAtOf(runs: ReadonlyMap<DataQualityCheck, CheckRun>): Date | null {
  let sweptAt: Date | null = null;
  for (const check of SWEPT_CHECKS.filter((c) => c !== 'person_duplicate_candidate')) {
    const run = runs.get(check);
    const stamps = [run?.checkedAt ?? null, run?.recentAt ?? null].filter(
      (d): d is Date => d !== null,
    );
    if (stamps.length === 0) return null;
    const latest = stamps.reduce((a, b) => (a > b ? a : b));
    if (sweptAt === null || latest < sweptAt) sweptAt = latest;
  }
  return sweptAt;
}

/**
 * What the watchdog's `data_quality` condition counts (T-821, D-097): open
 * findings nobody has reviewed, about a match that is live or kicked off in
 * the last six hours, open for at least ten minutes (two sweeps) -- so a
 * score that arrives one tick before its goal event is not an alert.
 */
export const LIVE_HORIZON_MINUTES = 6 * 60;
export const LIVE_MIN_AGE_MINUTES = 10;

/**
 * T-1873 (D-447): a short line-up is not an alarm on a match still being
 * played -- the feed sends line-ups in parts during a match -- nor on a season
 * whose `lineups` coverage is already declared one of these states, where the
 * page already says the line-ups are not complete (rule 3). Such findings stay
 * open and unreviewed on the admin page; only the watchdog does not count them.
 * Only a short line-up (fewer than `STARTERS`): more than eleven starters is
 * a fault in a write that replaces the whole list, and always counts. Every
 * other check, `goals_disagree` among them, counts as before.
 */
export const ALARM_QUIET_LINEUP_COVERAGE = ['limited', 'delayed'] as const;
