import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { STOPPED_CLOCK_MINUTES } from '@fmip/contracts';
import type {
  AdapterResult,
  NormalisedFixture,
  NormalisedStanding,
  Provider,
  ProviderAdapter,
} from '@fmip/ingestion';
import { PG_POOL } from '../../database/database.module';
import { DataQualityService, type TableComparison } from '../data-quality/data-quality.service';
import { MatchAlertsService } from '../match-alerts/match-alerts.service';
import { MediaService } from '../media/media.service';
import { StandingsService } from '../standings/standings.service';
import { CoverageService } from './coverage.service';
import { IngestRunsService } from './ingest-runs.service';
import { EntityResolverService } from './ingestion.service';
import { AskPacer } from './internal/ask-pacer';
import {
  DEFAULT_TIER_SHARES,
  parseTierShares,
  tierCeiling,
  withBudgetTier,
} from './internal/budget-tier';
import {
  detailBatch,
  LINEUP_REASK_BATCH,
  LINEUP_REASK_DEADLINE_MS,
  LINEUP_REASK_DAYS,
  LINEUP_REASK_HOURS,
  lineupReasks,
} from './internal/detail-sweep';
import {
  groupMembers,
  groupPlayed,
  groupStagesPlayed,
  isGroupStagesAggregate,
} from './internal/groups';
import { lineupAsks, lineupWindow } from './internal/lineup-asks';
import {
  askUntilDeadline,
  forgetOldAsks,
  type InPlayMatch,
  LIVE_DETAIL_PER_TICK,
  liveDetailAsks,
  liveDetailBudgetLeft,
  liveDetailMinutes,
  recentDetailCandidates,
} from './internal/live-detail-asks';
import {
  IngestStore,
  type PollTarget,
  type SeasonFeedCoverage,
  type WriteResult,
} from './internal/ingest-store';
import {
  INGESTION_SOURCES,
  REPLAY_QUERY,
  type IngestJob,
  type IngestionSources,
  type JobSource,
} from './internal/sources';
import { PersonBioStore } from './internal/person-bio-store';
import { peopleBiosBatch, sweepPeopleBios } from './internal/person-bios';
import { PersonNameStore } from './internal/person-name-store';
import { KitColourStore } from './internal/kit-colour-store';
import { kitColoursBatch, sweepKitColours } from './internal/kit-colours';
import { PEOPLE_NAMES_RUN_MS, peopleNamesBatch, sweepPeopleNames } from './internal/person-names';
import { CoachStore } from './internal/coach-store';
import { PersonPhotos } from './internal/person-photo';
import { coachesBatch, sweepCoaches } from './internal/coaches';
import { PlayerSeasonStore } from './internal/player-season-store';
import { playerSeasonsBatch, sweepPlayerSeasons } from './internal/player-seasons';
import { TeamSeasonStore } from './internal/team-season-store';
import { sweepTeamSeasons, teamSeasonsBatch } from './internal/team-seasons';
import { TransferStore } from './internal/transfer-store';
import { sweepTransfers, transfersBatch } from './internal/transfers';
import { squadsPerDay, sweepSquads } from './internal/squad-sweep';
import { clubFactsBatch, sweepClubFacts } from './internal/club-facts';
import { ClubFactsStore } from './internal/club-facts-store';
import { backlogLimit, matchOn } from './internal/match-window';
import {
  type FollowedFixture,
  FOLLOW_MAX_PER_TICK,
  RESTART_LEAD_MINUTES,
  followPlan,
  probe,
  resumed,
} from './internal/in-play-follow';

/** How far back and forward the fixtures job looks, in days. */
export const FIXTURE_WINDOW_BACK_DAYS = 2;
export const FIXTURE_WINDOW_FORWARD_DAYS = 7;
/** How close to kick-off a match has to be before the live job asks about it. */
export const LIVE_WINDOW_BEFORE_MINUTES = 30;
export const LIVE_WINDOW_AFTER_MINUTES = 210;
/**
 * How many finished fixtures that never had their detail one post-match run
 * also asks about (T-102): 20 every half hour is 960 requests a day at most,
 * and a backfilled season's few hundred matches are filled within a day.
 * `INGESTION_BACKLOG_BATCH` raises it where the plan allows (T-501): fifteen
 * competitions backfilled at once are a thousand matches, a day and more at
 * twenty.
 */
export const DETAIL_BACKLOG_BATCH = 20;
/** A ceiling on the setting, so a typo cannot spend a day's plan in one run. */
export const MAX_BACKLOG_BATCH = 200;

/** The backlog batch this deployment asked for, or the default for anything else. */
export function backlogBatch(raw: string | undefined): number {
  const value = Number((raw ?? '').trim());
  return Number.isInteger(value) && value > 0 && value <= MAX_BACKLOG_BATCH
    ? value
    : DETAIL_BACKLOG_BATCH;
}
/**
 * The re-ask queue (T-913, D-110): an administrator asks the feed again for a
 * fixture behind a data-quality finding, and the post-match job carries the
 * queue within its own share of the day's request budget.
 *
 * - `INGESTION_REFETCH_SHARE`: the percent of `API_FOOTBALL_DAILY_BUDGET` the
 *   queue may spend in a UTC day. Default 5 (350 of 7,000), at most 10, and 0
 *   turns the queue off.
 * - At most `REFETCH_BATCH` re-asks per post-match run (every 30 minutes).
 * - None while the day's requests are at or past `REFETCH_HEADROOM_PERCENT` of
 *   the budget. That is below the watchdog's `degraded` at 80 %, and 70 % plus
 *   a share of at most 10 % stays below it, so the queue alone never raises
 *   the budget condition.
 * - With no budget of its own (the replay source, a test), at most
 *   `UNBUDGETED_REFETCHES_PER_DAY` a day.
 */
export const REFETCH_SHARE_PERCENT = 5;
export const MAX_REFETCH_SHARE_PERCENT = 10;
export const REFETCH_BATCH = 20;
export const REFETCH_HEADROOM_PERCENT = 70;
export const UNBUDGETED_REFETCHES_PER_DAY = 100;

/** The share this deployment asked for, or the default for anything that is not 0 to 10. */
export function refetchShare(raw: string | undefined): number {
  const text = (raw ?? '').trim();
  const value = Number(text);
  return text !== '' && Number.isInteger(value) && value >= 0 && value <= MAX_REFETCH_SHARE_PERCENT
    ? value
    : REFETCH_SHARE_PERCENT;
}

/** How many queued re-asks one post-match run may carry now. Pure. */
export function refetchAllowance(seen: {
  budget: number | null;
  sharePercent: number;
  requestsToday: number;
  refetchedToday: number;
}): number {
  if (seen.sharePercent <= 0) return 0;
  if (seen.budget === null) {
    return Math.max(0, Math.min(REFETCH_BATCH, UNBUDGETED_REFETCHES_PER_DAY - seen.refetchedToday));
  }
  if (seen.requestsToday * 100 >= seen.budget * REFETCH_HEADROOM_PERCENT) return 0;
  const perDay = Math.floor((seen.budget * seen.sharePercent) / 100);
  return Math.max(0, Math.min(REFETCH_BATCH, perDay - seen.refetchedToday));
}

/**
 * Availability (T-103): matches kicking off within three days are asked about,
 * each again once its last answer is three hours old, at most ten per run of
 * the five-minute line-ups job -- a weekend's sixty matches cost about twenty
 * requests an hour.
 */
export const AVAILABILITY_WINDOW_HOURS = 72;
export const AVAILABILITY_STALE_HOURS = 3;
export const AVAILABILITY_BATCH = 10;

/**
 * Whether the provider reports absences for a season at all (T-1364) is
 * asked once a week per season the job is about to ask absences for; an ask
 * that got no answer is tried again the next day, not on every run.
 */
export const SEASON_COVERAGE_RECHECK_DAYS = 7;
export const SEASON_COVERAGE_RETRY_HOURS = 24;

/**
 * Whether to ask the provider what it covers for a season now (T-1364). Pure.
 * Never asked: yes. Answered within the week: no. Otherwise yes, unless it
 * was already asked within the retry interval.
 */
export function seasonCoverageDue(known: SeasonFeedCoverage | null, now: Date): boolean {
  if (known === null) return true;
  const age = (iso: string) => now.getTime() - new Date(iso).getTime();
  const hour = 60 * 60 * 1000;
  if (known.answeredAt !== null && age(known.answeredAt) < SEASON_COVERAGE_RECHECK_DAYS * 24 * hour)
    return false;
  return age(known.askedAt) >= SEASON_COVERAGE_RETRY_HOURS * hour;
}
/**
 * A match we hold as live that is missing from the provider's live list has
 * usually just finished (API-Football's list drops a match at the whistle).
 * The live job asks for its detail by id, at most once per this many minutes
 * per match, so the full-time result -- and its alert -- arrives within a
 * minute or two rather than at the next half-hourly post-match run (T-830).
 */
export const LEFT_LIVE_LIST_RETRY_MINUTES = 5;

/**
 * The rows of matches held in play past the window one tick reads (T-2022,
 * D-491): enough for those back in play and a tick's asks by id.
 */
export const FOLLOW_ROWS = FOLLOW_MAX_PER_TICK * 5;

/** The latest moved kick-off a suspended match is read for (T-2022): its restart's lead. */
function restartUntil(now: Date): string {
  return new Date(now.getTime() + RESTART_LEAD_MINUTES * 60 * 1000).toISOString();
}

/**
 * The polled seasons' ids, once each: what the squads sweep is handed
 * (`squadsDue` filters `f.season_id`; a competition's id there asks no club,
 * review rev-2026-12-06-01).
 */
export function seasonIdsOf(targets: readonly Pick<PollTarget, 'seasonId'>[]): string[] {
  return [...new Set(targets.map((t) => t.seasonId))];
}

/** What one job run did. Returned so a caller (a test, the scheduler) can assert on it. */
export interface JobReport {
  job: IngestJob;
  provider: Provider | null;
  /** Items the provider supplied. */
  itemsSeen: number;
  /** Rows that really changed. Zero on a replay of the same data. */
  itemsWritten: number;
  /** Set when the run was partial: the reason, in words. */
  partial?: string;
  /**
   * The line-ups job only: fixtures whose provider answered with no line-up
   * yet (T-1376). An answer, not a failure, so it never makes a run partial;
   * the same count is logged as `ingest.lineups_waiting`.
   */
  waiting?: number;
}

function dayIso(now: Date, offsetDays: number): string {
  const day = new Date(now.getTime() + offsetDays * 24 * 60 * 60 * 1000);
  return day.toISOString().slice(0, 10);
}

/** Postgres unique violation: the "already running" lock on `ingest_run`. */
const UNIQUE_VIOLATION = '23505';

/** The hour (UTC) at which the hourly fixtures run also reads each season's remaining schedule (T-505). */
export const SCHEDULE_SWEEP_HOUR = 4;

/**
 * The dates the fixtures job asks a competition about (T-505).
 *
 * Hourly, a window around now: enough to catch a postponement or a moved
 * kick-off. Once a day, from the same start to the season's end, because the
 * provider publishes a season's schedule long before its matches and the
 * question costs the same one request either way -- without it a competition
 * or team page never knows a fixture more than a week ahead. A season whose
 * recorded end is already inside the window is asked for the window.
 */
export function fixtureWindow(
  now: Date,
  seasonEnd: string,
): { from: string; to: string; sweep: boolean } {
  const from = dayIso(now, -FIXTURE_WINDOW_BACK_DAYS);
  const to = dayIso(now, FIXTURE_WINDOW_FORWARD_DAYS);
  const sweep = now.getUTCHours() === SCHEDULE_SWEEP_HOUR;
  return { from, to: sweep && seasonEnd > to ? seasonEnd : to, sweep };
}

