import type { FollowedEntity } from '@fmip/contracts';

/**
 * A member's own order of the leagues they follow (T-2424, D-653), as Settings
 * lists and changes it. The API keeps the order (`PUT /me/competition-order`)
 * and the matches page follows it.
 */

/**
 * The leagues in the order Settings lists them: the ones with a place first, in
 * their places, then the rest as the site orders them (`stated`, ids first to
 * last); one the site does not list comes last, by name.
 */
export function orderedLeagues(following: FollowedEntity[], stated: string[]): FollowedEntity[] {
  const last = Number.MAX_SAFE_INTEGER;
  const statedAt = (id: string) => (stated.includes(id) ? stated.indexOf(id) : last);
  return following
    .filter((item) => item.entity_type === 'competition')
    .sort(
      (a, b) =>
        (a.place ?? last) - (b.place ?? last) ||
        statedAt(a.entity_id) - statedAt(b.entity_id) ||
        a.name.localeCompare(b.name),
    );
}

/** The ids with the one at `from` moved to `to`; null where there is no such move. */
export function moved(ids: string[], from: number, to: number): string[] | null {
  if (from === to || !(from in ids) || !(to in ids)) return null;
  const next = [...ids];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
