import type { CrewLanguage } from './persona';

/**
 * How the facts and the texts of the crew are read by the two checks of their
 * figures (T-2488): in one spelling, with the numbers that are written in
 * words, and with the two clubs of the match found by name.
 */

const TENS: Readonly<Record<string, number>> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  بیست: 20,
  سی: 30,
  چهل: 40,
  پنجاه: 50,
  شصت: 60,
  هفتاد: 70,
  هشتاد: 80,
  نود: 90,
};
const EN_ONES = 'one|two|three|four|five|six|seven|eight|nine';
const FA_ONES = 'یک|دو|سه|چهار|پنج|شش|هفت|هشت|نه';
const EN_TENS = new RegExp(
  `(?<!\\w-)\\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety(?! minutes?\\b))(?:[- ](${EN_ONES}))?(?![\\w]|-\\w)`,
  'gi',
);
const FA_TENS = new RegExp(
  `(?<![\\u0620-\\u06ff]|پنجاه )(بیست|سی|چهل|پنجاه|شصت|هفتاد|هشتاد|نود(?! دقیقه))(?:[ \\u200c]?و[ \\u200c]?(${FA_ONES}))?(?![\\u0620-\\u06ff]| و | پنجاه)`,
  'gu',
);
/**
 * "Twenty-one" and «شصت و سه» in digits: read a word at a time, the first is a
 * one and the second a three. "Ninety minutes" is a match and no figure of one.
 */
export const tensInDigits = (text: string): string =>
  [EN_TENS, FA_TENS].reduce(
    (left, words) =>
      left.replace(words, (_, tens: string, ones?: string) =>
        String(TENS[tens.toLowerCase()]! + (ones === undefined ? 0 : valueOf(ones))),
      ),
    text,
  );

/** One way of writing it: figures in Western digits, the half-space a space, a straight apostrophe. */
export const plainly = (text: string): string =>
  tensInDigits(text)
    .normalize('NFKC')
    .replace(/[۰-۹٠-٩]/g, (digit) => String((digit.codePointAt(0)! & 0xf) % 10))
    .replace(/[’‘ʼ´`]/g, "'")
    .replace(/[\u064b-\u0655\u0640*]/gu, '')
    .replace(/[\u200c\u00a0]/g, ' ')
    .replace(/[ \t]+/g, ' ');

export const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?؟…؛;])\s+|\n+/);

const list = (words: string): string[] => words.split(' ');
export const EN_NUMBERS = list(
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty',
);
export const EN_PLACES = list(
  'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth',
);
export const FA_NUMBERS = list(
  'یک دو سه چهار پنج شش هفت هشت نه ده یازده دوازده سیزده چهارده پانزده شانزده هفده هجده نوزده بیست',
);
export const FA_PLACES = list(
  'اول دوم سوم چهارم پنجم ششم هفتم هشتم نهم دهم یازدهم دوازدهم سیزدهم چهاردهم پانزدهم شانزدهم هفدهم هجدهم نوزدهم بیستم',
);
const VALUES = new Map<string, number>([
  ...[EN_NUMBERS, EN_PLACES, FA_NUMBERS, FA_PLACES].flatMap((words) =>
    words.map((word, at) => [word, at + 1] as const),
  ),
  ['a', 1],
  ['nil', 0],
  ['صفر', 0],
  ['نخست', 1],
]);
/** What a word or its digits stand for; not a number when it is neither. */
export const valueOf = (word: string): number => VALUES.get(word.toLowerCase()) ?? Number(word);

/** Any of them, the longest first: `fourteen` before `four`. */
export const oneOf = (words: readonly string[]): string =>
  [...words].sort((a, b) => b.length - a.length).join('|');

/** Words of a club's name that are words of the language too, or half the league's. */
const COMMON = new Set(
  list(
    'Real City Town United County Forest Palace Villa Athletic Sporting Club Rovers Wanderers Inter Racing Union Young Boys رئال اتلتیک یونایتد سیتی باشگاه',
  ),
);
export const literal = (words: string): string => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The home side and the away side, and how a text may call each. */
export interface Club {
  readonly name: string;
  readonly called: RegExp;
}

const MATCH: Record<CrewLanguage, RegExp> = {
  en: /^(?:- )?Match: (.+?) at home to (.+?), /m,
  fa: /^(?:- )?بازی: (.+?) میزبان، (.+?) مهمان، /m,
};

/** The two of the match, home first, as `matchFacts` names them; nobody where the facts are of no match. */
export function clubsOf(source: string, language: CrewLanguage): Club[] {
  const names = MATCH[language].exec(source)?.slice(1) ?? [];
  return names.map((name, at) => {
    const others = names[1 - at]!.split(' ');
    const own = name
      .split(' ')
      .filter((word) => word.length >= 4 && !COMMON.has(word) && !others.includes(word));
    const words = oneOf([name, ...own].map(literal));
    return { name, called: new RegExp(`(?<![\\p{L}\\d])(?:${words})(?![\\p{L}\\d])`, 'gu') };
  });
}

/** Where a club is named: `club` is 0 for the home side and 1 for the away side. */
export interface Mention {
  readonly club: number;
  readonly at: number;
  readonly end: number;
}
export const mentionsIn = (sentence: string, clubs: readonly Club[]): Mention[] =>
  clubs
    .flatMap(({ called }, club) =>
      [...sentence.matchAll(called)].map(({ index, 0: name }) => ({
        club,
        at: index,
        end: index + name.length,
      })),
    )
    .sort((a, b) => a.at - b.at);

/** The same line, as long as it was, without the digits of a club's own name (`Mainz 05`). */
export const withoutTheirDigits = (line: string, clubs: readonly Club[]): string =>
  clubs.reduce(
    (left, { called }) => left.replace(called, (name) => name.replace(/\d/g, '\u0000')),
    line,
  );

/** What stands before a name when it is not the one that does it: "beat Leeds", «از لیدز». */
const OBJECT_AFTER =
  /(?:\b(?:over|against|to|from|at|by|of|than|beat|beats|beating|beaten|with)|(?<![\u0620-\u06ff])(?:از|به|مقابل|برابر|بر|جلوی|با)) $/iu;
const OBJECT_BEFORE = /^ (?:را|رو)(?![\u0620-\u06ff])/u;
/** "Beat Leeds, who have …": from here on it is of them. */
const AND_THEY = /^(?: ?(?:است|هست))?[,،]? (?:که|who|whose|which)(?!\p{L})/u;

/** The club a word is about: the nearest one named before it that is not what it is done to. */
export function subjectBefore(
  sentence: string,
  mentions: readonly Mention[],
  at: number,
): number | null {
  const before = mentions.filter(
    (one) =>
      one.at < at &&
      (AND_THEY.test(sentence.slice(one.end)) ||
        (!OBJECT_AFTER.test(sentence.slice(0, one.at)) &&
          !OBJECT_BEFORE.test(sentence.slice(one.end)))),
  );
  return before.at(-1)?.club ?? null;
}

/** The club named right after it, where only `between` stands between the two. */
export function namedAfter(
  sentence: string,
  mentions: readonly Mention[],
  end: number,
  between: RegExp,
): number | null {
  const next = mentions.find((one) => one.at >= end);
  return next !== undefined &&
    between.test(sentence.slice(end, next.at)) &&
    !OBJECT_BEFORE.test(sentence.slice(next.end))
    ? next.club
    : null;
}