function describe(error: { kind: string; message: string }): string {
  return `${error.kind}: ${error.message}`;
}

/**
 * What one line-up ask came back with (T-1376).
 *
 * A provider that answered and has no line-up yet has answered: the official
 * line-up is announced about an hour before kick-off (API-Football's guide
 * says 20 to 40 minutes), and a minor friendly or cup tie may never have one.
 * That fixture is `waiting` -- asked again on the next run for as long as
 * `lineupAsks` holds it (from 75 minutes before kick-off to an hour after it,
 * T-1625), which already ends, so no cap of its own -- and the match page keeps saying
 * `not_supplied`, because nothing is written. Anything else that is not a
 * line-up (a status code, a quota, a plan that cannot ask, a body that does not
 * parse) is `refused`, and the run is partial as before.
 */
export type LineupAnswer = 'lineup' | 'waiting' | 'refused';

export function lineupAnswer(result: AdapterResult<unknown>): LineupAnswer {
  if (result.ok) return 'lineup';
  return result.error.kind === 'unsupported' && result.error.unpublished === true
    ? 'waiting'
    : 'refused';
}

/**
 * The scheduled ingestion jobs (T-026).
 *
 * Five jobs, one method each, every one of them run inside
 * `IngestRunsService.track` so that its outcome is a row in `ingest_run` and a
 * failure is visible on `GET /health/ingestion` without SSH (T-071). Each job
 * is a fetch, a resolve and an upsert; the writers in `internal/ingest-store.ts`
 * only write rows that changed, so running any job twice over the same provider
 * state writes nothing the second time. That is the acceptance criterion, and
 * `ingestion-jobs.http.spec.ts` asserts it against a real database.
 *
 * A job never throws for a provider that said no. A refusal — a quota, a plan
 * that does not serve this season, a competition off the tier — is a `partial`
 * run naming what happened, because the data is missing for a reason we can
 * state, which is what the coverage state (T-027) is for. Only something we did
 * not anticipate is allowed to fail the run.
 */
/**
 * One question to the provider per live tick, whatever the number of
 * competitions (T-501).
 *
 * The provider's live list is one answer for everything playing, and the job
 * used to ask for it once per competition with a match in the window: one
 * request a minute with the first five leagues, fifteen on a Saturday with
 * fifteen. Asking once with every id we hold, and sending each fixture back
 * to the competition it belongs to, spends one. A competition with nothing in
 * the window still asks nothing.
 */
export function liveQuestion(known: { target: PollTarget; externalIds: string[] }[]): {
  externalIds: string[];
  targetOf: Map<string, PollTarget>;
  seasonLabels: string[];
} {
  const targetOf = new Map<string, PollTarget>();
  const seasonLabels: string[] = [];
  for (const { target, externalIds } of known) {
    if (externalIds.length === 0) continue;
    seasonLabels.push(target.seasonLabel);
    for (const id of externalIds) targetOf.set(id, target);
  }
  return { externalIds: [...targetOf.keys()], targetOf, seasonLabels };
}

/**
 * What the provider's table row says we are missing, or `null` (T-030).
 *
 * A club that has played nothing has nothing we could be missing: a cup's
 * league stage is tabled before its first matchday, every row zero, and
 * reading that as a gap made the check partial every hour until the first
 * match (the Conference League, 2026-09-26).
 */
export function tableGap(
  team: string,
  providerPlayed: number,
  heldPlayed: number | undefined,
): string | null {
  if (heldPlayed === undefined) {
    return providerPlayed > 0
      ? `${team}: provider ${providerPlayed} played, we hold no table row`
      : null;
  }
  return heldPlayed !== providerPlayed
    ? `${team}: provider ${providerPlayed} played, we have ${heldPlayed}`
    : null;
}

/**
 * The one team of a season's provider tables that cannot be a match we are
 * missing (T-2030, data audit aud-2026-12-06-04), or `null`.
 *
 * `rows` are every row of the season's provider tables, each compared with
 * our table of the same group, conference or league. Read over the whole
 * season, not table by table, because conference tables are not closed: a
 * match between two conferences counts in both (review rev-2026-12-06-08).
 * When exactly one team has played for the provider and has no row of ours,
 * and every other row agrees with ours, none of its matches can be one we
 * lack: each would be against a team whose count already agrees. The row is
 * the provider's (Independiente in the Copa Sudamericana 2026/27 tables, every
 * one of the 32 clubs we hold at its 6 matches). It is still recorded as a
 * `table_disagrees` finding and logged, but does not make the run partial,
 * which it had done every hour, hiding any new gap behind it.
 *
 * `ourTeams` are the teams of our tables the rows were compared with. One of
 * them in no provider row may be the same club under another identity: a
 * duplicate of ours holding the matches, or the provider naming another club
 * in its place (Copa Sudamericana 2026/27 group E: Independiente, provider
 * team 453, where the matches are Independiente Petrolero's, 15702). When
 * `ourPlayed` (our counts by `table`) holds that team, in the very table of
 * each of the absent team's rows, at that row's count (rev-2026-12-07-01), it
 * holds those matches either way: the row is still set apart, `pairedWith`
 * it; the log names both and the row stays a `table_disagrees` finding
 * (T-2041). At another count, in another table, or with two such teams, it
 * stays partial. Two absent teams, or one beside a row that disagrees, can be
 * a match between them that we do not hold, and stay in the partial text.
 * Pure.
 */
export function providerOnlyRow(
  rows: readonly {
    teamId: string;
    providerPlayed: number;
    ourPlayed: number | undefined;
    table?: string;
  }[],
  ourTeams: Iterable<string> = [],
  ourPlayed: ReadonlyMap<string, ReadonlyMap<string, number>> = new Map(),
): string | null {
  const verdict = providerOnlyVerdict(rows, ourTeams, ourPlayed);
  return 'teamId' in verdict ? verdict.teamId : null;
}

/**
 * `providerOnlyRow` with the reason when there is no such row (T-2036): the
 * standings job logs it for a season with a team absent from our tables, so a
 * row that stays partial says which condition held it. Pure.
 */
export function providerOnlyVerdict(
  rows: readonly {
    teamId: string;
    providerPlayed: number;
    ourPlayed: number | undefined;
    table?: string;
  }[],
  ourTeams: Iterable<string> = [],
  ourPlayed: ReadonlyMap<string, ReadonlyMap<string, number>> = new Map(),
): { teamId: string; pairedWith?: string } | { reason: string } {
  const absent = new Set(
    rows.filter((r) => r.ourPlayed === undefined && r.providerPlayed > 0).map((r) => r.teamId),
  );
  if (absent.size !== 1) return { reason: `${absent.size} teams absent from our tables` };
  const teamId = [...absent][0]!;
  // A team with a row of ours in another table of the season is not absent:
  // its gap there is a gap (review round 2).
  if (rows.some((r) => r.teamId === teamId && r.ourPlayed !== undefined)) {
    return { reason: 'the absent team has a row of ours in another table' };
  }
  const others = rows.filter((r) => r.teamId !== teamId);
  if (others.length === 0) return { reason: 'no other row' };
  const disagree = others.filter(
    (r) =>
      !(r.ourPlayed === r.providerPlayed || (r.ourPlayed === undefined && r.providerPlayed === 0)),
  );
  if (disagree.length > 0) {
    return { reason: `${disagree.length} other rows disagree (first ${disagree[0]!.teamId})` };
  }
  const theirs = new Set(rows.map((r) => r.teamId));
  const without = [...new Set(ourTeams)].filter((team) => !theirs.has(team));
  if (without.length === 1) {
    // The same row under another identity (T-2041): in the very table of
    // each of the absent team's rows, our team is held at that row's count
    // (review rev-2026-12-07-01: a count in another group is no evidence).
    const ours = without[0]!;
    const absentRows = rows.filter((r) => r.teamId === teamId && r.providerPlayed > 0);
    if (
      absentRows.length > 0 &&
      absentRows.every(
        (r) => r.table !== undefined && ourPlayed.get(r.table)?.get(ours) === r.providerPlayed,
      )
    ) {
      return { teamId, pairedWith: ours };
    }
  }
  if (without.length > 0) {
    return {
      reason: `${without.length} teams of our tables have no provider row (first ${without[0]})`,
    };
  }
  return { teamId };
}

@Injectable()
export class IngestionJobsService {
  private readonly log = new Logger('Ingestion');
  private readonly store: IngestStore;
  private readonly backlogBatch = backlogBatch(process.env.INGESTION_BACKLOG_BATCH);
  /** The recent asks one post-match run sends (T-1823, D-417): 30 unless set. */
  private readonly recentBatch = detailBatch(process.env.INGESTION_DETAIL_BATCH);
  private readonly refetchShare = refetchShare(process.env.INGESTION_REFETCH_SHARE);
  private readonly squadsPerDay = squadsPerDay(process.env.INGESTION_SQUADS_PER_DAY);
  private readonly clubFactsBatch = clubFactsBatch(process.env.INGESTION_CLUB_FACTS_BATCH);
  private readonly clubFacts: ClubFactsStore;
  private readonly peopleNamesBatch = peopleNamesBatch(process.env.INGESTION_PEOPLE_NAMES_BATCH);
  private readonly personNames: PersonNameStore;
  private readonly peopleBiosBatch = peopleBiosBatch(process.env.INGESTION_PEOPLE_BIOS_BATCH);
  private readonly personBios: PersonBioStore;
  private readonly kitColoursBatch = kitColoursBatch(process.env.INGESTION_KIT_COLOURS_BATCH);
  private readonly kitColourStore: KitColourStore;
  private readonly playerSeasonsBatch = playerSeasonsBatch(
    process.env.INGESTION_PLAYER_SEASONS_BATCH,
  );
  private readonly playerSeasonStore: PlayerSeasonStore;
  private readonly teamSeasonsBatch = teamSeasonsBatch(process.env.INGESTION_TEAM_SEASONS_BATCH);
  private readonly teamSeasonStore: TeamSeasonStore;
  private readonly coachesBatch = coachesBatch(process.env.INGESTION_COACHES_BATCH);
  private readonly coachStore: CoachStore;
  private readonly transfersBatch = transfersBatch(process.env.INGESTION_TRANSFERS_BATCH);
  private readonly transferStore: TransferStore;
  /** Every writer's person photos, by the one rule for a person's several ids (T-1869). */
  private readonly personPhotos: PersonPhotos;
  /** When the live job last asked for a match that left the live list, by fixture id. */
  private readonly leftLiveListAskedAt = new Map<string, number>();
  /** Minutes between two detail asks about a match in play; 0 is off (T-1782, D-382). */
  private readonly liveDetailMinutes = liveDetailMinutes(process.env.INGESTION_LIVE_DETAIL_MINUTES);
  /** When the live job last asked for a match in play's detail, by fixture id. */
  private readonly liveDetailAskedAt = new Map<string, number>();
  /** At most this many detail asks a live tick. */
  private readonly liveDetailPerTick = LIVE_DETAIL_PER_TICK;
  /** The UTC day the budget pause of the live statistics was last logged. */
  private liveDetailBudgetDay: string | null = null;
  /** The UTC day the line-up re-asks last said the standard share was spent (T-1823). */
  private lineupReaskBudgetDay: string | null = null;

