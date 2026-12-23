import type { SocialNetwork } from './social-publishing';

/**
 * How long a post's text is as its network counts it (D-427; moved here from
 * the API's rules by T-2205): the API refuses a text by these, and the console
 * shows the reader the same number.
 */

/** X counts any link as 23 characters. */
export const X_LINK_LENGTH = 23;
export const X_MAX_LENGTH = 280;
/**
 * Instagram through Buffer: 2,196 characters, counted in UTF-16 units with
 * every line break counting 2 (Buffer's guides/character-limits, read
 * 2026-11-16; review of PR #896, finding 1). Instagram's own 2,200 is not
 * the limit that answers.
 */
export const INSTAGRAM_MAX_LENGTH = 2196;

const LINK = /https?:\/\/\S+/g;

/** Buffer's Instagram length: UTF-16 units, a line break (`\n` or `\r\n`) counting 2. */
export function instagramLength(text: string): number {
  const normalised = text.replace(/\r\n/g, '\n');
  return normalised.length + (normalised.match(/\n/g)?.length ?? 0);
}

/** Whether a text fits its network as Buffer will count it. */
export function fitsNetwork(text: string, network: SocialNetwork): boolean {
  const { count, limit } = networkLength(text, network);
  return count <= limit;
}

/** X's weighted length: a link 23, most Latin and punctuation 1, anything else 2 (twitter-text's ranges). */
export function xLength(text: string): number {
  const links = text.match(LINK) ?? [];
  let length = links.length * X_LINK_LENGTH;
  for (const char of text.replace(LINK, '')) {
    const cp = char.codePointAt(0)!;
    const light =
      cp <= 4351 ||
      (cp >= 8192 && cp <= 8205) ||
      (cp >= 8208 && cp <= 8223) ||
      (cp >= 8242 && cp <= 8247);
    length += light ? 1 : 2;
  }
  return length;
}

/** A text's length and its limit on one network, as that network counts. */
export function networkLength(
  text: string,
  network: SocialNetwork,
): { count: number; limit: number } {
  return network === 'x'
    ? { count: xLength(text), limit: X_MAX_LENGTH }
    : { count: instagramLength(text), limit: INSTAGRAM_MAX_LENGTH };
}
