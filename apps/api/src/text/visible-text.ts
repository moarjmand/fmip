/**
 * Text a member types that must show something (T-2079, qa-2026-12-10-01):
 * a display name, a prediction note. `String.prototype.trim` keeps the
 * zero-width and direction characters, so a name made only of them passed
 * "1 to 50 characters" and read blank.
 *
 * Invisible here: every format character (`\p{Cf}`: the zero-width space,
 * non-joiner and joiner, the word joiner, the direction marks, embeddings,
 * overrides and isolates, the Arabic letter mark, the byte-order mark, the
 * tag characters) and the blank letters that draw nothing (the Hangul
 * fillers, the Mongolian vowel separator, the blank Braille pattern).
 *
 * Only the ends are trimmed: a zero-width non-joiner inside a Persian word
 * (می‌خواهم) stays as typed.
 */
const INVISIBLE = '\\p{Cf}\\u115F\\u1160\\u180E\\u2800\\u3164\\uFFA0';
const EDGES = new RegExp(`^[\\s${INVISIBLE}]+|[\\s${INVISIBLE}]+$`, 'gu');

/** `text` without whitespace or invisible characters at either end; `''` when nothing visible is left. */
export function trimInvisible(text: string): string {
  return text.replace(EDGES, '');
}