  constructor(
    @Inject(PG_POOL) pool: Pool,
    @Inject(INGESTION_SOURCES) private readonly sources: IngestionSources,
    private readonly runs: IngestRunsService,
    private readonly standings: StandingsService,
    private readonly coverage: CoverageService,
    resolver: EntityResolverService,
    private readonly dataQuality: DataQualityService,
    private readonly alerts: MatchAlertsService,
    private readonly media: MediaService,
  ) {
    // One instance, one memory of persons' ids, for every writer of a photo (T-1869).
    this.personPhotos = new PersonPhotos(pool, media);
    this.store = new IngestStore(pool, resolver, media, this.personPhotos);
    this.personNames = new PersonNameStore(pool);
    this.personBios = new PersonBioStore(pool);
    this.kitColourStore = new KitColourStore(pool);
    this.playerSeasonStore = new PlayerSeasonStore(pool);
    this.teamSeasonStore = new TeamSeasonStore(pool);
    this.clubFacts = new ClubFactsStore(pool);
    this.coachStore = new CoachStore(pool, resolver, media, this.personPhotos);
    this.transferStore = new TransferStore(pool);
  }

  /** Runs one job by name. The scheduler and the tests both come through here. */
  run(job: IngestJob, now: Date = new Date()): Promise<JobReport> {
    switch (job) {
      case 'fixtures':
        return this.fixtures(now);
      case 'live':
        return this.live(now);
      case 'lineups':
        return this.lineups(now);
      case 'standings':
        return this.standingsCheck(now);
      case 'post_match':
        return this.postMatch(now);
      case 'squads':
        return this.squads(now);
      case 'people_names':
        return this.peopleNames(now);
      case 'kit_colours':
        return this.kitColours(now);
      case 'player_seasons':
        return this.playerSeasons(now);
      case 'team_seasons':
        return this.teamSeasons(now);
      case 'coaches':
        return this.coaches(now);
      case 'transfers':
        return this.transfers(now);
    }
  }

  /**
   * Teams' season statistics as the provider counts them (T-1437, D-228):
   * each team with a finished match in a season we hold, past seasons once
   * and current ones weekly and after each match day, within
   * `INGESTION_TEAM_SEASONS_BATCH` a run and the bulk tier of the budget.
   * `itemsWritten` is the seasons with statistics; `team_season_fetch` holds
   * each ask.
   */
  teamSeasons(now: Date = new Date()): Promise<JobReport> {
    return this.track('team_seasons', async (source) => {
      const shares = parseTierShares(process.env);
      const sweep = await sweepTeamSeasons({
        provider: source.provider,
        adapter: source.adapter,
        store: this.teamSeasonStore,
        now,
        // The replay source has no team statistics recorded: asking would only fail.
        batch: this.sources.kind === 'replay' ? 0 : this.teamSeasonsBatch,
        budget: this.sources.dailyBudget ?? null,
        bulkPercent: 'error' in shares ? DEFAULT_TIER_SHARES.bulk : shares.bulk,
        requestsToday: await this.runs.requestsToday(source.provider, now),
        // Spaced where a provider's plan is held to a budget (T-1422); not in a test.
        ...(this.sources.dailyBudget === undefined
          ? { pacer: { pace: () => Promise.resolve() } }
          : {}),
      });
      this.log.log('team seasons', {
        event: 'ingest.team_seasons',
        provider: source.provider,
        asked: sweep.asked,
        answered: sweep.answered,
        written: sweep.written,
        empty: sweep.empty,
        ...(sweep.idle === undefined ? {} : { idle: sweep.idle }),
      });
      const partial = sweep.refused.join('; ');
      return {
        job: 'team_seasons',
        provider: source.provider,
        itemsSeen: sweep.answered,
        itemsWritten: sweep.written,
        ...(partial === '' ? {} : { partial }),
      };
    });
  }

  /**
   * Each team's coaches and their careers (T-1439, D-230): every club and
   * national team of a current season is asked once, again when a newer
   * line-up names a coach the stored careers do not make current, and again
   * after 30 days, within `INGESTION_COACHES_BATCH` a run and the bulk tier
   * of the budget, the asks spaced by the `AskPacer`. First, at no cost, the
   * line-ups' coach references the coach id space moved out are put back for
   * each coach adopted since. `itemsWritten` is coaches written, spells kept
   * and references put back.
   */
  coaches(now: Date = new Date()): Promise<JobReport> {
    return this.track('coaches', async (source) => {
      const shares = parseTierShares(process.env);
      const sweep = await sweepCoaches({
        provider: source.provider,
        adapter: source.adapter,
        store: this.coachStore,
        now,
        // The replay source has no coaches recorded: asking would only fail.
        batch: this.sources.kind === 'replay' ? 0 : this.coachesBatch,
        budget: this.sources.dailyBudget ?? null,
        bulkPercent: 'error' in shares ? DEFAULT_TIER_SHARES.bulk : shares.bulk,
        requestsToday: await this.runs.requestsToday(source.provider, now),
        pacer: new AskPacer(),
      });
      this.log.log('coaches', {
        event: 'ingest.coaches',
        provider: source.provider,
        asked: sweep.asked,
        answered: sweep.answered,
        coaches: sweep.coaches,
        spells: sweep.spells,
        queued: sweep.queued,
        restored: sweep.restored,
        ...(sweep.idle === undefined ? {} : { idle: sweep.idle }),
      });
      const partial = sweep.refused.join('; ');
      return {
        job: 'coaches',
        provider: source.provider,
        itemsSeen: sweep.answered,
        itemsWritten: sweep.written,
        ...(partial === '' ? {} : { partial }),
      };
    });
  }

  /**
   * Transfers as the provider lists them (T-1440, D-231): each club of a
   * current season, then each player named in a current season's line-up, is
   * asked for its moves when never asked and again weekly in a transfer
   * window, monthly otherwise, within `INGESTION_TRANSFERS_BATCH` a run and
   * the bulk tier of the budget. `itemsWritten` is the moves stored;
   * `team_transfer_fetch` and `person_transfer_fetch` hold each ask.
   */
  transfers(now: Date = new Date()): Promise<JobReport> {
    return this.track('transfers', async (source) => {
      const shares = parseTierShares(process.env);
      const sweep = await sweepTransfers({
        provider: source.provider,
        adapter: source.adapter,
        store: this.transferStore,
        now,
        // The replay source has no transfers recorded: asking would only fail.
        batch: this.sources.kind === 'replay' ? 0 : this.transfersBatch,
        budget: this.sources.dailyBudget ?? null,
        bulkPercent: 'error' in shares ? DEFAULT_TIER_SHARES.bulk : shares.bulk,
        requestsToday: await this.runs.requestsToday(source.provider, now),
      });
      this.log.log('transfers', {
        event: 'ingest.transfers',
        provider: source.provider,
        asked: sweep.asked,
        answered: sweep.answered,
        written: sweep.written,
        ...(sweep.idle === undefined ? {} : { idle: sweep.idle }),
      });
      const partial = sweep.refused.join('; ');
      return {
        job: 'transfers',
        provider: source.provider,
        itemsSeen: sweep.answered,
        itemsWritten: sweep.written,
        ...(partial === '' ? {} : { partial }),
      };
    });
  }

  /**
   * Players' season totals and careers as the provider counts them (T-1431,
   * D-223): each player named in a current season's line-up is asked for his
   * season once and again after each match, and for his career once a month,
   * within `INGESTION_PLAYER_SEASONS_BATCH` a run and the bulk tier of the
   * budget. `itemsWritten` is the season lines and career teams kept;
   * `player_season_fetch` and `player_career_fetch` hold each ask.
   */
  playerSeasons(now: Date = new Date()): Promise<JobReport> {
    return this.track('player_seasons', async (source) => {
      const shares = parseTierShares(process.env);
      const sweep = await sweepPlayerSeasons({
        provider: source.provider,
        adapter: source.adapter,
        store: this.playerSeasonStore,
        now,
        // The replay source has no player seasons recorded: asking would only fail.
        batch: this.sources.kind === 'replay' ? 0 : this.playerSeasonsBatch,
        budget: this.sources.dailyBudget ?? null,
        bulkPercent: 'error' in shares ? DEFAULT_TIER_SHARES.bulk : shares.bulk,
        requestsToday: await this.runs.requestsToday(source.provider, now),
      });
      this.log.log('player seasons', {
        event: 'ingest.player_seasons',
        provider: source.provider,
        asked: sweep.asked,
        answered: sweep.answered,
        written: sweep.written,
        unmapped: sweep.unmapped,
        ...(sweep.idle === undefined ? {} : { idle: sweep.idle }),
      });
      const partial = sweep.refused.join('; ');
      return {
        job: 'player_seasons',
        provider: source.provider,
        itemsSeen: sweep.answered,
        itemsWritten: sweep.written,
        ...(partial === '' ? {} : { partial }),
      };
    });
  }

  /**
   * The shirts of past matches (T-1417, D-218): each finished match with a
   * stored line-up and a side without a shirt is asked for its line-up once,
   * newest first, within `INGESTION_KIT_COLOURS_BATCH` a run and the bulk tier
   * of the budget, and the answer goes through the line-up writer, which keeps
   * the shirts and the club's colour. `itemsWritten` is the sides given a
   * shirt; `fixture_kit_fetch` holds each ask.
   */
  kitColours(now: Date = new Date()): Promise<JobReport> {
    return this.track('kit_colours', async (source) => {
      const shares = parseTierShares(process.env);
      const sweep = await sweepKitColours({
        provider: source.provider,
        adapter: source.adapter,
        store: this.kitColourStore,
        write: async (fixtureId, lineup) => {
          await this.store.saveLineup(source.provider, fixtureId, lineup);
        },
        now,
        // The replay source answers only the matches it recorded: nothing owed.
        batch: this.sources.kind === 'replay' ? 0 : this.kitColoursBatch,
        budget: this.sources.dailyBudget ?? null,
        bulkPercent: 'error' in shares ? DEFAULT_TIER_SHARES.bulk : shares.bulk,
        requestsToday: await this.runs.requestsToday(source.provider, now),
      });
      this.log.log('kit colours', {
        event: 'ingest.kit_colours',
        provider: source.provider,
        asked: sweep.asked,
        answered: sweep.answered,
        shirts: sweep.shirts,
        ...(sweep.idle === undefined ? {} : { idle: sweep.idle }),
      });
      const partial = sweep.refused.join('; ');
      return {
        job: 'kit_colours',
        provider: source.provider,
        itemsSeen: sweep.answered,
        itemsWritten: sweep.shirts,
        ...(partial === '' ? {} : { partial }),
      };
    });
  }

  /**
   * Full names for people stored under the feed's short form (T-1398, D-213):
   * each is asked about once through the provider's player profile, within
   * `INGESTION_PEOPLE_NAMES_BATCH` a run and the bulk tier of the budget, and
   * the name is written only where the profile agrees with the short form.
   * Then, in what is left of the run, the bio pass (T-1428, D-220): each
   * player's profile once, within `INGESTION_PEOPLE_BIOS_BATCH`, filling the
   * birth date, nationality and height still empty. `itemsWritten` is the
   * names and bios written; `person_name_fetch` and `person_bio_fetch` hold
   * each ask.
   */
  peopleNames(now: Date = new Date()): Promise<JobReport> {
    return this.track('people_names', async (source) => {
      const shares = parseTierShares(process.env);
      const bulkPercent = 'error' in shares ? DEFAULT_TIER_SHARES.bulk : shares.bulk;
      const budget = this.sources.dailyBudget ?? null;
      // The replay source has no profiles recorded: asking would only fail.
      const replay = this.sources.kind === 'replay';
      const requestsToday = await this.runs.requestsToday(source.provider, now);
      const started = Date.now();
      const sweep = await sweepPeopleNames({
        provider: source.provider,
        adapter: source.adapter,
        store: this.personNames,
        now,
        batch: replay ? 0 : this.peopleNamesBatch,
        budget,
        bulkPercent,
        requestsToday,
      });
      const bios = await sweepPeopleBios({
        provider: source.provider,
        adapter: source.adapter,
        store: this.personBios,
        now,
        batch: replay ? 0 : this.peopleBiosBatch,
        budget,
        bulkPercent,
        requestsToday: requestsToday + sweep.asked,
        runMs: PEOPLE_NAMES_RUN_MS - (Date.now() - started),
      });
      this.log.log('people names', {
        event: 'ingest.people_names',
        provider: source.provider,
        asked: sweep.asked,
        answered: sweep.answered,
        written: sweep.written,
        kept: sweep.kept,
        ...(sweep.idle === undefined ? {} : { idle: sweep.idle }),
        bios: {
          asked: bios.asked,
          answered: bios.answered,
          written: bios.written,
          kept: bios.kept,
          ...(bios.idle === undefined ? {} : { idle: bios.idle }),
        },
      });
      const partial = [...sweep.refused, ...bios.refused].join('; ');
      return {
        job: 'people_names',
        provider: source.provider,
        itemsSeen: sweep.answered + bios.answered,
        itemsWritten: sweep.written + bios.written,
        ...(partial === '' ? {} : { partial }),
      };
    });
  }

