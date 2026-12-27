/**
 * What a draft of the competitions' order changes (T-2307, D-590), and the
 * steps that make one. Lists of ids, first to last; nothing here is kept.
 */

export interface OrderMove {
  id: string;
  /** Its place before and after, 1 first; null when it has none. */
  from: number | null;
  to: number | null;
}

export interface OrderMoves {
  /** Moved by hand: put somewhere else, given a place or taken out. */
  moved: OrderMove[];
  /** Those that only made room, and are where they were beside each other. */
  shifted: OrderMove[];
}

/**
 * The fewest competitions that were moved, since to say that sixteen went one
 * down would hide the one that went to the top: those that keep their order
 * among themselves (the longest such run) were only pushed. Where two runs are
 * as long, as when neighbours changed places, `touched` decides: the one the
 * person moved is said to have moved.
 */
export function orderMoves(
  before: readonly string[],
  after: readonly string[],
  touched: readonly string[] = [],
): OrderMoves {
  const was = new Map(before.map((id, index) => [id, index]));
  const now = new Map(after.map((id, index) => [id, index]));
  const stayed = after.filter((id) => was.has(id));
  const kept = new Set(
    longestRun(
      stayed,
      (id) => was.get(id)!,
      (id) => !touched.includes(id),
    ),
  );
  const place = (index: number | undefined) => (index === undefined ? null : index + 1);
  const moves = [...after, ...before.filter((id) => !now.has(id))]
    .map((id) => ({ id, from: place(was.get(id)), to: place(now.get(id)) }))
    .filter((move) => move.from !== move.to || !kept.has(move.id));
  return {
    moved: moves.filter((move) => !kept.has(move.id)),
    shifted: moves.filter((move) => kept.has(move.id)),
  };
}

/** The longest part of the list whose old places already rise; of two as long, the one with more of these. */
function longestRun(
  ids: readonly string[],
  place: (id: string) => number,
  rather: (id: string) => boolean,
): string[] {
  // Every one counts for more than all the preferences together.
  const worth = ids.map((id) => ids.length + 1 + (rather(id) ? 1 : 0));
  const length = [...worth];
  const from = ids.map(() => -1);
  let last = -1;
  for (const [at, id] of ids.entries()) {
    for (let earlier = 0; earlier < at; earlier += 1)
      if (place(ids[earlier]!) < place(id) && length[earlier]! + worth[at]! > length[at]!) {
        length[at] = length[earlier]! + worth[at]!;
        from[at] = earlier;
      }
    if (last === -1 || length[at]! > length[last]!) last = at;
  }
  const run: string[] = [];
  for (let at = last; at !== -1; at = from[at]!) run.unshift(ids[at]!);
  return run;
}

/** The list with one competition at this place, 1 first, or without it for null. */
export function placedAt(list: readonly string[], id: string, place: number | null): string[] {
  const rest = list.filter((one) => one !== id);
  if (place === null) return rest;
  const index = Math.min(Math.max(place, 1), rest.length + 1) - 1;
  return [...rest.slice(0, index), id, ...rest.slice(index)];
}

export const sameOrder = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/** Names met however they are typed: Arabic letters, half-spaces and capitals apart. */
export const plainName = (name: string): string =>
  name
    .toLocaleLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200c\s]+/g, ' ')
    .trim();
