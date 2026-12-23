/**
 * Which provider answers which ingestion job (T-026, D-049).
 *
 * Pure configuration: it reads the environment and hands back one adapter per
 * job, or says why there is none. No Nest, no database, no network at
 * construction time, so the rules below are tested without any of them.
 *
 * Until a paid plan exists (T-025 is deferred, D-033) the live profile is two
 * free providers split by module, never blended: football-data.org has the
 * breadth (all five target leagues plus the Champions League, current season,
 * 10 requests a minute, no daily cap) and no lineups or incidents at all;
 * Highlightly has the depth (lineups, incidents, a live clock) inside a hard
 * 100 requests a day. What neither reaches is `not_supplied`, which is T-027's
 * job to record.
 *
 * A paid plan ends that split (T-028). `INGESTION_SOURCE=api_football` puts
 * one provider behind all five jobs: the bake-off's most complete source (90%
 * of fixture fields, 99% of line-up fields, 95% of detail, and a live clock),
 * whose only real limitation was a free tier that cannot see the current
 * season. It is written before the purchase so that the purchase is one line
 * in `.env` rather than a code change; nothing selects it until someone does.
 */

import {
  REPLAY_QUERY,
  TimedTransport,
  apiFootballQuotaSignal,
  createApiFootballAdapter,
  createFootballDataOrgAdapter,
  createHighlightlyAdapter,
  createReplayAdapter,
  replayAvailable,
  type Provider,
  type ProviderAdapter,
  type Transport,
  type TransportInit,
  type TransportResponse,
} from '@fmip/ingestion';
import {
  NO_RESERVE,
  currentBudgetTier,
  isSmallAllowance,
  parseTierShares,
  tierCeiling,
  type TierShares,
} from './budget-tier';
import { ProviderQuotaTransport, type ProviderQuotaReading } from './provider-quota';
import { CountingTransport, noteBudgetRefusal } from './request-meter';

/** Re-exported so the jobs ask the replay source for exactly what was recorded. */
export { REPLAY_QUERY };

/** The injection token for the resolved sources. Provided by `IngestionModule`. */
export const INGESTION_SOURCES = Symbol('INGESTION_SOURCES');

/**
 * The five scheduled jobs (T-026), the monthly squads sweep for player photos
 * (T-1324), the full names of people stored under a short one (T-1398), and
 * the shirts of past matches for the club colour (T-1417), and players'
 * season totals and careers as the provider counts them (T-1431), teams'
 * season statistics (T-1437), each team's coaches and their careers
 * (T-1439), and the transfers of clubs and players (T-1440).
 */
export const INGEST_JOBS = [
  'fixtures',
  'live',
  'lineups',
  'standings',
  'post_match',
  'squads',
  'people_names',
  'kit_colours',
  'player_seasons',
  'team_seasons',
  'coaches',
  'transfers',
] as const;
export type IngestJob = (typeof INGEST_JOBS)[number];

export type SourceKind = 'replay' | 'live' | 'api_football' | 'off';

export interface JobSource {
  provider: Provider;
  adapter: ProviderAdapter;
}

export interface IngestionSources {
  kind: SourceKind;
  /** Why nothing is configured, for the run record and the health view. */
  reason: string | null;
  /** The adapter for a job, or `null` when no configured provider serves it. */
  forJob(job: IngestJob): JobSource | null;
  /**
   * The daily ceiling this deployment holds the fixtures job's provider to
   * (`API_FOOTBALL_DAILY_BUDGET`), or absent for none of its own (T-501).
   */
  dailyBudget?: number;
  /**
   * Tells the budget what this provider's runs already recorded today
   * (`ingest_run.requests`), so a restart does not hand the day back (T-1365).
   * Absent when no budget of our own is held.
   */
  seedBudget?: (spentToday: number) => void;
  /**
   * What the paid provider's own answers said about its day (T-1997): since
   * when it has refused, and the allowance it reports. Present only for the
   * `api_football` profile.
   */
  providerQuota?: () => ProviderQuotaReading;
}

/** The provider whose recordings the replay profile uses: the only rich set. */
export const REPLAY_PROVIDER: Provider = 'api_football';