  /**
   * Player photos for players already in our records (T-1324): each mapped
   * club of the current seasons asked for its squad at most once a month,
   * within `INGESTION_SQUADS_PER_DAY`, and every listed player we hold has his
   * photo address handed to the media store. Then the club-and-ground pass
   * (T-1438, D-229): each competition season's teams and each ground the
   * provider can describe, within `INGESTION_CLUB_FACTS_BATCH` and the bulk
   * tier, which writes the clubs' founding years and home grounds and the
   * grounds' capacity, address, surface and picture.
   */
  squads(now: Date = new Date()): Promise<JobReport> {
    return this.track('squads', async (source, targets) => {
      const sweep = await sweepSquads({
        provider: source.provider,
        adapter: source.adapter,
        store: this.store,
        photos: this.personPhotos,
        seasonIds: seasonIdsOf(targets),
        now,
        perDay: this.squadsPerDay,
        budget: this.sources.dailyBudget ?? null,
        requestsToday: await this.runs.requestsToday(source.provider, now),
        // Spaced where a provider's plan is held to a budget (T-1637); not in a test.
        ...(this.sources.dailyBudget === undefined
          ? { pacer: { pace: () => Promise.resolve() } }
          : {}),
      });
      const shares = parseTierShares(process.env);
      const facts = await sweepClubFacts({
        provider: source.provider,
        adapter: source.adapter,
        store: this.clubFacts,
        media: this.media,
        now,
        // The replay source has no teams or grounds recorded: asking would only fail.
        batch: this.sources.kind === 'replay' ? 0 : this.clubFactsBatch,
        budget: this.sources.dailyBudget ?? null,
        bulkPercent: 'error' in shares ? DEFAULT_TIER_SHARES.bulk : shares.bulk,
        requestsToday: await this.runs.requestsToday(source.provider, now),
      });
      this.log.log('club and ground facts', {
        event: 'ingest.club_facts',
        provider: source.provider,
        asked: facts.asked,
        answered: facts.answered,
        clubs_written: facts.clubsWritten,
        venues_written: facts.venuesWritten,
        unmapped_venues: facts.unmappedVenues,
        ...(facts.idle === undefined ? {} : { idle: facts.idle }),
      });
      this.log.log('squads swept', {
        event: 'ingest.squads',
        provider: source.provider,
        asked: sweep.asked,
        answered: sweep.answered,
        listed: sweep.listed,
        noted: sweep.noted,
        ...(sweep.idle === undefined ? {} : { idle: sweep.idle }),
      });
      const partial = [...sweep.refused, ...facts.refused].join('; ');
      return {
        job: 'squads',
        provider: source.provider,
        itemsSeen: sweep.listed + facts.teamsSeen,
        // A photo address is not football data; a club's or a ground's facts are.
        itemsWritten: facts.clubsWritten + facts.venuesWritten,
        ...(partial === '' ? {} : { partial }),
      };
    });
  }

  /**
   * The schedule of a fixture and everything the list carries: teams, kick-off,
   * status, scores. The window is a few days either side of now, so a
   * postponement or a rearranged kick-off is picked up, not only new matches.
   */
  fixtures(now: Date = new Date()): Promise<JobReport> {
    const replay = this.sources.kind === 'replay';
    const sweep = !replay && now.getUTCHours() === SCHEDULE_SWEEP_HOUR;
    return this.track(
      'fixtures',
      (source, targets) =>
        this.ingestFixtures(source, targets, (target) => {
          if (replay) return { from: REPLAY_QUERY.from, to: REPLAY_QUERY.to };
          const { from, to } = fixtureWindow(now, target.seasonEnd);
          // The daily sweep asks for the whole season where that is one
          // request, so a schedule published past the season's recorded end
          // is still learned (T-505).
          return sweep ? { from, to, wholeSeason: true } : { from, to };
        }),
      // The daily sweep is the same job over a wider span, and says so (T-505).
      sweep ? 'schedule' : null,
    );
  }

  /**
   * The same ingestion over a season's whole span, once (T-030).
   *
   * `fixtures` asks for a window around now, which is right for a schedule and
   * wrong for a deployment that has just been given a licence: it learns about
   * this week and nothing before it. A standings table then refuses to write,
   * correctly -- "provider 5 played, we have 1" -- because a table beside a
   * match list that contradicts it is worse than no table.
   *
   * Recorded as a `fixtures` run with the scope `backfill`, not as a job of its
   * own: it is the same work over a wider window, `ingest_run.job` names the
   * five jobs there are, and the open-run lock is what stops it colliding with
   * the schedule. Not scheduled, because a season starts once.
   *
   * With a season label it reads that season instead, for every competition
   * the catalogue holds it for -- a past season added with `--add-season` so
   * the model can learn from it (T-512, D-083). A past season is asked for
   * its own span and no further, and the run's scope names the label.
   */
  backfill(now: Date = new Date(), seasonLabel: string | null = null): Promise<JobReport> {
    return this.track(
      'fixtures',
      (source, targets) => {
        const replay = this.sources.kind === 'replay';
        return this.ingestFixtures(source, targets, (target) => {
          if (replay) return { from: REPLAY_QUERY.from, to: REPLAY_QUERY.to };
          if (seasonLabel !== null) {
            return { from: target.seasonStart, to: target.seasonEnd, wholeSeason: true };
          }
          return {
            wholeSeason: true,
            from: target.seasonStart,
            // To the season's end: the provider publishes the schedule
            // ahead, and the whole season is still one request (T-505).
            to:
              target.seasonEnd > dayIso(now, FIXTURE_WINDOW_FORWARD_DAYS)
                ? target.seasonEnd
                : dayIso(now, FIXTURE_WINDOW_FORWARD_DAYS),
          };
        });
      },
      seasonLabel === null ? 'backfill' : `backfill ${seasonLabel}`,
      seasonLabel,
    );
  }

  /**
   * One pass over the targets, asking each for the window it is given. Shared
   * by the scheduled job and the backfill so there is one writer, one set of
   * refusals and one coverage recomputation however wide the window is.
   */
  private async ingestFixtures(
    source: { provider: Provider; adapter: ProviderAdapter },
    targets: PollTarget[],
    window: (target: PollTarget) => { from: string; to: string; wholeSeason?: boolean },
  ): Promise<JobReport> {
    const replay = this.sources.kind === 'replay';
    let seen = 0;
    let written = 0;
    const refused: string[] = [];
    const unresolved = new Set<string>();
    const seasons = new Set<string>();

    for (const target of targets) {
      const { from, to, wholeSeason } = window(target);
      const result = await source.adapter.listFixtures({
        competitionExternalId: target.competitionExternalId,
        seasonLabel: replay ? REPLAY_QUERY.seasonLabel : target.seasonLabel,
        from,
        to,
        ...(wholeSeason === true ? { wholeSeason } : {}),
      });
      if (!result.ok) {
        refused.push(`${target.seasonLabel}: ${describe(result.error)}`);
        continue;
      }
      seen += result.data.length;
      // The seasons this answer speaks for: the one asked about, and any a
      // listed match belongs to (a list can straddle two editions).
      const answered = new Set<string>([target.seasonId]);
      for (const fixture of result.data) {
        const write = await this.store.saveFixture(source.provider, target, fixture, 'fixtures');
        if (write.refused !== undefined) refused.push(`${target.seasonLabel}: ${write.refused}`);
        written += write.changed;
        if (write.seasonId !== undefined) {
          seasons.add(write.seasonId);
          answered.add(write.seasonId);
        }
        for (const id of write.unresolved) unresolved.add(id);
      }
      // The list was answered: once per season per run, never per match (T-1371).
      for (const seasonId of answered) {
        await this.store.notePolled(source.provider, seasonId, { from, to, wholeSeason });
      }
    }
    // What arrived decides what the season's modules may claim (T-027).
    written += await this.coverage.recomputeMany([...seasons]);
    return this.report('fixtures', source.provider, seen, written, refused, unresolved);
  }

