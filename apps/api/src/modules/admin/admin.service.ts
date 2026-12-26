import { Injectable } from '@nestjs/common';
import type {
  AdminOverview,
  AdminUser,
  AuditRecord,
  CoverageState,
  RatingConfig,
} from '@fmip/contracts';
import { IdentityService, type MemberTold } from '../identity/identity.service';
import { IngestRunsService } from '../ingestion/ingestion.service';
import {
  RatingThresholdsService,
  type RatingThresholds,
} from '../rating-thresholds/rating-thresholds.service';
import {
  LEADERBOARD_RULES_V1,
  POINTS_RULES_V1,
  RATING_FORMULA,
  eligibilityRulesUnder,
  formulaUnder,
} from '../reputation/reputation.service';
import type { PoolClient } from 'pg';
import {
  type AuditEntry,
  PostgresAdminStore,
  type StatusOutcome,
  changeUserStatus,
  recordAudit,
} from './internal/admin-store';

export const USER_SEARCH_LIMIT = 20;
export const AUDIT_LIMIT = 50;

/** A change of status, and whether the member was told of it (T-2287). */
export type ToldStatusOutcome =
  | Exclude<StatusOutcome, { kind: 'changed' }>
  | (Extract<StatusOutcome, { kind: 'changed' }> & { told: MemberTold });

/**
 * The administration area (blueprint 16, T-070, D-046): reads across the
 * platform for an operator, and the two high-impact writes Phase 1 has —
 * an account's status and a season's declared coverage — each in one
 * transaction with its audit record (rule 10). The rating configuration is
 * shown by version and value; changing it is a versioned code change
 * (D-035, D-036), which is what keeps every stored rating explainable.
 */
@Injectable()
export class AdminService {
  constructor(
    private readonly store: PostgresAdminStore,
    private readonly ingestRuns: IngestRunsService,
    private readonly thresholds: RatingThresholdsService,
    private readonly identity: IdentityService,
  ) {}

  async overview(): Promise<AdminOverview> {
    const [coverage, freshness, ingestion, thresholds] = await Promise.all([
      this.store.coverage(),
      this.store.freshness(),
      this.ingestRuns.ingestionHealth(new Date()),
      this.thresholds.inForce(),
    ]);
    return {
      checked_at: new Date().toISOString(),
      coverage,
      freshness,
      ingestion,
      rating: ratingConfig(thresholds),
    };
  }

  searchUsers(query: string): Promise<AdminUser[]> {
    return this.store.searchUsers(query, USER_SEARCH_LIMIT);
  }

  /**
   * Suspends or reopens an account, then tells its member by e-mail with the
   * reason (T-2287, D-574). The message goes once the change has committed;
   * `told` says whether it left.
   */
  async setUserStatus(
    actorId: string,
    userId: string,
    status: 'active' | 'suspended',
    reason: string,
  ): Promise<ToldStatusOutcome> {
    const outcome = await this.store.setUserStatus(userId, status, { actorId, reason });
    if (outcome.kind !== 'changed') return outcome;
    return { ...outcome, told: await this.identity.tellStatusChanged(userId, status, reason) };
  }

  /**
   * The same change inside the caller's transaction (T-2289), for the agents
   * console, whose own audit row commits with it. The member is not told here:
   * the caller does that once it has committed (`IdentityService.tellStatusChanged`).
   */
  setUserStatusWithin(
    client: PoolClient,
    actorId: string,
    userId: string,
    status: 'active' | 'suspended',
    reason: string,
  ): Promise<StatusOutcome> {
    return changeUserStatus(client, userId, status, { actorId, reason });
  }

  /** One audit row for an administrator's action another module performs, in its transaction (T-2289). */
  recordWithin(client: PoolClient, entry: AuditEntry): Promise<string> {
    return recordAudit(client, entry);
  }

  setCoverage(
    actorId: string,
    seasonId: string,
    module: string,
    next: { state: CoverageState; provider: string | null; note: string | null },
    reason: string,
  ): Promise<{ auditId: string } | null> {
    return this.store.setCoverage(seasonId, module, next, { actorId, reason });
  }

  /** Newest first; with `memberId`, only the rows whose target is that account (T-1164). */
  audit(limit = AUDIT_LIMIT, memberId: string | null = null): Promise<AuditRecord[]> {
    return this.store.audit(limit, memberId);
  }
}

/** The rule objects in force, as the admin page shows them, under the threshold version in force. */
export function ratingConfig(thresholds: RatingThresholds): RatingConfig {
  return {
    formula: { ...formulaUnder(RATING_FORMULA, thresholds) },
    points: { ...POINTS_RULES_V1 },
    eligibility: { ...eligibilityRulesUnder(thresholds) },
    leaderboard: { ...LEADERBOARD_RULES_V1 },
    thresholds: {
      version: thresholds.version,
      provisional_below: thresholds.provisionalBelow,
      established_at: thresholds.establishedAt,
      contributor_min_rating: thresholds.contributorMinRating,
      contributor_min_settled: thresholds.contributorMinSettled,
      conduct_window_days: thresholds.conductWindowDays,
      flag_period_days: thresholds.flagPeriodDays,
    },
  };
}
