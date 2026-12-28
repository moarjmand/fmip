/** So many items failing one after another is the run's fault (the database, the disk), not theirs. */
export const FAULTS_IN_A_ROW = 5;
/** The longest reason the run's record keeps of one item. */
const REASON_MAX = 300;

export interface ItemFaultsOptions {
  /** Told of each failure as it happens: the log. */
  said?: (reason: string) => void;
  /** What a reason passes through before anything keeps it (a key taken out). */
  clean?: (reason: string) => string;
}

/**
 * The items of one news run that could not be written (T-2396). One item's
 * error is its own: it is counted, the run goes on and is recorded `partial`
 * with the count and the first reason. After `FAULTS_IN_A_ROW` the run stops,
 * keeping what it had written; a run whose every item failed is a failed run.
 */
export class ItemFaults {
  private tried = 0;
  private count = 0;
  private inARow = 0;
  private first: string | null = null;

  constructor(private readonly options: ItemFaultsOptions = {}) {}

  /** The run asks no more of its items: too many failed one after another. */
  get stopped(): boolean {
    return this.inARow >= FAULTS_IN_A_ROW;
  }

  /** Runs one item's write: what it answered, or `false` when it failed. */
  async guard(write: () => Promise<boolean>): Promise<boolean> {
    this.tried += 1;
    try {
      const wrote = await write();
      this.inARow = 0;
      return wrote;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      const reason = (this.options.clean?.(message) ?? message).slice(0, REASON_MAX);
      this.count += 1;
      this.inARow += 1;
      this.first ??= reason;
      this.options.said?.(reason);
      return false;
    }
  }

  /** The run's sentence, or null when nothing failed. Throws when every item that was tried failed. */
  sentence(): string | null {
    if (this.count === 0) return null;
    if (this.count === this.tried) throw new Error(this.first ?? 'every item failed');
    const stopped = this.stopped
      ? `, the last ${FAULTS_IN_A_ROW} in a row, and the run stopped`
      : '';
    return `${this.count} item(s) could not be written${stopped}; the first: ${this.first}`;
  }
}