  /**
   * The state of matches that should be under way. Asked for by id, so a
   * provider that answers "everything live right now" is filtered to ours and a
   * match nobody here follows costs nothing.
   */
  async live(now: Date = new Date()): Promise<JobReport> {
    // Matches the list answered about without a change, where no clock moves
    // the row: told to the open pages once the run is recorded (T-1394).
    const unchanged: string[] = [];
    const report = await this.track('live', async (source, targets) => {
      // The wall clock, not `now`: the statistics asks stop on real time (T-1782).
      const tickStarted = Date.now();
      const nowIso = now.toISOString();
      const from = new Date(now.getTime() - LIVE_WINDOW_AFTER_MINUTES * 60 * 1000).toISOString();
      const to = new Date(now.getTime() + LIVE_WINDOW_BEFORE_MINUTES * 60 * 1000).toISOString();
      let seen = 0;
      let written = 0;
      const refused: string[] = [];
      const unresolved = new Set<string>();
      const seasons = new Set<string>();

      const known: { target: PollTarget; externalIds: string[] }[] = [];
      // What we hold for each id asked about, so a match's state before this
      // tick can be read for its alerts (T-830).
      const held = new Map<string, { fixtureId: string; status: string; target: PollTarget }>();
      for (const target of targets) {
        const ids = await this.store.fixtureExternalIds(
          source.provider,
          target.competitionId,
          from,
          to,
        );
        known.push({ target, externalIds: ids.map((k) => k.externalId) });
        for (const k of ids) held.set(k.externalId, { ...k, target });
      }
      // The matches held in play past the window (T-2022, D-491): back in
      // play, every minute in the list; the rest ride along when the list is
      // asked anyway, and those whose back-off ran out are asked by id below.
      // By competition, as the window's matches are (`fixtureExternalIds`).
      const competitionTarget = new Map<string, PollTarget>();
      for (const target of targets) {
        if (!competitionTarget.has(target.competitionId)) {
          competitionTarget.set(target.competitionId, target);
        }
      }
      const plan = followPlan(
        await this.store.inPlayBeyondWindow(
          source.provider,
          [...competitionTarget.keys()],
          from,
          FOLLOW_ROWS,
          restartUntil(now),
          now.toISOString(),
        ),
        now,
      );
      const listAsked = plan.inList.length > 0 || known.some((k) => k.externalIds.length > 0);
      // What the list is asked about past the window, by external id.
      const followed = new Map<string, { row: FollowedFixture; target: PollTarget }>();
      for (const row of [...plan.inList, ...(listAsked ? [...plan.byId, ...plan.riders] : [])]) {
        const target = competitionTarget.get(row.competitionId);
        if (target === undefined || held.has(row.externalId)) continue;
        followed.set(row.externalId, { row, target });
        known.push({ target, externalIds: [row.externalId] });
        held.set(row.externalId, { fixtureId: row.fixtureId, status: row.status, target });
      }
      const followAnswered = new Set<string>();
      // Every row of the plan, a restart the window already holds among them.
      const planRows = new Map<string, FollowedFixture>();
      for (const row of [...plan.inList, ...plan.byId, ...plan.riders]) {
        planRows.set(row.externalId, row);
      }
      const question = liveQuestion(known);
      const raised = new Set<string>();
      // The matches the list answered as in play, for their detail (T-1782).
      const inPlay: (InPlayMatch & { target: PollTarget; listIncidents: boolean })[] = [];

      if (question.externalIds.length > 0) {
        const result = await source.adapter.getLive({ fixtureExternalIds: question.externalIds });
        if (!result.ok) {
          refused.push(`${question.seasonLabels.join(', ')}: ${describe(result.error)}`);
        } else {
          seen += result.data.length;
          const answered = new Set<string>();
          for (const fixture of result.data) {
            const target = question.targetOf.get(fixture.externalId);
            if (target === undefined) continue;
            answered.add(fixture.externalId);
            const heldId = held.get(fixture.externalId)?.fixtureId;
            const before = heldId === undefined ? null : await this.alerts.before(heldId);
            const write = await this.store.saveFixture(source.provider, target, fixture, 'live');
            if (write.refused !== undefined) refused.push(write.refused);
            written += write.changed;
            if (write.seasonId !== undefined) seasons.add(write.seasonId);
            for (const id of write.unresolved) unresolved.add(id);
            if (write.changed === 0 && write.fixtureId !== undefined && clockStopped(fixture)) {
              unchanged.push(write.fixtureId);
            }
            const follow = planRows.get(fixture.externalId);
            if (follow !== undefined && write.refused === undefined) {
              followAnswered.add(fixture.externalId);
              await this.store.noteInPlayAsk(source.provider, follow.fixtureId, nowIso, {
                status: fixture.status,
                by: 'list',
              });
            }
            if (fixture.status === 'live' && write.fixtureId !== undefined) {
              inPlay.push({
                fixtureId: write.fixtureId,
                externalId: fixture.externalId,
                kickoffAt: fixture.kickoffAt,
                target,
                listIncidents: fixture.incidents !== undefined,
              });
            }
            // The live list's own events, where it carries them (T-830): a
            // scorer or a red card within the minute, not the half hour.
            if (fixture.incidents !== undefined && write.fixtureId !== undefined) {
              const saved = await this.store.saveIncidents(
                source.provider,
                write.fixtureId,
                fixture.incidents,
              );
              written += saved.changed;
              for (const id of saved.unresolved) unresolved.add(id);
            }
            if (before !== null) {
              const hints =
                fixture.halfTimeBreak === undefined ? {} : { halfTimeBreak: fixture.halfTimeBreak };
              for (const id of await this.alerts.after(before, hints)) raised.add(id);
            }
          }

          // A match we hold as live that the list no longer carries has
          // usually ended: ask for it by id, so its result is not half an
          // hour late (T-830).
          for (const [externalId, match] of held) {
            if (answered.has(externalId)) continue;
            // Past the window (T-2022): only a match back in play is asked
            // for at once; the rest wait for their back-off, below.
            const follow = followed.get(externalId);
            if (follow !== undefined && !resumed(follow.row, now)) {
              // The list was asked and did not carry it: a probe is answered.
              if (probe(follow.row, now)) {
                await this.store.noteInPlayAsk(source.provider, match.fixtureId, nowIso, null);
              }
              continue;
            }
            if (match.status !== 'live') continue;
            const last = this.leftLiveListAskedAt.get(match.fixtureId);
            if (
              last !== undefined &&
              now.getTime() - last < LEFT_LIVE_LIST_RETRY_MINUTES * 60 * 1000
            ) {
              continue;
            }
            this.leftLiveListAskedAt.set(match.fixtureId, now.getTime());
            const before = await this.alerts.before(match.fixtureId);
            const detail = await this.ingestDetail(
              source,
              { externalId, fixtureId: match.fixtureId, target: match.target },
              null,
              'live',
            );
            if (detail.refused !== undefined) {
              refused.push(detail.refused);
              continue;
            }
            seen += 1;
            written += detail.written;
            seasons.add(match.target.seasonId);
            for (const id of detail.unresolved) unresolved.add(id);
            if (before !== null) for (const id of await this.alerts.after(before)) raised.add(id);
            if (follow !== undefined && detail.status !== undefined) {
              await this.store.noteInPlayAsk(source.provider, match.fixtureId, nowIso, {
                status: detail.status,
                by: 'fixture',
              });
            }
          }
        }
      }

      // Held in play past the window, the back-off run out, and not answered
      // by the list this tick: asked by id (T-2022, D-491), on the standard
      // tier -- a match nobody has seen in play is not the live reserve's.
      for (const row of plan.byId) {
        if (followAnswered.has(row.externalId)) continue;
        const target = competitionTarget.get(row.competitionId);
        if (target === undefined) continue;
        const before = await this.alerts.before(row.fixtureId);
        const detail = await withBudgetTier('standard', () =>
          this.ingestDetail(
            source,
            { externalId: row.externalId, fixtureId: row.fixtureId, target },
            null,
            'live',
          ),
        );
        await this.store.noteInPlayAsk(
          source.provider,
          row.fixtureId,
          nowIso,
          detail.status === undefined ? null : { status: detail.status, by: 'fixture' },
        );
        if (detail.refused !== undefined) {
          refused.push(detail.refused);
          continue;
        }
        seen += 1;
        written += detail.written;
        seasons.add(target.seasonId);
        for (const id of detail.unresolved) unresolved.add(id);
        if (before !== null) for (const id of await this.alerts.after(before)) raised.add(id);
      }
      // What the list recorded goes to the alerts queue now, before the
      // statistics asks below (T-1782, as T-1419 did for post-match): a goal
      // is not held behind fifteen detail requests. One push per member (T-830).
      await this.alerts.dispatch([...raised]);

      // The statistics of the matches in play (T-1782, D-382).
      const details = await this.inPlayDetails(source, inPlay, now, tickStarted);
      seen += details.seen;
      written += details.written;
      refused.push(...details.refused);
      for (const id of details.unresolved) unresolved.add(id);
      for (const id of details.seasons) seasons.add(id);

      written += await this.coverage.recomputeMany([...seasons]);
      return this.report('live', source.provider, seen, written, refused, unresolved);
    });
    // After `track` has recorded the run: the snapshot each page is sent
    // reads this run as the live list's latest answer (D-209).
    if (unchanged.length > 0 && report.itemsSeen > 0) {
      await this.store.noteLiveAnswered(unchanged);
    }
    return report;
  }

  /**
   * Announced line-ups for matches about to start, or just started -- and, for
   * the next three days' matches, who the provider says will miss them (T-103).
   * Which line-ups, in which order, is `lineupAsks` (T-1625, D-293): from 75
   * minutes before kick-off, the ones not stored yet first.
   */
  lineups(now: Date = new Date()): Promise<JobReport> {
    return this.track('lineups', async (source, targets) => {
      const { from, to } = lineupWindow(now);
      const candidates = lineupAsks(
        await this.store.lineupCandidates(
          source.provider,
          [...new Set(targets.map((t) => t.competitionId))],
          from,
          to,
        ),
        now,
      );
      let seen = 0;
      let written = 0;
      const refused: string[] = [];
      const unresolved = new Set<string>();
      // This run's team news (T-832): handed to the alerts queue at its end (T-835).
      const raised = new Set<string>();

      // Fixtures whose line-up is not announced yet: the provider's answer,
      // asked again next run while the window holds them (T-1376).
      const waiting: string[] = [];

      for (const candidate of candidates) {
        const result = await source.adapter.getLineup(candidate.externalId);
        if (!result.ok) {
          if (lineupAnswer(result) === 'waiting') waiting.push(candidate.externalId);
          else refused.push(`${candidate.externalId}: ${describe(result.error)}`);
          continue;
        }
        seen += 1;
        const before = await this.alerts.teamNewsBefore(candidate.fixtureId);
        const write = await this.store.saveLineup(
          source.provider,
          candidate.fixtureId,
          result.data,
        );
        written += write.changed;
        for (const id of write.unresolved) unresolved.add(id);
        if (before !== null)
          for (const id of await this.alerts.teamNewsAfter(before)) raised.add(id);
      }

      const asked: string[] = [];
      for (const due of await this.availabilityDue(source, targets, now)) {
        const result = await source.adapter.getAvailability(due.externalId);
        if (!result.ok) {
          // A provider that does not report availability says so every time;
          // that is its answer, not a failure of this run.
          if (result.error.kind === 'unsupported') break;
          refused.push(`${due.externalId}: ${describe(result.error)}`);
          continue;
        }
        seen += 1;
        asked.push(due.fixtureId);
        const before = await this.alerts.teamNewsBefore(due.fixtureId);
        const write = await this.store.saveAvailability(
          source.provider,
          due.fixtureId,
          result.data,
        );
        written += write.changed;
        for (const id of write.unresolved) unresolved.add(id);
        if (before !== null)
          for (const id of await this.alerts.teamNewsAfter(before)) raised.add(id);
      }

      written += await this.coverage.recomputeMany(
        await this.coverage.seasonsOf([...candidates.map((c) => c.fixtureId), ...asked]),
      );
      // One push per member for the run's team news (T-832, D-098's batch).
      await this.alerts.dispatch([...raised]);
      if (waiting.length > 0) {
        this.log.log('line-ups not announced yet', {
          event: 'ingest.lineups_waiting',
          provider: source.provider,
          waiting: waiting.length,
          fixtures: waiting,
        });
      }
      return {
        ...this.report('lineups', source.provider, seen, written, refused, unresolved),
        waiting: waiting.length,
      };
    });
  }

  /**
   * The statistics of the matches in play (T-1782, D-382): the live list
   * carries none, so each match it answered as live is asked for its detail
   * every `INGESTION_LIVE_DETAIL_MINUTES`, the longest-waiting first, at most
   * `LIVE_DETAIL_PER_TICK` a tick.
   *
   * It runs inside the live tick on the one ingestion worker, so it must not
   * hold the next tick: no new ask starts once `LIVE_DETAIL_DEADLINE_MS` of the
   * tick have gone (the matches left over are the longest-waiting next tick).
   * Each ask's alerts leave as soon as it is written. On the standard tier
   * (D-183); past that tier's share of the day nothing is asked, which is a
   * decision, not a failure: logged once a day, the run not made partial.
   */
  private async inPlayDetails(
    source: JobSource,
    inPlay: (InPlayMatch & { target: PollTarget; listIncidents: boolean })[],
    now: Date,
    tickStarted: number,
  ): Promise<{
    seen: number;
    written: number;
    refused: string[];
    unresolved: string[];
    seasons: string[];
  }> {
    const out = {
      seen: 0,
      written: 0,
      refused: [] as string[],
      unresolved: [] as string[],
      seasons: [] as string[],
    };
    forgetOldAsks(this.liveDetailAskedAt, now);
    let due = liveDetailAsks(
      inPlay,
      this.liveDetailAskedAt,
      now,
      this.liveDetailMinutes,
      this.liveDetailPerTick,
    );
    if (due.length === 0) return out;

    const budget = this.sources.dailyBudget;
    if (budget !== undefined) {
      const shares = parseTierShares(process.env);
      const ceiling = tierCeiling(
        budget,
        'standard',
        'error' in shares ? DEFAULT_TIER_SHARES : shares,
      );
      const left = liveDetailBudgetLeft(
        ceiling,
        await this.runs.requestsToday(source.provider, now),
      );
      if (left === 0) {
        const day = now.toISOString().slice(0, 10);
        if (this.liveDetailBudgetDay !== day) {
          this.liveDetailBudgetDay = day;
          this.log.log('live statistics paused: the standard share of the budget is spent', {
            event: 'ingest.live_detail_budget',
            ceiling,
            budget,
          });
        }
        return out;
      }
      due = due.slice(0, left);
    }

    await askUntilDeadline(
      due,
      async (match) => {
        this.liveDetailAskedAt.set(match.fixtureId, now.getTime());
        const before = await this.alerts.before(match.fixtureId);
        const detail = await withBudgetTier('standard', () =>
          this.ingestDetail(source, match, { inPlay: true, incidents: !match.listIncidents }),
        );
        if (detail.refused !== undefined) {
          out.refused.push(detail.refused);
          return;
        }
        out.seen += 1;
        out.written += detail.written;
        out.seasons.push(match.target.seasonId);
        out.unresolved.push(...detail.unresolved);
        if (before !== null) await this.alerts.dispatch(await this.alerts.after(before));
      },
      { startedAt: tickStarted },
    );
    return out;
  }

