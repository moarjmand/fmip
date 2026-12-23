/**
 * Colours for the social cards and clips alone (T-2222, D-541): a club whose
 * official colour nobody has confirmed, with the colour chosen for a picture
 * (console decision d-2026-12-20-18). It is not the club's official colour,
 * so it is kept out of `team.colour` and reaches no page of the site. Keyed by
 * our own team UUID (rule 1); a colour stored in the catalogue always wins.
 */
const CARD_ONLY_COLOURS: ReadonlyMap<string, string> = new Map([
  ['50af2d1b-7ad4-4fd3-a2f8-237a2bdf6a0e', '#007a53'], // Shams Azar Qazvin
]);

/** What a card paints a club in: its stored colour, else its card-only one, else null. */
export function cardColour(teamId: string, stored: string | null): string | null {
  if (stored !== null && /^#[0-9a-f]{6}$/.test(stored)) return stored;
  return CARD_ONLY_COLOURS.get(teamId) ?? null;
}
