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
 */
export const POLL_FRESH_MS = 5_000;

/** The most keys kept; the oldest go first. */
export const POLL_KEYS_KEPT = 2_000;

export class PollSnapshots {
  private readonly kept = new Map<string, { at: number; event: Promise<string> }>();

  constructor(private readonly now: () => number = Date.now) {}

  event(key: string, render: () => Promise<string>): Promise<string> {
    const at = this.now();
    const current = this.kept.get(key);
    if (current !== undefined && at - current.at < POLL_FRESH_MS) return current.event;

    const entry = { at, event: render() };
    this.kept.delete(key);
    this.kept.set(key, entry);
    if (this.kept.size > POLL_KEYS_KEPT) {
      const oldest = this.kept.keys().next().value;
      if (oldest !== undefined) this.kept.delete(oldest);
    }
    entry.event.catch(() => {
      if (this.kept.get(key) === entry) this.kept.delete(key);
    });
    return entry.event;
  }

  /** Keys kept right now. */
  get size(): number {
    return this.kept.size;
  }
}
