/** So many items failing one after another is the run's fault (the database, the disk), not theirs. */
export const FAULTS_IN_A_ROW = 5;
/** The longest reason the run's record keeps of one item. */
const REASON_MAX = 300;

/**
 * The items of one news run that could not be written (T-2396). One item's
 * error is its own: it is counted, the run goes on and is recorded `partial`
 * with the count and the first reason. The error is thrown on, and ends the
 * run as failed, when every item so far failed or `FAULTS_IN_A_ROW` did.
 */
export class ItemFaults {
  private count = 0;
  private inARow = 0;
  private first: string | null = null;

  constructor(private readonly said: (reason: string) => void = () => undefined) {}

  /** Runs one item's write; `false` when it failed and the run may go on. */
  async guard(write: () => Promise<boolean>): Promise<boolean> {
    try {
      const wrote = await write();
      this.inARow = 0;
      return wrote;
    } catch (error: unknown) {
      const reason = (error instanceof Error ? error.message : String(error)).slice(0, REASON_MAX);
      this.count += 1;
      this.inARow += 1;
      this.first ??= reason;
      this.said(reason);
      if (this.inARow >= FAULTS_IN_A_ROW) throw error;
      return false;
    }
  }

  /** The run's sentence, or null when nothing failed. Throws when nothing but failures came of it. */
  sentence(itemsTried: number): string | null {
    if (this.count === 0) return null;
    if (this.count >= itemsTried) throw new Error(this.first ?? 'every item failed');
    return `${this.count} item(s) could not be written; the first: ${this.first}`;
  }
}
