/**
 * The polls' short-lived copy of each snapshot (T-2045, D-494,
 * rev-2026-12-07-08). A poll (`?poll=1`: lite mode, or a page whose stream
 * was refused) is one snapshot and the end, outside the stream ceiling, so
 * nothing else bounds how often one key is read. Here a key's answer is kept
 * for `POLL_FRESH_MS`: however many polls arrive, a key is read at most once
 * in that time -- the cheap limit on `poll=1`, with no per-client state.
 *
 * Rule 4: a copy is at most `POLL_FRESH_MS` old, far inside the poll's own
 * staleness threshold (a minute plus 45 s). A change does not drop the
 * copies: during a match changes arrive every few seconds, and dropping them
 * would undo the limit exactly when it matters. A read that fails is not kept.
 *
 * Memory (rev-2026-12-07-12): a copy is a whole serialised snapshot, so none
 * outlives its window. Every call sweeps the expired ones, and while any copy
 * is kept an unref'd timer sweeps once the oldest expires, so a quiet api
 * holds nothing. `POLL_KEYS_KEPT` bounds a burst of distinct keys inside one
 * window.
 */
export const POLL_FRESH_MS = 5_000;

/** The most keys kept; the oldest go first. */
export const POLL_KEYS_KEPT = 2_000;

export class PollSnapshots {
  /** In the order taken, so the oldest is first. */
  private readonly kept = new Map<string, { at: number; event: Promise<string> }>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly now: () => number = Date.now) {}

  event(key: string, render: () => Promise<string>): Promise<string> {
    const at = this.now();
    this.sweep(at);
    const current = this.kept.get(key);
    if (current !== undefined) return current.event;

    const entry = { at, event: render() };
    this.kept.set(key, entry);
    if (this.kept.size > POLL_KEYS_KEPT) {
      const oldest = this.kept.keys().next().value;
      if (oldest !== undefined) this.kept.delete(oldest);
    }
    entry.event.catch(() => {
      if (this.kept.get(key) === entry) this.kept.delete(key);
    });
    this.arm(at);
    return entry.event;
  }

  /** Keys kept right now, the expired ones swept first. */
  get size(): number {
    this.sweep(this.now());
    return this.kept.size;
  }

  /** Drops every copy taken `POLL_FRESH_MS` or more before `at`. */
  private sweep(at: number): void {
    for (const [key, entry] of this.kept) {
      if (at - entry.at < POLL_FRESH_MS) break;
      this.kept.delete(key);
    }
  }

  /** A timer for the oldest copy's expiry, while any is kept; it never holds the process open. */
  private arm(at: number): void {
    if (this.timer !== null) return;
    const oldest = this.kept.values().next().value;
    if (oldest === undefined) return;
    this.timer = setTimeout(
      () => {
        this.timer = null;
        this.sweep(this.now());
        this.arm(this.now());
      },
      Math.max(0, oldest.at + POLL_FRESH_MS - at),
    );
    this.timer.unref?.();
  }
}
