import { Injectable, Logger } from '@nestjs/common';
import {
  DATA_QUALITY_CHECKS,
  type DataQualityCheck,
  type DataQualityFinding,
  type DataQualityFixtureRef,
  type DataQualityReport,
} from '@fmip/contracts';
import {
  type Finding,
  LIVE_HORIZON_MINUTES,
  LIVE_MIN_AGE_MINUTES,
  PAST_TABLE_CANDIDATES,
  PAST_TABLE_RECHECK_HOURS,
  type PastTableSeason,
  type SweepScope,
  checkFreshness,
  checksToSweep,
  type TableComparison,
  duplicateFixture,
  finishedWithoutScore,
  fixtureMappedTwice,
  goalsDisagree,
  lineupNotEleven,
  liveOverrun,
  pastTableSeasonDue,
  personDuplicateCandidate,
  sweptAtOf,
  tableDisagreements,
} from './internal/checks';
import {
  type CheckRows,
  DataQualityStore,
  type EndedClassRow,
  type FindingRow,
  type ReviewOutcome,
  type WriteOutcome,
} from './internal/data-quality-store';
import { coverageProposal } from './internal/coverage-proposals';

export type { EndedClassRow } from './internal/data-quality-store';

export type { PastTableSeason, TableComparison } from './internal/checks';

/** Rows to findings for every swept check. Pure; exported for the unit tests. */
export function findingsOf(rows: CheckRows, now: Date): Finding[] {
  const out: (Finding | null)[] = [
    ...rows.scores.map(finishedWithoutScore),
    ...rows.goals.map(goalsDisagree),
    ...rows.live.map((row) => liveOverrun(row, now)),
    ...rows.lineups.map(lineupNotEleven),
    ...rows.mappings.map(fixtureMappedTwice),
    ...rows.pairs.map(duplicateFixture),
    ...rows.people.map(personDuplicateCandidate),
  ];
  // One subject per check: a pair read twice, or a line-up read per row, is one finding.
  const unique = new Map<string, Finding>();
  for (const finding of out) {
    if (finding !== null) unique.set(`${finding.check}|${finding.subjectKey}`, finding);
  }
  return [...unique.values()];
}

/**
 * Data-quality checks over the stored feed (T-820, D-097). Public surface:
 *
 * - `sweep()`: every check over every stored fixture, the hourly full sweep
 *   on the `data-quality` schedule, or over one season's for a test; and
 *   `sweepRecent()`, the five-minute sweep over the recent window (T-2025,
 *   D-492). Each reads first, outside a transaction; then records the
 *   findings and resolves the ones no longer found inside the scope it read,
 *   under one lock.
 * - `recordTable()`: the standings job's comparison of the provider's table
 *   with ours, which is the one check that needs the provider's answer -- so
 *   it rides on the request that job already makes, never a new one.
 * - `claimPastTableSeason()`: the one past season whose table findings no
 *   comparison has seen for a day, for the standings job to compare again
 *   (T-2012); the job's answer goes through `recordTable()` as any other.
 * - `report()` and `review()`: the admin page (T-821); `reviewBatch()`
 *   (T-912), and `endedSeasonClasses()` for the command that reviews ended
 *   seasons' findings in batches (T-1662). The report proposes past seasons' `lineups` / `incidents`
 *   coverage as `limited` where D-109's conditions hold (T-914); an
 *   administrator applies a proposal through the audited coverage write.
 * - `requestRefetch()`: an administrator asks the feed again (T-913, D-110);
 *   `refetchesDue()`, `recordRefetch()` and `refetchedSince()` are how the
 *   post-match job carries that queue within its share of the budget.
 * - `liveContradictions()`: what the watchdog's `data_quality` condition reads.
 *
 * Nothing here corrects data. A finding names the fixture and the check.
 */
@Injectable()
export class DataQualityService {
  private readonly log = new Logger('DataQuality');

  constructor(private readonly store: DataQualityStore) {}

  /**
   * The full sweep (T-2025, D-492: hourly). `seasonId` narrows it to one
   * season: it reads only that season's fixtures and resolves only that
   * season's findings. The schedule never passes one; a test does, so it
   * judges its own fixtures and not the rows suites running beside it are
   * writing and deleting. Either stamps `checked_at`.
   *
   * T-1864: `person_duplicate_candidate` runs only in the unscoped sweep; in
   * the others it is neither read nor passed to `record`, so its open
   * findings are not resolved and its run not stamped.
   */
  sweep(
    now: Date = new Date(),
    seasonId: string | null = null,
  ): Promise<WriteOutcome & { findings: number }> {
    return this.sweepOver(seasonId === null ? { kind: 'all' } : { kind: 'season', seasonId }, now);
  }