  /**
   * Everything after the whistle: incidents, team statistics, the periods and
   * the closing scores. Runs against matches that have finished recently, and
   * then against finished matches whose detail was never asked for (T-102) --
   * a season backfill writes the fixture list and nothing after the whistle --
   * and then against finished matches of the last two weeks still missing a
   * line-up, every six hours (T-1823, D-417; `internal/detail-sweep.ts`).
   */
  postMatch(now: Date = new Date()): Promise<JobReport> {
    return this.track('post_match', async (source, targets) => {
      // A match in play is the live job's to ask while it asks for details
      // (T-1782); the recent asks here then go to the matches just finished.
      const { recent, on } = await this.detailCandidates(source.provider, targets, now);
      // While a covered match is in play or kicks off within 30 minutes, the
      // backlog is held to `LIVE_BACKLOG_CAP` (T-2018, D-486): old matches
      // wait for a quiet hour rather than crowd the live tick.
      const limit = backlogLimit(this.backlogBatch, on);
      if (limit < this.backlogBatch) {
        this.log.log('post-match backlog capped while a match is on', {
          event: 'ingest.backlog_capped',
          batch: this.backlogBatch,
          limit,
        });
      }
      const backlog = await this.detailBacklog(source, targets, now, recent, limit);
      // A finished match still missing a line-up is asked again (T-1823),
      // right after the recent asks and before the backlog, within
      // `LINEUP_REASK_DEADLINE_MS` of the run's start.
      const lineups = await this.lineupReasksDue(source, targets, now, [...recent, ...backlog]);
      const owed = [...recent, ...lineups, ...backlog];
      const reasked = new Set(lineups.map((c) => c.fixtureId));
      // What an administrator asked the feed again for (T-913), within its share.
      const refetches = await this.refetchesDue(source, targets, owed);
      const candidates = [...owed, ...refetches];
      const refetchOf = new Map(refetches.map((r) => [r.fixtureId, r.requestId]));
      let seen = 0;
      let written = 0;
      const refused: string[] = [];
      const unresolved = new Set<string>();

      const watched = new Set(recent.map((c) => c.fixtureId));
      // The backlog and the re-asks are spaced (T-1422) where a provider's
      // plan is held to a budget; a replay source or a test is not.
      const pacer = this.sources.dailyBudget === undefined ? null : new AskPacer();
      const runStarted = Date.now();
      for (const candidate of candidates) {
        // No line-up re-ask starts once the run has had its time (T-1823
        // review): the other jobs on the shared worker wait behind this run.
        // The ones left are the longest-unasked on the next run.
        if (
          reasked.has(candidate.fixtureId) &&
          Date.now() - runStarted >= LINEUP_REASK_DEADLINE_MS
        ) {
          continue;
        }
        if (!watched.has(candidate.fixtureId)) await pacer?.pace();
        // A recent match's alerts (T-830): a full-time or a red card the live
        // list did not carry. A backlog match is long over and raises none,
        // so it is not read twice for nothing.
        const before = watched.has(candidate.fixtureId)
          ? await this.alerts.before(candidate.fixtureId)
          : null;
        // Only a just-finished match draws on the reserve (T-1365, D-183). A
        // missing line-up's re-ask (T-1823) is standard, the share D-382's
        // live statistics also draw on (the line-ups job itself is critical);
        // the backlog and the queued re-asks are bulk and stop first.
        const detail = await withBudgetTier(
          watched.has(candidate.fixtureId)
            ? 'critical'
            : reasked.has(candidate.fixtureId)
              ? 'standard'
              : 'bulk',
          () => this.ingestDetail(source, candidate),
        );
        if (detail.refused !== undefined) {
          refused.push(detail.refused);
          continue;
        }
        seen += 1;
        written += detail.written;
        for (const id of detail.unresolved) unresolved.add(id);
        // Handed over as soon as the match is written (T-1419): the rest of
        // the run -- the backlog, the re-asks, the coverage -- takes minutes,
        // and a full-time held until its end reached members three minutes late.
        if (before !== null) await this.alerts.dispatch(await this.alerts.after(before));
        const requestId = refetchOf.get(candidate.fixtureId);
        if (requestId !== undefined) {
          await this.dataQuality.recordRefetch(requestId, detail.written > 0);
        }
      }
      written += await this.coverage.recomputeMany(
        await this.coverage.seasonsOf(candidates.map((c) => c.fixtureId)),
      );
      return this.report('post_match', source.provider, seen, written, refused, unresolved);
    });
  }

  /**
   * One fixture's detail, asked for by id and written: the fixture, its
   * periods, incidents, statistics, line-up and player statistics. Shared by
   * the post-match run, the live job's ask about a match that left the live
   * list (T-830) and its asks about the matches in play (T-1782), so there is
   * one writer for a detail.
   *
   * A match in play (`inPlay`) is the live list's to score, clock and state:
   * the list wrote them seconds before, and a detail answer cached a little
   * behind would move them back (a goal, "Goal disallowed", the goal again:
   * three pushes). So the fixture row is not written from it, and its
   * incidents only where the list carries none (`incidents`); a shorter,
   * older list would delete the newest goal. The statistics, periods,
   * line-up and player statistics are written as for any detail. Nor does an
   * ask in play mark the detail fetched (`fixture_detail_fetch`): that mark
   * says the after-the-whistle detail was asked, which the backlog (T-102)
   * and the modules' `delayed` state read.
   *
   * Any answer that carried team statistics moves `fixture_stat_check`, the
   * page's "Stats updated" time; one without them leaves it, so frozen
   * figures go on to read as "may be behind" (rule 4). The players' own list
   * moves `fixture_player_stat_check` the same way (T-2094).
   */
  private async ingestDetail(
    source: JobSource,
    candidate: { externalId: string; fixtureId: string; target: PollTarget },
    inPlay: { inPlay: true; incidents: boolean } | null = null,
    /**
     * Whose write the fixture is (D-486's guard): the live job's own asks by
     * id -- a match that left the live list, and the follow-up past the window
     * (T-2022, D-491) -- write as `live`, so suspended -> live goes through at once.
     */
    job: 'live' | 'post_match' = 'post_match',
  ): Promise<{ refused?: string; written: number; unresolved: string[]; status?: string }> {
    const result = await source.adapter.getFixtureDetail(candidate.externalId);
    if (!result.ok) {
      return {
        refused: `${candidate.externalId}: ${describe(result.error)}`,
        written: 0,
        unresolved: [],
      };
    }
    if (inPlay === null) await this.store.markDetailFetched(source.provider, candidate.fixtureId);
    const detail = result.data;
    const fixtureWrite =
      inPlay === null
        ? await this.store.saveFixture(source.provider, candidate.target, detail.fixture, job)
        : null;
    const writes: WriteResult[] = [
      ...(fixtureWrite === null ? [] : [fixtureWrite]),
      await this.store.savePeriods(candidate.fixtureId, detail.periods),
      ...(inPlay === null || inPlay.incidents
        ? [await this.store.saveIncidents(source.provider, candidate.fixtureId, detail.incidents)]
        : []),
      await this.store.saveStatistics(candidate.fixtureId, detail.statistics),
    ];
    if (detail.statistics.length > 0) await this.store.markStatisticsAnswered(candidate.fixtureId);
    if (detail.lineup !== null) {
      writes.push(await this.store.saveLineup(source.provider, candidate.fixtureId, detail.lineup));
    }
    if (detail.playerStatistics !== null) {
      writes.push(
        await this.store.savePlayerStatistics(
          source.provider,
          candidate.fixtureId,
          detail.playerStatistics,
        ),
      );
      if (detail.playerStatistics.length > 0) {
        await this.store.markPlayerStatisticsAnswered(candidate.fixtureId);
      }
    }
    let written = 0;
    const unresolved: string[] = [];
    for (const write of writes) {
      written += write.changed;
      unresolved.push(...write.unresolved);
    }
    const refused = fixtureWrite?.refused;
    return {
      written,
      unresolved,
      // The status the provider gave, for the follow-up's record (T-2022).
      ...(refused === undefined ? { status: detail.fixture.status } : { refused }),
    };
  }

