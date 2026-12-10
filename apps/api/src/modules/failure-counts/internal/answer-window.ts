/**
 * The API's answers of the last hour, per minute, in this process's memory
 * (T-2070, D-507): every answer and its 5xx, for the watchdog's `http_5xx`.
 *
 * T-803's `http_error_count` keeps the 5xx per route and hour in Postgres, but
 * not the answers that went well, so it can give no share, and its hour is too
 * coarse for a surge; and a surge of `busy` 503s (D-501) is exactly when a
 * write to the database is least likely to get through. This window costs one
 * array slot per minute, never touches the database, and is lost with the
 * process, which a rollout replaces: the first minutes after one are judged on
 * what the new process has seen (`since`).
 */

const MINUTE_MS = 60 * 1000;
/** Minutes kept; the watchdog's window is at most this long. */
export const ANSWER_WINDOW_MINUTES = 60;

interface Bucket {
  minute: number;
  answered: number;
  serverErrors: number;
  unavailable: number;
}

/** What the window holds over its last `minutes`, as the watchdog reads it. */
export interface RecentAnswers {
  /** Every answer this process gave in the window. */
  answered: number;
  /** Of those, 5xx. */
  serverErrors: number;
  /** Of the 5xx, 503s: `busy` (D-501) and the answers that name an upstream as unavailable. */
  unavailable: number;
  /** Where the counts start: the window's start, or this process's first minute if later. */
  since: Date;
}

export class AnswerWindow {
  private readonly buckets: Bucket[] = [];
  private readonly startedAt: number;

  constructor(startedAt: Date = new Date()) {
    this.startedAt = startedAt.getTime();
  }

  count(status: number, at: Date = new Date()): void {
    const minute = Math.floor(at.getTime() / MINUTE_MS);
    let bucket = this.buckets[this.buckets.length - 1];
    // The same minute, or a clock that stepped back, counts in the newest bucket.
    if (bucket === undefined || minute > bucket.minute) {
      bucket = { minute, answered: 0, serverErrors: 0, unavailable: 0 };
      this.buckets.push(bucket);
      const oldest = minute - ANSWER_WINDOW_MINUTES;
      while ((this.buckets[0]?.minute ?? minute) <= oldest) this.buckets.shift();
    }
    bucket.answered += 1;
    this.addError(bucket, status);
  }

  /** The last `minutes` whole and current minutes up to `now`. */
  recent(minutes: number, now: Date = new Date()): RecentAnswers {
    const span = Math.min(Math.max(1, Math.floor(minutes)), ANSWER_WINDOW_MINUTES);
    const nowMinute = Math.floor(now.getTime() / MINUTE_MS);
    const first = nowMinute - span + 1;
    let answered = 0;
    let serverErrors = 0;
    let unavailable = 0;
    for (const b of this.buckets) {
      if (b.minute < first || b.minute > nowMinute) continue;
      answered += b.answered;
      serverErrors += b.serverErrors;
      unavailable += b.unavailable;
    }
    const since = Math.max(first * MINUTE_MS, this.startedAt);
    return { answered, serverErrors, unavailable, since: new Date(since) };
  }

  private addError(bucket: Bucket, status: number): void {
    if (status < 500) return;
    bucket.serverErrors += 1;
    if (status === 503) bucket.unavailable += 1;
  }
}