  /**
   * The recent sweep (T-2025, D-492: every five minutes): the fixtures live
   * or suspended, kicking off from `RECENT_WINDOW_PAST_HOURS` ago to
   * `RECENT_WINDOW_AHEAD_HOURS` ahead, or re-asked in the last
   * `RECENT_REFETCH_HOURS`. The ids are read once, here, and are the scope of
   * both the reads and the resolving; it stamps only `recent_checked_at`.
   * `seasonId` narrows the window to one season, for a test.
   */
  async sweepRecent(
    now: Date = new Date(),
    seasonId: string | null = null,
  ): Promise<WriteOutcome & { findings: number; fixtures: number }> {
    const fixtureIds = await this.store.recentScope(now, seasonId);
    const outcome = await this.sweepOver({ kind: 'recent', fixtureIds }, now);
    return { ...outcome, fixtures: fixtureIds.length };
  }

  private async sweepOver(
    scope: SweepScope,
    now: Date,
  ): Promise<WriteOutcome & { findings: number }> {
    const checks = checksToSweep(scope.kind);
    const rows = await this.store.read(now, scope, checks.includes('person_duplicate_candidate'));
    const findings = findingsOf(rows, now);
    const outcome = await this.store.locked((client) =>
      this.store.record(client, checks, scope, findings, now),
    );
    if (outcome.opened > 0 || outcome.resolved > 0) {
      this.log.log(
        `data quality (${scope.kind}): ${outcome.opened} opened, ${outcome.resolved} resolved, ${findings.length} open`,
        { event: 'data_quality.swept', scope: scope.kind, ...outcome, findings: findings.length },
      );
    }
    return { ...outcome, findings: findings.length };
  }

  /** One season's table comparison from the standings job (T-030) as findings. */
  async recordTable(
    seasonId: string,
    comparisons: readonly TableComparison[],
    unmapped: number,
    now: Date = new Date(),
  ): Promise<WriteOutcome | null> {
    const competitionId = await this.store.competitionOf(seasonId);
    if (competitionId === null) return null;
    const findings = tableDisagreements({ seasonId, competitionId }, comparisons, unmapped);
    return this.store.locked((client) =>
      this.store.record(client, ['table_disagrees'], { kind: 'season', seasonId }, findings, now),
    );
  }

  /**
   * The past season whose open table findings the standings job compares
   * again now (T-2012), recorded as asked so the next pick moves on; null when
   * none is due (`pastTableSeasonDue`).
   */
  async claimPastTableSeason(now: Date = new Date()): Promise<PastTableSeason | null> {
    const cutoff = new Date(now.getTime() - PAST_TABLE_RECHECK_HOURS * 3600 * 1000);
    const due = pastTableSeasonDue(
      await this.store.pastTableSeasons(cutoff, PAST_TABLE_CANDIDATES),
      now,
    );
    if (due !== null) await this.store.markPastTableAsked(due.seasonId, now);
    return due;
  }

  /** `GET /admin/data-quality` (T-821): each check's last run, counts, and the open findings. */
  async report(now: Date = new Date()): Promise<DataQualityReport> {
    const [runs, counts, findings, resolved, refetch, candidates] = await Promise.all([
      this.store.checkRuns(),
      this.store.counts(),
      this.store.openFindings(REPORT_FINDINGS),
      this.store.resolvedSince(new Date(now.getTime() - DAY_MS)),
      this.store.refetchCounts(utcDayStart(now)),
      this.store.coverageCandidates(),
    ]);
    const openByCheck = new Map<string, number>();
    for (const c of counts)
      openByCheck.set(c.check_kind, (openByCheck.get(c.check_kind) ?? 0) + c.open);
    return {
      generated_at: now.toISOString(),
      checks: DATA_QUALITY_CHECKS.map((check) => {
        // The full run only (T-2025, D-492): the recent sweep's stamp is not
        // a check of the whole history, so the page never reads it as one.
        const at = runs.get(check)?.checkedAt ?? null;
        return {
          check,
          checked_at: at === null ? null : at.toISOString(),
          freshness: checkFreshness(check, at, now),
          open: openByCheck.get(check) ?? 0,
        };
      }),
      counts: counts.map((c) => ({
        competition:
          c.competition_id === null
            ? null
            : { id: c.competition_id, name: c.competition_name ?? '' },
        season: c.season_id === null ? null : { id: c.season_id, label: c.season_label ?? '' },
        check: c.check_kind,
        open: c.open,
        reviewed: c.reviewed,
      })),
      findings: findings.map(findingOf),
      open_total: counts.reduce((sum, c) => sum + c.open, 0),
      resolved_last_day: resolved,
      refetch: { pending: refetch.pending, fetched_today: refetch.fetched },
      coverage_proposals: candidates
        .map(coverageProposal)
        .filter((p): p is NonNullable<typeof p> => p !== null),
    };
  }

  /** Marks an open finding reviewed with a reason; the audit row is written in the same transaction. */
  review(
    id: number,
    actorId: string,
    reason: string,
    now: Date = new Date(),
  ): Promise<ReviewOutcome> {
    return this.store.review(id, actorId, reason, now);
  }