  /**
   * The provider's table, read as a check on ours.
   *
   * The table is derived from results (D-038), so there is no standings table
   * to fill. What the provider's table is good for is catching a hole — a
   * team whose played count here is behind the provider's has a fixture we
   * have not ingested. Disagreements make the run `partial` and name the
   * teams, which is how a silent gap becomes a visible one.
   *
   * A group stage's tables are one table per group (T-1333). They are the
   * only place the provider names a match's group, so they are written first
   * — each group-stage fixture takes the group both its teams are in
   * (`groupMembers`, `IngestStore.assignGroups`; the run's one write) — and
   * then compared group by group with the group tables ours builds from
   * those fixtures, not with a league table a group stage does not have.
   *
   * A league split into conferences (T-1667, D-319: Major League Soccer)
   * has one table per conference, each over all its clubs' league matches.
   * They name each club's conference, written to `season_conference`
   * (`IngestStore.saveConferences`), and are compared with the league table.
   */
  private standingsCheck(
    now: Date = new Date(),
    seasonLabel: string | null = null,
    competitionId: string | null = null,
  ): Promise<JobReport> {
    const scope =
      seasonLabel === null
        ? null
        : `standings ${seasonLabel}${competitionId === null ? '' : ` ${competitionId}`}`;
    return this.track(
      'standings',
      async (source, all) => {
        const targets =
          competitionId === null ? all : all.filter((t) => t.competitionId === competitionId);
        let seen = 0;
        let written = 0;
        const refused: string[] = [];
        const behind: string[] = [];

        for (const target of targets) {
          const result: AdapterResult<NormalisedStanding[]> = await source.adapter.getStandings({
            competitionExternalId: target.competitionExternalId,
            seasonLabel:
              this.sources.kind === 'replay' ? REPLAY_QUERY.seasonLabel : target.seasonLabel,
          });
          if (!result.ok) {
            refused.push(`${target.seasonLabel}: ${describe(result.error)}`);
            continue;
          }
          let unmapped = 0;

          // One season's tables together: its findings are recorded in one
          // write, which resolves what it no longer sees — a write per group
          // would resolve the group before it.
          const bySeason = new Map<string, NormalisedStanding[]>();
          for (const table of result.data) {
            seen += table.rows.length;
            bySeason.set(table.seasonLabel, [...(bySeason.get(table.seasonLabel) ?? []), table]);
          }

          for (const [label, tables] of bySeason) {
            // Compare the edition the provider's table is for, not the one the
            // poll started from — the same rule `saveFixture` follows.
            const seasonId = await this.store.seasonId(target, label);
            if (seasonId === null) {
              behind.push(`${label}: the provider has a table for a season we do not`);
              continue;
            }
            // Matched through `provider_mapping`, never by the provider's
            // spelling of a club (rule 1). A team nobody has identified is
            // counted, not silently dropped — it is the same gap seen from the
            // other end.
            const resolved: {
              group: string | null;
              /** The conference the table is (T-1667); null for any other table. */
              conference: string | null;
              /** Our stage the provider's table names (T-1399); null when it names none we hold. */
              stageId: string | null;
              rows: { name: string; played: number; teamId: string }[];
            }[] = [];
            let unmappedHere = 0;
            const stageIds = new Map<string, string | null>();
            for (const table of tables) {
              const rows: { name: string; played: number; teamId: string }[] = [];
              for (const row of table.rows) {
                const teamId = await this.store.resolveTeam(
                  source.provider,
                  row.team,
                  target.competitionId,
                );
                if (teamId === null) {
                  unmappedHere += 1;
                  continue;
                }
                rows.push({ name: row.team.name, played: row.played, teamId });
              }
              // A stage named and held scopes a group table to it (T-1399):
              // Argentina's Apertura and Clausura each have a group A. A name
              // we do not hold is read as no name -- compared as before.
              let stageId: string | null = null;
              if (table.group !== null && table.stage !== null) {
                if (!stageIds.has(table.stage)) {
                  stageIds.set(table.stage, await this.store.stageId(seasonId, table.stage));
                }
                stageId = stageIds.get(table.stage) ?? null;
              }
              resolved.push({
                group: table.group,
                conference: table.conference ?? null,
                stageId,
                rows,
              });
            }
            unmapped += unmappedHere;

            const grouped = resolved.filter((t) => t.group !== null);
            // Each stage's tables assign that stage's groups; tables naming no
            // stage assign across the season, as before.
            for (const stageId of new Set(grouped.map((t) => t.stageId))) {
              written += await this.store.assignGroups(
                seasonId,
                groupMembers(
                  grouped
                    .filter((t) => t.stageId === stageId)
                    .map((t) => ({ group: t.group, teamIds: t.rows.map((r) => r.teamId) })),
                ),
                stageId,
              );
            }
            // A season split into conferences (T-1667, D-319): each club's
            // conference, written for the competition page's conference
            // tables. Two conferences at least -- one alone splits nothing.
            // A conference table counts all its clubs' league matches, so it
            // is still compared with our league table below, as before.
            const conferences = resolved.filter((t) => t.group === null && t.conference !== null);
            if (new Set(conferences.map((t) => t.conference)).size >= 2) {
              written += await this.store.saveConferences(
                seasonId,
                groupMembers(
                  conferences.map((t) => ({
                    group: t.conference,
                    teamIds: t.rows.map((r) => r.teamId),
                  })),
                ).map((m) => ({ teamId: m.teamId, conference: m.group })),
              );
            }
            const mine = new Map<string, number>();
            if (resolved.some((t) => t.group === null)) {
              const ours = await this.standings.table(seasonId);
              for (const row of ours.data ?? []) mine.set(row.team.id, row.played);
            }
            // A table with no group and no conference in a season whose league
            // table is empty may be the sum of its group stages (T-1822): our
            // groups are read for it too, to say whether it is.
            const plain = resolved.filter((t) => t.group === null && t.conference === null);
            const ourGroups =
              grouped.length > 0 || (plain.length > 0 && mine.size === 0)
                ? await this.standings.groupTables(seasonId)
                : [];
            // Such a season's sums are compared with our group-stage totals:
            // a club that differs is named with our count, not every club as
            // "no row" against an empty league table.
            const sums = plain.length > 0 ? groupStagesPlayed(mine, ourGroups) : null;

            const compared: TableComparison[] = [];
            const rows: {
              name: string;
              teamId: string;
              providerPlayed: number;
              ourPlayed: number | undefined;
              table: string;
            }[] = [];
            const ourTeams = new Set<string>();
            // Our counts by the table they were compared in (T-2041).
            const ourPlayed = new Map<string, ReadonlyMap<string, number>>();
            for (const [tableIndex, table] of resolved.entries()) {
              // The sum of the season's group stages, matching ours team by
              // team, has nothing to be compared with (T-1822, D-416).
              if (
                table.group === null &&
                table.conference === null &&
                isGroupStagesAggregate(table.rows, mine, ourGroups)
              ) {
                continue;
              }
              // A team's row in our table of the same group: a team in no
              // group of ours (its matches carry none yet) has no row.
              const held =
                table.group !== null
                  ? groupPlayed(ourGroups, table)
                  : table.conference === null && sums !== null
                    ? sums
                    : mine;
              for (const team of held.keys()) ourTeams.add(team);
              ourPlayed.set(String(tableIndex), held);
              for (const row of table.rows) {
                rows.push({
                  name: row.name,
                  teamId: row.teamId,
                  providerPlayed: row.played,
                  ourPlayed: held.get(row.teamId),
                  table: String(tableIndex),
                });
              }
            }
            // Read over the whole season (T-2030); a table with an unmapped
            // row has a team the reading cannot see, so no row is set apart.
            const verdict =
              unmappedHere === 0
                ? providerOnlyVerdict(rows, ourTeams, ourPlayed)
                : { reason: `${unmappedHere} unmapped rows` };
            const providerOnly = 'teamId' in verdict ? verdict.teamId : null;
            const pairedWith = 'teamId' in verdict ? (verdict.pairedWith ?? null) : null;
            if (
              'reason' in verdict &&
              rows.some((r) => r.ourPlayed === undefined && r.providerPlayed > 0)
            ) {
              // Why a row absent from our tables still makes the run partial (T-2036).
              this.log.log(`standings: no provider-only row, ${verdict.reason}`, {
                event: 'ingest.standings_provider_only_refused',
                season: seasonId,
                reason: verdict.reason,
              });
            }
            for (const row of rows) {
              compared.push({
                teamId: row.teamId,
                providerPlayed: row.providerPlayed,
                ourPlayed: row.ourPlayed,
              });
              const gap = tableGap(row.name, row.providerPlayed, row.ourPlayed);
              if (gap === null) continue;
              if (row.teamId === providerOnly && row.ourPlayed === undefined) {
                // Recorded as a finding below; not a match we lack (T-2030).
                this.log.log(`standings: a provider-only row, ${gap}`, {
                  event: 'ingest.standings_provider_only_row',
                  season: seasonId,
                  team: row.teamId,
                  ...(pairedWith === null ? {} : { pairedWith }),
                });
                continue;
              }
              behind.push(gap);
            }
            // The same comparison, kept as findings (T-820): a gap stays visible
            // on the data-quality page until a later comparison no longer sees it.
            await this.recordTable(seasonId, compared, unmappedHere, now);
          }
          if (unmapped > 0) {
            behind.push(`${unmapped} teams in the provider's table have no mapping`);
          }
        }
        const partial = [...refused, ...behind].join('; ');
        return {
          job: 'standings' as const,
          provider: source.provider,
          itemsSeen: seen,
          itemsWritten: written,
          ...(partial === '' ? {} : { partial }),
        };
      },
      scope,
      seasonLabel,
    );
  }

  /**
   * The standings job once for a past season (T-1677), from the operator's
   * `backfill.js --standings`: the scheduled run reads current seasons only,
   * so a past season's conferences (D-319) and group tables are written only
   * when asked. With a competition, only its season is asked: one request.
   */
  standingsFor(
    seasonLabel: string,
    competitionId: string | null,
    now: Date = new Date(),
  ): Promise<JobReport> {
    return this.standingsCheck(now, seasonLabel, competitionId);
  }

  /**
   * T-2012 (D-482): after a scheduled standings run, one past season whose
   * open table findings no comparison has seen for a day is compared again
   * through `standingsFor` (one request, the operator's own path), so a gap
   * fixed since is resolved by the same `recordTable` write as a current
   * season's and one that still holds is seen again; the path also rewrites
   * that season's groups and conferences, as the operator's command does.
   * The ask is recorded first (`claimPastTableSeason`), so a refused one is not
   * repeated within the day and the seasons take turns. Null when none is due.
   * The scheduler calls it after the run has closed: a standings run is one
   * open run per provider, and this is a second.
   */
  async recheckPastTable(now: Date = new Date()): Promise<JobReport | null> {
    const season = await this.dataQuality.claimPastTableSeason(now);
    if (season === null) return null;
    this.log.log('past season table compared again', {
      event: 'data_quality.past_table_recheck',
      season: season.seasonId,
      label: season.seasonLabel,
      competition: season.competitionId,
    });
    return this.standingsFor(season.seasonLabel, season.competitionId, now);
  }

