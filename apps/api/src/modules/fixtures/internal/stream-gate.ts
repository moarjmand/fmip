/**
 * The ceiling on held live streams (T-2045, D-494). Each held stream is one
 * open socket, one change-feed listener and a share of every snapshot write;
 * past the ceiling a new stream is refused with a 503 and `Retry-After`, and
 * the page falls back to a snapshot a minute (`openLiveSource`), which this
 * gate never counts: a poll is answered and closed at once.
 *
 * A slot is taken before the handler's first read and given back when the
 * stream closes, or when the handler fails before it serves, so a burst of
 * arrivals cannot overshoot the ceiling between the check and the subscribe.
 */

/** `SSE_MAX_CLIENTS` unset: the ceiling the launch weeks run with. */
export const DEFAULT_SSE_MAX_CLIENTS = 1500;

/** What a refused client is told to wait, in seconds (the poll's own minute). */
export const STREAM_RETRY_AFTER_SECONDS = 60;

/** At most one log line about refusals in this window. */
export const REFUSAL_LOG_EVERY_MS = 60_000;

/**
 * `SSE_MAX_CLIENTS`: a whole number, `0` for no ceiling, unset or empty for
 * the default. Anything else stops the API at boot rather than running with a
 * ceiling nobody chose.
 */
export function streamCeilingFromEnv(raw: string | undefined): number | null {
  const value = (raw ?? '').trim();
  if (value === '') return DEFAULT_SSE_MAX_CLIENTS;
  if (!/^\d+$/.test(value)) {
    throw new Error(`SSE_MAX_CLIENTS must be a whole number (0 for no ceiling), not "${value}"`);
  }
  const ceiling = Number(value);
  return ceiling === 0 ? null : ceiling;
}

export interface RefusalLine {
  ceiling: number;
  clients: number;
  /** Refusals since the previous line, this one included. */
  refused_since_last: number;
  refused_total: number;
}

export class StreamGate {
  private held = 0;
  private refusedTotal = 0;
  private refusedSinceLine = 0;
  private lastLineAt: number | null = null;

  constructor(
    /** `null`: no ceiling. */
    readonly ceiling: number | null,
    private readonly log: (line: RefusalLine) => void,
    private readonly now: () => number = Date.now,
  ) {}

  /** Held streams right now. */
  get clients(): number {
    return this.held;
  }

  /** Streams refused since the process started. */
  get refused(): number {
    return this.refusedTotal;
  }

  /**
   * A slot, as the function that gives it back (safe to call twice), or
   * `null` when the ceiling is reached.
   */
  enter(): (() => void) | null {
    if (this.ceiling !== null && this.held >= this.ceiling) {
      this.refuse(this.ceiling);
      return null;
    }
    this.held += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.held -= 1;
    };
  }

  private refuse(ceiling: number): void {
    this.refusedTotal += 1;
    this.refusedSinceLine += 1;
    const at = this.now();
    if (this.lastLineAt !== null && at - this.lastLineAt < REFUSAL_LOG_EVERY_MS) return;
    this.lastLineAt = at;
    this.log({
      ceiling,
      clients: this.held,
      refused_since_last: this.refusedSinceLine,
      refused_total: this.refusedTotal,
    });
    this.refusedSinceLine = 0;
  }
}
