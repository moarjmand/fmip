/**
 * How many uploads are read and decoded at the same time (T-2373, D-620).
 *
 * An upload waits whole in memory, up to 8 MiB, until its turn in the one
 * queue of `processUpload`, and only a stored one counts towards an hour's
 * ceiling. So one person has two on their way and everybody together four; the
 * next is told to come back before a byte of it is read.
 */
export class UploadsAtOnce {
  private readonly on = new Map<string, number>();

  constructor(
    private readonly each: number,
    private readonly all: number,
  ) {}

  /** A place for one more upload of this person, to be given back; null while there is none. */
  take(person: string): (() => void) | null {
    const mine = this.on.get(person) ?? 0;
    const total = [...this.on.values()].reduce((sum, count) => sum + count, 0);
    if (mine >= this.each || total >= this.all) return null;
    this.on.set(person, mine + 1);
    let given = false;
    return () => {
      if (given) return;
      given = true;
      const left = (this.on.get(person) ?? 1) - 1;
      if (left > 0) this.on.set(person, left);
      else this.on.delete(person);
    };
  }
}