  /**
   * Hands one season's table comparison to the data-quality checks. A failure
   * there is logged and does not fail the standings run: the comparison is
   * still in the run's `partial` text.
   */
  private async recordTable(
    seasonId: string,
    compared: TableComparison[],
    unmapped: number,
    now: Date,
  ): Promise<void> {
    try {
      await this.dataQuality.recordTable(seasonId, compared, unmapped, now);
    } catch (error: unknown) {
      this.log.warn('the table comparison could not be recorded as findings', {
        event: 'data_quality.table_write_failed',
        season: seasonId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * The fixtures the post-match run spends its recent asks on
   * (`recentDetailCandidates`, T-1782; `INGESTION_DETAIL_BATCH`, T-1823): while
   * the live job asks the matches in play, finished ones only, the never-asked
   * first, oldest kick-off first, then the longest-unasked, fair across the
   * competitions; with it off, live and finished in the competitions' order,
   * as before.
   */
  private async detailCandidates(
    provider: Provider,
    targets: PollTarget[],
    now: Date,
  ): Promise<{
    recent: { externalId: string; fixtureId: string; target: PollTarget }[];
    /** Whether a covered match is in play or about to be (T-2018). */
    on: boolean;
  }> {
    const from = new Date(now.getTime() - LIVE_WINDOW_AFTER_MINUTES * 60 * 1000).toISOString();
    const to = new Date(now.getTime() + LIVE_WINDOW_BEFORE_MINUTES * 60 * 1000).toISOString();
    const known: {
      externalId: string;
      fixtureId: string;
      status: string;
      kickoffAt: string;
      competitionId: string;
      detailFetchedAt: string | null;
      target: PollTarget;
    }[] = [];
    for (const target of targets) {
      for (const fixture of await this.store.fixtureExternalIds(
        provider,
        target.competitionId,
        from,
        to,
      )) {
        known.push({ ...fixture, competitionId: target.competitionId, target });
      }
    }
    const recent = recentDetailCandidates(known, this.liveDetailMinutes > 0, this.recentBatch).map(
      ({ externalId, fixtureId, target }) => ({ externalId, fixtureId, target }),
    );
    // A match back in play past the window holds the cap as one in it does (T-2022).
    const back =
      !matchOn(known, now) &&
      (
        await this.store.inPlayBeyondWindow(
          provider,
          [...new Set(targets.map((t) => t.competitionId))],
          from,
          FOLLOW_ROWS,
          restartUntil(now),
          now.toISOString(),
        )
      ).some((row) => resumed(row, now));
    return { recent, on: matchOn(known, now) || back };
  }

  /**
   * The finished matches this run asks again because a side's line-up is
   * still missing (T-1823, D-417): kicked off in the last `LINEUP_REASK_DAYS`
   * and before the recent window, last asked `LINEUP_REASK_HOURS` ago or more,
   * at most `LINEUP_REASK_BATCH`, the longest-unasked first, fair across the
   * competitions. A match this run already asks for another reason is left
   * for the next. Standard tier: once its share of the day is spent nothing
   * is chosen, quietly, as D-382's live statistics do -- a decision, not a
   * failure, so the run is neither partial nor paced for asks never sent.
   */
  private async lineupReasksDue(
    source: JobSource,
    targets: PollTarget[],
    now: Date,
    taken: { fixtureId: string }[],
  ): Promise<{ externalId: string; fixtureId: string; target: PollTarget }[]> {
    const provider = source.provider;
    let left = LINEUP_REASK_BATCH;
    const budget = this.sources.dailyBudget;
    if (budget !== undefined) {
      const shares = parseTierShares(process.env);
      const ceiling = tierCeiling(
        budget,
        'standard',
        'error' in shares ? DEFAULT_TIER_SHARES : shares,
      );
      left = Math.min(
        left,
        liveDetailBudgetLeft(ceiling, await this.runs.requestsToday(provider, now)),
      );
      if (left === 0) {
        const day = now.toISOString().slice(0, 10);
        if (this.lineupReaskBudgetDay !== day) {
          this.lineupReaskBudgetDay = day;
          this.log.log('line-up re-asks paused: the standard share of the budget is spent', {
            event: 'ingest.lineup_reask_budget',
            ceiling,
            budget,
          });
        }
        return [];
      }
    }
    const targetOf = new Map<string, PollTarget>();
    for (const target of targets) {
      if (!targetOf.has(target.competitionId)) targetOf.set(target.competitionId, target);
    }
    const hour = 60 * 60 * 1000;
    const skip = new Set(taken.map((c) => c.fixtureId));
    const rows = await this.store.lineupsOwed(
      provider,
      [...targetOf.keys()],
      new Date(now.getTime() - LINEUP_REASK_DAYS * 24 * hour).toISOString(),
      new Date(now.getTime() - LIVE_WINDOW_AFTER_MINUTES * 60 * 1000).toISOString(),
      new Date(now.getTime() - LINEUP_REASK_HOURS * hour).toISOString(),
      // Enough rows for every competition to have its turn.
      LINEUP_REASK_BATCH * 10,
    );
    return lineupReasks(
      rows.filter((r) => !skip.has(r.fixtureId)),
      left,
    ).flatMap((r) => {
      const target = targetOf.get(r.competitionId);
      return target === undefined
        ? []
        : [{ externalId: r.externalId, fixtureId: r.fixtureId, target }];
    });
  }

  /**
   * Finished fixtures of the polled competitions whose detail was never asked
   * for, newest first, older than the window the recent sweep covers. Every
   * season of the competition, not only the polled one: a past season loaded
   * for the model (T-512) is a fixture list with nothing after the whistle,
   * and its line-ups are what the line-up term trains on (T-534, T-536). The
   * current season comes first because it is the newest. On the replay source
   * the span is the recordings', as for a backfill.
   */
  private async detailBacklog(
    source: JobSource,
    targets: PollTarget[],
    now: Date,
    recent: { fixtureId: string }[],
    limit: number = this.backlogBatch,
  ): Promise<{ externalId: string; fixtureId: string; target: PollTarget }[]> {
    if (limit <= 0) return [];
    const replay = this.sources.kind === 'replay';
    const before = new Date(now.getTime() - LIVE_WINDOW_AFTER_MINUTES * 60 * 1000).toISOString();
    const taken = new Set(recent.map((c) => c.fixtureId));
    const found: {
      externalId: string;
      fixtureId: string;
      kickoffAt: string;
      target: PollTarget;
    }[] = [];
    for (const target of targets) {
      const rows = await this.store.detailBacklog(
        source.provider,
        target.competitionId,
        replay ? REPLAY_QUERY.from : null,
        before,
        limit,
      );
      for (const row of rows) {
        if (!taken.has(row.fixtureId)) found.push({ ...row, target });
      }
    }
    return found
      .sort((a, b) => b.kickoffAt.localeCompare(a.kickoffAt))
      .slice(0, limit)
      .map(({ externalId, fixtureId, target }) => ({ externalId, fixtureId, target }));
  }

  /**
   * The queued re-asks this run may carry (T-913, D-110): within the share of
   * the day's budget, oldest request first, for fixtures of the polled
   * competitions (any season) this provider has an id for. A fixture this run
   * already asks about for another reason waits for the next run, so it is
   * never asked twice in one run. The day is the provider's (UTC), not the
   * run's `now`.
   */
  private async refetchesDue(
    source: JobSource,
    targets: PollTarget[],
    taken: { fixtureId: string }[],
  ): Promise<{ externalId: string; fixtureId: string; target: PollTarget; requestId: string }[]> {
    const clock = new Date();
    const allowance = refetchAllowance({
      budget: this.sources.dailyBudget ?? null,
      sharePercent: this.refetchShare,
      requestsToday: await this.runs.requestsToday(source.provider, clock),
      refetchedToday: await this.dataQuality.refetchedSince(clock),
    });
    if (allowance === 0 || targets.length === 0) return [];
    const byCompetition = new Map(targets.map((t) => [t.competitionId, t]));
    const busy = new Set(taken.map((c) => c.fixtureId));
    const due = await this.dataQuality.refetchesDue(
      source.provider,
      [...byCompetition.keys()],
      allowance + busy.size,
    );
    const out: { externalId: string; fixtureId: string; target: PollTarget; requestId: string }[] =
      [];
    for (const row of due) {
      const target = byCompetition.get(row.competitionId);
      if (target === undefined || busy.has(row.fixtureId)) continue;
      out.push({
        externalId: row.externalId,
        fixtureId: row.fixtureId,
        target,
        requestId: row.id,
      });
      if (out.length === allowance) break;
    }
    return out;
  }

  /** The polled competitions' matches that are owed a fresh availability answer. */
  private async availabilityDue(
    source: JobSource,
    targets: PollTarget[],
    now: Date,
  ): Promise<{ externalId: string; fixtureId: string }[]> {
    const hours = (n: number) => new Date(now.getTime() + n * 60 * 60 * 1000).toISOString();
    const out: { externalId: string; fixtureId: string }[] = [];
    for (const target of targets) {
      if (out.length >= AVAILABILITY_BATCH) break;
      const due = await this.store.availabilityDue(
        source.provider,
        target.competitionId,
        now.toISOString(),
        hours(AVAILABILITY_WINDOW_HOURS),
        hours(-AVAILABILITY_STALE_HOURS),
        AVAILABILITY_BATCH - out.length,
      );
      // A season the provider says it has no absences for is not asked: its
      // empty answer would read as "nobody is missing" (T-1364). By the
      // match's own season, which a window near an edition's edge can differ in.
      const reports = new Map<string, boolean>();
      for (const fixture of due) {
        let yes = reports.get(fixture.seasonId);
        if (yes === undefined) {
          yes = await this.reportsAbsences(source, target.competitionExternalId, fixture, now);
          reports.set(fixture.seasonId, yes);
        }
        if (yes) out.push({ externalId: fixture.externalId, fixtureId: fixture.fixtureId });
      }
    }
    return out;
  }

  /**
   * Whether the provider reports absences for a season (T-1364), from its
   * last answer, asking again when that is due. Only an explicit no stops the
   * absence asks: a provider that cannot say, an ask that failed, or no
   * answer yet leaves them as they were.
   */
  private async reportsAbsences(
    source: JobSource,
    competitionExternalId: string,
    season: { seasonId: string; seasonLabel: string },
    now: Date,
  ): Promise<boolean> {
    let known = await this.store.seasonFeedCoverage(source.provider, season.seasonId);
    if (source.adapter.getSeasonCoverage !== undefined && seasonCoverageDue(known, now)) {
      const result = await source.adapter.getSeasonCoverage({
        competitionExternalId,
        seasonLabel: season.seasonLabel,
      });
      if (!result.ok) {
        this.log.warn(
          `season coverage for ${competitionExternalId} ${season.seasonLabel}: ${describe(result.error)}`,
        );
      }
      await this.store.saveSeasonFeedCoverage(
        source.provider,
        season.seasonId,
        result.ok ? result.data.absences : null,
        now.toISOString(),
      );
      known = await this.store.seasonFeedCoverage(source.provider, season.seasonId);
    }
    return known?.absences !== false;
  }

  private report(
    job: IngestJob,
    provider: Provider,
    seen: number,
    written: number,
    refused: string[],
    unresolved: Set<string>,
  ): JobReport {
    const notes = [...refused];
    if (unresolved.size > 0) {
      notes.push(`${unresolved.size} provider ids have no mapping and are queued for review`);
    }
    const partial = notes.join('; ');
    return {
      job,
      provider,
      itemsSeen: seen,
      itemsWritten: written,
      ...(partial === '' ? {} : { partial }),
    };
  }

  /**
   * Opens the run record, finds what this provider can be polled for, and hands
   * both to the job body. A job with no configured source, or with nothing
   * mapped to poll, still records a run: "it did not run" is information.
   */
  private async track(
    job: IngestJob,
    work: (
      source: { provider: Provider; adapter: ProviderAdapter },
      targets: PollTarget[],
    ) => Promise<JobReport>,
    scope: string | null = null,
    seasonLabel: string | null = null,
  ): Promise<JobReport> {
    const source = this.sources.forJob(job);
    if (source === null) {
      // No run row: `ingest_run.provider` is one of the three real providers,
      // and a run that never happened must not be recorded. The log is where a
      // skipped job is visible.
      const reason = this.sources.reason ?? `no source serves ${job}`;
      this.log.warn(`ingestion job skipped: ${job}`, { event: 'ingest.no_source', job, reason });
      return { job, provider: null, itemsSeen: 0, itemsWritten: 0, partial: reason };
    }

    try {
      return await this.runOne(job, source, work, scope, seasonLabel);
    } catch (error: unknown) {
      // `ingest_run` has a partial unique index on (provider, job) while a run
      // is open, so a second tick of the same job cannot start. That is the
      // lock working; the tick is skipped, not failed.
      if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
        this.log.warn(`ingestion tick skipped, already running: ${job}`, {
          event: 'ingest.already_running',
          job,
          provider: source.provider,
        });
        return {
          job,
          provider: source.provider,
          itemsSeen: 0,
          itemsWritten: 0,
          partial: 'a run of this job was already open',
        };
      }
      throw error;
    }
  }

  private runOne(
    job: IngestJob,
    source: { provider: Provider; adapter: ProviderAdapter },
    work: (
      source: { provider: Provider; adapter: ProviderAdapter },
      targets: PollTarget[],
    ) => Promise<JobReport>,
    scope: string | null,
    seasonLabel: string | null = null,
  ): Promise<JobReport> {
    return this.runs.track(source.provider, job, scope, async () => {
      const targets = await this.store.pollTargets(source.provider, seasonLabel);
      if (targets.length === 0) {
        const reason =
          seasonLabel === null
            ? `no competition is mapped to ${source.provider} with a current season`
            : `no competition mapped to ${source.provider} has a season labelled ${seasonLabel}`;
        const report: JobReport = {
          job,
          provider: source.provider,
          itemsSeen: 0,
          itemsWritten: 0,
          partial: reason,
        };
        return { result: report, itemsSeen: 0, itemsWritten: 0, partial: reason };
      }
      const report = await work(source, targets);
      return {
        result: report,
        itemsSeen: report.itemsSeen,
        itemsWritten: report.itemsWritten,
        ...(report.partial === undefined ? {} : { partial: report.partial }),
      };
    });
  }
}

/**
 * Whether the stored clock of a match the live list answered about stands
 * still (T-1394, D-209): suspended, or live at a minute the feed holds while
 * it counts added time apart -- half-time and the other breaks among them.
 */
export function clockStopped(fixture: Pick<NormalisedFixture, 'status' | 'minute'>): boolean {
  if (fixture.status === 'suspended') return true;
  return (
    fixture.status === 'live' &&
    fixture.minute !== null &&
    STOPPED_CLOCK_MINUTES.includes(fixture.minute)
  );
}
