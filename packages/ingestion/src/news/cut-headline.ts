/**
 * Headlines a search's answer carries cut at a hyphen (T-2264, D-561).
 *
 * GNews takes a hyphen inside a title for the one before a site's name and
 * keeps the longest part: "Matchweek 17 Preview: Arsenal aim to extend 6-point
 * lead at Christmas ..." came as "point lead at Christmas ..." from The Tribune
 * and as "... Arsenal Aim to Extend 6" from Lokmat Times, while Devdiscourse's
 * copy came whole. Of 6,283 items in the 30 days to 2026-12-25, some 90 were
 * cut. A cut headline can say something false ("man Aston Villa stun Chelsea
 * with 2"), and the words lost are not ours to write back, so such an item is
 * left out of the lists. Judged on read, like the rest of `notFootballOf`:
 * nothing is deleted.
 *
 * Told by two signs, neither a guess about the story:
 *   - the headline's start is lost: it begins with a lower-case word. A brand
 *     that is written so ("talkSPORT tips", "beIN Sports") has a capital in it.
 *   - its end is lost: it ends in a number, and the page's own address goes on
 *     from there with the other half of a score ("...-chelsea-with-2-0-win/")
 *     or with the noun the number counts ("...-extend-6-point-lead-...").
 */

/** A first word all in lower case, after any opening quote or bracket. */
const LOWER_START = /^[\s\p{P}]*\p{Ll}[\p{Ll}\p{M}'’]*(?![\p{L}\p{M}\p{N}])/u;

/** First words a whole headline can open with in lower case: "van Dijk", "ex-Arsenal", "al-Nassr". */
const LOWER_NAMES =
  /^[\s\p{P}]*(van|von|de|di|da|del|della|den|der|dos|du|el|al|la|le|ter|ten|ex|adidas)(?![\p{L}\p{M}\p{N}])/u;

/** The nouns a number is joined to by a hyphen in a headline. */
const COUNTED =
  'point|goal|man|men|game|match|year|month|week|day|hour|minute|time|team|page|part|word|club';

const NUMBER_WORD = 'two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';

/** A number, or one written out, that ends a headline, with the word before it. */
const NUMBER_END = new RegExp(`([\\p{L}\\p{N}'’.]+)\\s+(\\d{1,2}|${NUMBER_WORD})$`, 'iu');

/** Words whose number is a name's end, not half of a score: "Ligue 1", "Matchweek 14". */
const NUMBERED =
  /^(ligue|league|liga|serie|group|day|matchday|matchweek|gameweek|week|round|part|formula|top|last|under|no|vol|january|february|march|april|may|june|july|august|september|october|november|december)$/i;

const slug = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** The most goals a side has in a score read from an address. */
const SCORE_MAX = 15;

function endLost(headline: string, url: string | null): boolean {
  if (url === null) return false;
  const end = NUMBER_END.exec(headline.trim());
  if (end === null) return false;
  const before = end[1]!;
  const number = end[2]!.toLowerCase();
  const word = slug(before);
  if (word === '') return false;
  let path: string;
  try {
    path = new URL(url).pathname.toLowerCase();
  } catch {
    return false;
  }
  if (NUMBERED.test(before)) return false;
  if (new RegExp(`(^|[/_-])${word}-${number}-(${COUNTED})(-|/|$)`).test(path)) return true;
  if (!/^\d+$/.test(number) || Number(number) > SCORE_MAX) return false;
  const score = new RegExp(`(?:^|[/_-])${word}-${number}-(\\d{1,2})(?=-|/|$)`).exec(path);
  return score !== null && Number(score[1]) <= SCORE_MAX;
}

/** Whether a headline a search brought lost its start or its end at a hyphen. */
export function cutHeadline(headline: string, url: string | null): boolean {
  if (LOWER_START.test(headline) && !LOWER_NAMES.test(headline)) return true;
  return endLost(headline, url);
}