  /**
   * Marks every open, unreviewed finding of one check in one season reviewed
   * with one reason, audited as one batch (T-912). Returns how many.
   */
  reviewBatch(
    check: DataQualityCheck,
    seasonId: string,
    actorId: string,
    reason: string,
    now: Date = new Date(),
  ): Promise<number> {
    return this.store.reviewBatch(check, seasonId, actorId, reason, now);
  }

  /**
   * Every check with open, unreviewed findings in a season that ended before
   * `now`'s UTC day, for the command that reviews them in batches (T-1662).
   */
  endedSeasonClasses(now: Date = new Date()): Promise<EndedClassRow[]> {
    return this.store.endedSeasonClasses(now.toISOString().slice(0, 10));
  }

  /**
   * Queues a re-ask of the feed for one fixture, or for every fixture behind
   * one check's open findings in one season, audited with the reason (T-913).
   * `null`: no such fixture, or nothing in that class the feed can be asked
   * about.
   */
  requestRefetch(
    target: { fixtureId: string } | { check: DataQualityCheck; seasonId: string },
    actorId: string,
    reason: string,
    now: Date = new Date(),
  ): Promise<{ queued: string[]; alreadyQueued: number } | null> {
    return this.store.requestRefetch(target, actorId, reason, now);
  }

  /** The post-match job's next re-asks: waiting, in these competitions, with this provider's id. */
  refetchesDue(
    provider: string,
    competitionIds: readonly string[],
    limit: number,
  ): Promise<{ id: string; fixtureId: string; externalId: string; competitionId: string }[]> {
    return this.store.refetchesDue(provider, competitionIds, limit);
  }

  /** The job asked the feed for a queued fixture; `changed` is whether the answer changed a stored row. */
  recordRefetch(id: string, changed: boolean): Promise<void> {
    return this.store.recordRefetch(id, changed);
  }

  /** Re-asks the job carried since 00:00 UTC of `now`'s day: the share already spent. */
  async refetchedSince(now: Date = new Date()): Promise<number> {
    return (await this.store.refetchCounts(utcDayStart(now))).fetched;
  }

  /**
   * What the watchdog's `data_quality` condition reads (T-821, D-097): open,
   * unreviewed findings about a match live or kicked off in the last six
   * hours, open for ten minutes or more; and the oldest of the swept checks'
   * newest runs, so a sweep that stopped reads as not known rather than fine.
   * A check's newest run is the later of its full and recent runs (T-2025,
   * D-492): the recent window covers this condition's six-hour horizon.
   * A short line-up on a live match or in a season whose line-ups are
   * declared limited or delayed is left to the page (T-1873, D-447).
   * `seasonId` narrows the count to one season, as `sweep` does, for a test.
   */
  async liveContradictions(
    now: Date = new Date(),
    seasonId: string | null = null,
  ): Promise<{ open: number; sweptAt: Date | null }> {
    const [runs, open] = await Promise.all([
      this.store.checkRuns(),
      this.store.liveContradictions(
        new Date(now.getTime() - LIVE_HORIZON_MINUTES * 60_000),
        new Date(now.getTime() - LIVE_MIN_AGE_MINUTES * 60_000),
        now,
        seasonId,
      ),
    ]);
    // The hourly person check (T-1864) is no match's, and not how fresh the sweep is.
    return { open, sweptAt: sweptAtOf(runs) };
  }
}

const REPORT_FINDINGS = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

function utcDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function iso(value: string | null): string | null {
  return value === null ? null : new Date(value).toISOString();
}

function fixtureOf(json: FindingRow['fixture']): DataQualityFixtureRef | null {
  if (json === null) return null;
  return { ...json, kickoff_at: new Date(json.kickoff_at).toISOString() };
}

function findingOf(row: FindingRow): DataQualityFinding {
  return {
    id: Number(row.id),
    check: row.check_kind,
    detail: row.detail,
    competition:
      row.competition_id === null
        ? null
        : { id: row.competition_id, name: row.competition_name ?? '' },
    season: row.season_id === null ? null : { id: row.season_id, label: row.season_label ?? '' },
    fixture: fixtureOf(row.fixture),
    related_fixture: fixtureOf(row.related_fixture),
    team: row.team_id === null ? null : { id: row.team_id, name: row.team_name ?? '' },
    first_seen_at: row.first_seen_at.toISOString(),
    last_seen_at: row.last_seen_at.toISOString(),
    reviewed:
      row.reviewed_at === null
        ? null
        : {
            at: row.reviewed_at.toISOString(),
            by: row.reviewed_by,
            reason: row.review_reason ?? '',
          },
    asked_again:
      row.asked_again === null
        ? null
        : {
            requested_at: iso(row.asked_again.requested_at) ?? '',
            fetched_at: iso(row.asked_again.fetched_at),
            changed: row.asked_again.changed,
          },
  };
}
