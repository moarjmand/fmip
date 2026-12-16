/**
 * The shapes of an address in text a language model wrote (T-2000, T-2174):
 * shared by the briefing gate (`briefings/internal/briefing-document.ts`) and
 * the clip caption director (`social-publishing/internal/video-director.ts`),
 * so neither module reads the other's internals.
 */

/**
 * The shapes of an address (T-2000): a scheme (`://`), `www.`, an `@` before
 * a dotted name, or a bare dotted name ending in a suffix of two or more
 * letters (`example.com`, `bit.ly`). Decimals (`2.5`) and initials (`A.C.`)
 * are not addresses.
 */
export function looksLikeAddress(text: string): boolean {
  return (
    text.includes('://') ||
    /\bwww\./iu.test(text) ||
    /@\s*[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/u.test(text) ||
    /(?<![\p{L}\p{N}_-])(?:[\p{L}\p{N}_-]+\.)+\p{L}{2,}(?![\p{L}\p{N}_-])/u.test(text)
  );
}

/**
 * An address or a way to reach someone (T-2174, sec-2026-12-16-01): any shape
 * of `looksLikeAddress`, an `@` before a word (a handle) or a `#` before a
 * word (a hashtag). Stricter than `looksLikeAddress`, which lets a briefing
 * name a source by its handle; a clip caption the model rewrote may add
 * neither.
 */
export function looksLikeAddressOrContact(text: string): boolean {
  return looksLikeAddress(text) || /[@#＠＃]\s*[\p{L}\p{N}_]/u.test(text);
}
