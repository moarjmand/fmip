/**
 * The one refusal of a fixtures write that leaves the list read (T-2141): the
 * provider swapped a match's home and away after it gathered forecasts,
 * predictions or detail, so the match is held for a person and every other
 * match of the answer was written. `saveFixture` words it; `heldOnly` reads
 * it back from a run's note.
 */
const HELD =
  'home and away swapped by the provider, ' +
  'and the match already carries forecasts, predictions or detail; left for review';

export const swapHeldNote = (externalId: string): string => `${externalId}: ${HELD}`;

const escaped = HELD.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** One held match in a run's note, with the season label the job puts before it. */
const ITEM = new RegExp(`(?:^|; )(?:[^;:]+: )?([^\\s;:]+): ${escaped}`, 'g');

/**
 * The provider ids of the matches a partial run held for review, when that is
 * all its note says; null when it says anything else (a competition not
 * answered, the day's budget, a parse refused), which is a list not read.
 * Pure.
 */
export function heldOnly(note: string | null): string[] | null {
  if (note === null || note.trim() === '') return null;
  const ids: string[] = [];
  const rest = note.replace(ITEM, (_all, id: string) => {
    ids.push(id);
    return '';
  });
  return rest === '' && ids.length > 0 ? [...new Set(ids)] : null;
}