export interface SourceEnv {
  INGESTION_SOURCE?: string;
  FOOTBALL_DATA_ORG_KEY?: string;
  HIGHLIGHTLY_KEY?: string;
  HIGHLIGHTLY_DAILY_BUDGET?: string;
  API_FOOTBALL_KEY?: string;
  /**
   * The plan's daily ceiling, when you want it enforced here rather than
   * discovered at the provider. Absent means no ceiling of our own, so the
   * plan's own limit is the only one. A value that is not a positive whole
   * number refuses the profile rather than guessing at a number.
   */
  API_FOOTBALL_DAILY_BUDGET?: string;
  /** The percent of that ceiling bulk work may reach: 70 unless set (T-1365, D-183). */
  API_FOOTBALL_BUDGET_BULK_PERCENT?: string;
  /** The percent the fixture list and standings may reach: 90 unless set. */
  API_FOOTBALL_BUDGET_STANDARD_PERCENT?: string;
}

/**
 * The `live` profile's default Highlightly ceiling (T-1432). The plan is Pro,
 * 7,500 a day; the highlights feed and the box scores hold up to 5,000 of it
 * (`HIGHLIGHTS_DAILY_BUDGET`), so the jobs' share leaves a margin under the
 * plan when both run on one key.
 */
export const HIGHLIGHTLY_DEFAULT_BUDGET = 2000;

/**
 * A transport that refuses once a day's requests are spent.
 *
 * Over budget it answers 429 rather than throwing, so the adapter reports a
 * `quota` error the way it would for a real refusal and the job records a
 * partial run naming the budget — the ceiling is enforced in code, not in
 * hope (D-049). The day is UTC, which is when every free plan resets.
 *
 * With tier shares (T-1365, D-183) a lower tier stops earlier: a `bulk`
 * request is refused once the day's count reaches its share of the ceiling,
 * a `standard` one at its own, and only a `critical` one may spend the rest.
 * The tier is the one the run sending the request set (`withBudgetTier`).
 *
 * While the provider reports a daily allowance under `SMALL_ALLOWANCE`
 * (T-2218, D-535) `bulk` requests are not sent at all: on 2026-12-23 the
 * backfills took part of a day of 100. The live job, `critical`, still
 * asks, so the first answer under a restored plan lifts it.
 */
export class BudgetedTransport implements Transport {
  private day: string;
  private spent = 0;

  constructor(
    private readonly inner: Transport,
    private readonly perDay: number,
    private readonly now: () => Date = () => new Date(),
    private readonly shares: TierShares = NO_RESERVE,
    /** The daily allowance the provider last reported; null when it has not. */
    private readonly allowance: () => number | null = () => null,
  ) {
    this.day = this.today();
  }

  /**
   * Today's requests already spent elsewhere -- by this process before a
   * restart, or by another one -- as recorded on `ingest_run`. Never lowers
   * the count.
   */
  seed(spentToday: number): void {
    this.roll();
    if (Number.isInteger(spentToday) && spentToday > this.spent) this.spent = spentToday;
  }

  /** Requests still available today. */
  get remaining(): number {
    this.roll();
    return Math.max(0, this.perDay - this.spent);
  }

  async request(url: string, init?: TransportInit): Promise<TransportResponse> {
    this.roll();
    const tier = currentBudgetTier();
    const reported = this.allowance();
    if (tier === 'bulk' && isSmallAllowance(reported)) {
      const message =
        `the provider's daily allowance is ${String(reported)} requests: bulk requests wait, ` +
        'what there is is kept for live scores and results';
      noteBudgetRefusal(message);
      return { status: 429, body: { message }, receivedAt: this.now().toISOString() };
    }
    const ceiling = tierCeiling(this.perDay, tier, this.shares);
    if (this.spent >= ceiling) {
      const message =
        ceiling >= this.perDay
          ? `daily request budget of ${this.perDay} spent`
          : `daily request budget: ${tier} requests stop at ${ceiling} of ${this.perDay} ` +
            `(${this.shares[tier as 'bulk' | 'standard']} %), the rest is kept for live scores and line-ups`;
      noteBudgetRefusal(message);
      return { status: 429, body: { message }, receivedAt: this.now().toISOString() };
    }
    this.spent += 1;
    return this.inner.request(url, init);
  }

  private today(): string {
    return this.now().toISOString().slice(0, 10);
  }

  private roll(): void {
    const today = this.today();
    if (today !== this.day) {
      this.day = today;
      this.spent = 0;
    }
  }
}

function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

function off(reason: string): IngestionSources {
  return { kind: 'off', reason, forJob: () => null };
}

/**
 * Builds the sources for this process. Called once at startup; the adapters it
 * returns are stateless apart from the Highlightly budget, which is why the
 * transport, not the adapter, is where the counter lives.
 */
