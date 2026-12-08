import { HttpException, Injectable } from '@nestjs/common';
import { type ApiError, type IncidentSwitchName, POSTING_PAUSED_MESSAGE } from '@fmip/contracts';
import { PostgresIncidentStore } from './internal/incident-store';

/**
 * How long a process trusts what it last read of the switches. A switch
 * flipped by the CLI or the console reaches every API process within this,
 * and posting costs one query per this many seconds, not one per post.
 */
export const SWITCH_CACHE_MS = 5_000;

/** The 503 a post on a paused surface answers (T-2016, D-488). */
export function postingPaused(): HttpException {
  return new HttpException(
    { error: 'posting_paused', message: POSTING_PAUSED_MESSAGE } satisfies ApiError,
    503,
  );
}

/**
 * The posting switches, read from the database and kept for a few seconds
 * (T-2016, D-488). The public service of the incident module: the chat and
 * the panels ask `assertOpen` before they write anything.
 */
@Injectable()
export class IncidentSwitchesService {
  private cached: { at: number; paused: ReadonlySet<IncidentSwitchName> } | null = null;

  /** The clock the cache reads; a spec replaces it. */
  now: () => number = Date.now;

  constructor(private readonly store: PostgresIncidentStore) {}

  async paused(name: IncidentSwitchName): Promise<boolean> {
    return (await this.current()).has(name);
  }

  /** Throws the 503 `posting_paused` when `name` is paused. */
  async assertOpen(name: IncidentSwitchName): Promise<void> {
    if (await this.paused(name)) throw postingPaused();
  }

  /** Forgets what was read, so the next ask reads the table (a change made here). */
  forget(): void {
    this.cached = null;
  }

  private async current(): Promise<ReadonlySet<IncidentSwitchName>> {
    const at = this.now();
    if (this.cached !== null && at - this.cached.at < SWITCH_CACHE_MS) return this.cached.paused;
    const rows = await this.store.switches();
    const paused = new Set(rows.filter((row) => row.paused).map((row) => row.name));
    this.cached = { at, paused };
    return paused;
  }
}
