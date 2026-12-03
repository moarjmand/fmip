/**
 * Text that was UTF-8, read once more as Windows-1252 or Latin-1 and written
 * back as UTF-8 ("mojibake"), put right (T-2015, D-485, aud-2026-12-03-11).
 *
 * Highlightly sends some names this way: "Dani MartÃ­nez" for "Dani
 * Martínez", "O. HÃ¸jlund" for "O. Højlund". Our own reading is not the
 * cause -- every transport reads the body with `Response.text()`, which is
 * UTF-8 -- the answer already carries the doubled text, so the adapter puts
 * it right as it reads the name, before it is queued or stored.
 *
 * The test is strict, so a name that is right is never touched: every
 * character must be one byte in Windows-1252 (or Latin-1), at least one must
 * be outside ASCII, and those bytes must be valid UTF-8 that decodes to
 * something shorter. A real Latin name ("Müller", "Ødegaard", "Ã" on its own)
 * is not valid UTF-8 as bytes and is kept; a name with any character beyond
 * one byte (Arabic, Persian, "Ł", "ş") cannot be doubled text and is kept.
 * Doubled twice is put right twice, at most three rounds.
 *
 * `packages/db/scripts/name-repair.mjs` carries the same rule for the names
 * already stored (`mojibake-twin`; `name-repair.spec.ts` pins the two alike).
 */

/** Windows-1252's characters at 0x80-0x9F that are not the Latin-1 controls. */
const CP1252: Readonly<Record<number, number>> = {
  0x20ac: 0x80,
  0x201a: 0x82,
  0x0192: 0x83,
  0x201e: 0x84,
  0x2026: 0x85,
  0x2020: 0x86,
  0x2021: 0x87,
  0x02c6: 0x88,
  0x2030: 0x89,
  0x0160: 0x8a,
  0x2039: 0x8b,
  0x0152: 0x8c,
  0x017d: 0x8e,
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95,
  0x2013: 0x96,
  0x2014: 0x97,
  0x02dc: 0x98,
  0x2122: 0x99,
  0x0161: 0x9a,
  0x203a: 0x9b,
  0x0153: 0x9c,
  0x017e: 0x9e,
  0x0178: 0x9f,
};

const STRICT = new TextDecoder('utf-8', { fatal: true });

/** One round: the text put right, or `null` when it is not doubled text. */
function undoOnce(text: string): string | null {
  const bytes: number[] = [];
  let high = false;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const byte = code <= 0xff ? code : CP1252[code];
    if (byte === undefined) return null;
    if (byte >= 0x80) high = true;
    bytes.push(byte);
  }
  if (!high) return null;
  let decoded: string;
  try {
    decoded = STRICT.decode(Uint8Array.from(bytes));
  } catch {
    return null;
  }
  return decoded.length < text.length ? decoded : null;
}

/** The text put right if it is doubled UTF-8, otherwise the text itself. */
export function repairMojibake(text: string): string {
  let current = text;
  for (let round = 0; round < 3; round += 1) {
    const next = undoOnce(current);
    if (next === null) break;
    current = next;
  }
  return current;
}

/** True when `repairMojibake` would change the text. */
export function isMojibake(text: string): boolean {
  return repairMojibake(text) !== text;
}