export function resolveSources(
  env: SourceEnv,
  options: { recordingsRoot?: string; transport?: () => Transport } = {},
): IngestionSources {
  const requested = (env.INGESTION_SOURCE ?? 'replay').trim().toLowerCase();

  if (requested === 'off') return off('INGESTION_SOURCE=off');

  if (requested === 'replay') {
    if (!replayAvailable(REPLAY_PROVIDER, options.recordingsRoot)) {
      return off('INGESTION_SOURCE=replay, but no recordings are present in this build');
    }
    const source: JobSource = {
      provider: REPLAY_PROVIDER,
      adapter: createReplayAdapter(REPLAY_PROVIDER, options.recordingsRoot),
    };
    return { kind: 'replay', reason: null, forJob: () => source };
  }

  // Every request a real adapter sends is counted against the run it is sent
  // for (T-501); a budget, where there is one, wraps this, so a request it
  // refuses is never counted as sent.
  const inner = options.transport ?? ((): Transport => new TimedTransport());
  const make = (): Transport => new CountingTransport(inner());

  // One provider for every job: what a paid plan buys, and the thing the split
  // below exists only to work around (T-028).
  if (requested === 'api_football') {
    const apiKey = env.API_FOOTBALL_KEY;
    if (apiKey === undefined || apiKey === '') {
      return off('INGESTION_SOURCE=api_football, but API_FOOTBALL_KEY is not set');
    }
    const ceiling = (env.API_FOOTBALL_DAILY_BUDGET ?? '').trim();
    // Inside the budget, so only what reached the provider is read (T-1997).
    const quota = new ProviderQuotaTransport(make(), apiFootballQuotaSignal);
    let transport: Transport = quota;
    let perDay: number | undefined;
    let budget: BudgetedTransport | undefined;
    if (ceiling !== '') {
      perDay = Number(ceiling);
      if (!Number.isInteger(perDay) || perDay <= 0) {
        return off(`API_FOOTBALL_DAILY_BUDGET=${ceiling} is not a positive number of requests`);
      }
      const shares = parseTierShares(env);
      if ('error' in shares) return off(shares.error);
      budget = new BudgetedTransport(
        transport,
        perDay,
        undefined,
        shares,
        () => quota.reading().dailyLimit,
      );
      transport = budget;
    }
    const source: JobSource = {
      provider: 'api_football',
      adapter: createApiFootballAdapter(transport, { apiKey }),
    };
    return {
      kind: 'api_football',
      reason: null,
      forJob: () => source,
      providerQuota: () => quota.reading(),
      ...(perDay === undefined || budget === undefined
        ? {}
        : { dailyBudget: perDay, seedBudget: (spent: number) => budget.seed(spent) }),
    };
  }

  if (requested !== 'live') {
    return off(`INGESTION_SOURCE=${requested} is not one of replay, live, api_football, off`);
  }

  const spine: JobSource | null =
    env.FOOTBALL_DATA_ORG_KEY === undefined || env.FOOTBALL_DATA_ORG_KEY === ''
      ? null
      : {
          provider: 'football_data_org',
          adapter: createFootballDataOrgAdapter(make(), { apiKey: env.FOOTBALL_DATA_ORG_KEY }),
        };

  const detail: JobSource | null =
    env.HIGHLIGHTLY_KEY === undefined || env.HIGHLIGHTLY_KEY === ''
      ? null
      : {
          provider: 'highlightly',
          adapter: createHighlightlyAdapter(
            new BudgetedTransport(
              make(),
              positiveInt(env.HIGHLIGHTLY_DAILY_BUDGET, HIGHLIGHTLY_DEFAULT_BUDGET),
            ),
            { apiKey: env.HIGHLIGHTLY_KEY },
          ),
        };

  if (spine === null && detail === null) {
    return off(
      'INGESTION_SOURCE=live, but neither FOOTBALL_DATA_ORG_KEY nor HIGHLIGHTLY_KEY is set',
    );
  }

  return {
    kind: 'live',
    reason:
      spine === null
        ? 'no FOOTBALL_DATA_ORG_KEY: fixtures, live and standings have no source'
        : detail === null
          ? 'no HIGHLIGHTLY_KEY: lineups and incidents have no source'
          : null,
    forJob: (job) => (job === 'lineups' || job === 'post_match' ? detail : spine),
  };
}
