import type { CrewLanguage } from './persona';

/**
 * What a figure counts (T-2488, D-658 point 6). A small model takes a side's
 * place for its points, three wins of five for three in a row, and the one
 * club's run for the other's: each figure is in the facts, and the line is
 * false. So the same words are read in the facts and in the text, and a figure
 * passes when the facts have it for the same thing and, where a club stands
 * before it in the sentence, for that club.
 *
 * It reads the usual ways of saying these things and no others: what it does
 * not know as a claim is left to the list of figures in `words.ts`.
 */
type Kind =
  | 'gap'
  | 'points'
  | 'place'
  | 'minute'
  | 'margin'
  | 'run'
  | 'run:W'
  | 'run:D'
  | 'run:L'
  | 'W'
  | 'D'
  | 'L'
  /** What we hold nothing on: how long ago, for how long unbeaten, the first since when. */
  | 'never';

interface Claim {
  kind: Kind;
  n: number;
  at: number;
}

interface Way {
  kind: Kind | ((found: RegExpExecArray) => Kind);
  words: RegExp;
  /** The figure itself, where the words have none of their own. */
  n?: number;
}

const EN_NUMBERS =
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(
    ' ',
  );
const EN_PLACES =
  'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth'.split(
    ' ',
  );
const FA_NUMBERS =
  'یک دو سه چهار پنج شش هفت هشت نه ده یازده دوازده سیزده چهارده پانزده شانزده هفده هجده نوزده بیست'.split(
    ' ',
  );
const FA_PLACES =
  'اول دوم سوم چهارم پنجم ششم هفتم هشتم نهم دهم یازدهم دوازدهم سیزدهم چهاردهم پانزدهم شانزدهم هفدهم هجدهم نوزدهم بیستم'.split(
    ' ',
  );
const VALUES = new Map<string, number>([
  ...[EN_NUMBERS, EN_PLACES, FA_NUMBERS, FA_PLACES].flatMap((list) =>
    list.map((word, at) => [word, at + 1] as const),
  ),
  ['a', 1],
  ['نخست', 1],
]);
const valueOf = (word: string): number => VALUES.get(word.toLowerCase()) ?? Number(word);

const oneOf = (words: readonly string[]): string =>
  [...words].sort((a, b) => b.length - a.length).join('|');
/** From two on: "one" and «یک» are as often no count at all, and «نه» is "no". */
const EN = `(\\d+|${oneOf(EN_NUMBERS.slice(1))})`;
const EN1 = `(\\d+|a|${oneOf(EN_NUMBERS)})`;
const FA = `(\\d+|${oneOf(FA_NUMBERS.filter((word) => word !== 'یک' && word !== 'نه'))})`;
const FA1 = `(\\d+|${oneOf(FA_NUMBERS.filter((word) => word !== 'نه'))})`;
const FA_PLACE = `(${oneOf([...FA_PLACES, 'نخست'])})`;

/** A figure of a score, `2-1`, counts nothing of a table. */
const en = (words: string): RegExp => new RegExp(`(?<![\\w.]|\\d[-–:])${words}`, 'giu');
const fa = (words: string): RegExp =>
  new RegExp(`(?<![\\u0620-\\u06ff\\d.]|\\d[-–:])${words}(?![\\u0620-\\u06ff])`, 'gu');

const EN_RESULT = '(win|wins|victory|victories|draw|draws|loss|losses|defeat|defeats)\\b';
const EN_CONS = '(?:in a row|on the (?:bounce|spin|trot))\\b';
const FA_RESULT = '(برد|پیروزی|مساوی|تساوی|باخت|شکست)(?: ?(?:ی|ها|های))?';
const FA_CONS = '(?:پیاپی|متوالی|پشت ?(?:سر ?هم|به ?پشت|پشت)|پی ?در ?پی)';
const APART =
  '(?:ahead|behind|clear|adrift|above|below|apart|between|separate|cushion|gap|lead|advantage|deficit|more|fewer|less|better|worse|off)\\b';
const FA_APART = '(?:بیشتر|کمتر|جلو|جلوتر|عقب|عقب ?تر|بالاتر|پایین ?تر|فاصله|اختلاف)';

const resultOf = (word: string): 'W' | 'D' | 'L' =>
  /^(?:w[io]n|vict|برد|پیروزی|برده)/i.test(word)
    ? 'W'
    : /^(?:dr|مساوی|تساوی)/i.test(word)
      ? 'D'
      : 'L';
const runOf =
  (group: number) =>
  (found: RegExpExecArray): Kind =>
    found[group] === undefined ? 'run' : `run:${resultOf(found[group])}`;

/** In this order, and what one has read the next does not read again. The figure is the first group with one. */
const WAYS: Record<CrewLanguage, readonly Way[]> = {
  en: [
    { kind: 'never', words: en(`${EN} minutes? (?:left|to go|remaining|to play)\\b`) },
    { kind: 'never', words: en(`${EN} (?:days?|weeks?|months?|years?|seasons?|hours?)\\b`) },
    { kind: 'never', words: en('(?:unbeaten|undefeated|winless)\\b'), n: 0 },
    {
      kind: 'never',
      words: en(
        '(?:first (?:win|draw|defeat|loss|point|victory) (?:in|since|of|this|for)|for the first time|first time (?:in|since|this))\\b',
      ),
      n: 0,
    },
    {
      kind: 'never',
      words: en("(?:haven't|hasn't|have not|has not) (?:been beaten|lost|won|drawn)\\b"),
      n: 0,
    },
    { kind: 'gap', words: en(`${EN1}[- ]points? (?:(?:further|now|to) )?${APART}`) },
    { kind: 'gap', words: en(`(?:gap|difference|between them)(?: is| of|:)? ${EN1} points?\\b`) },
    { kind: 'gap', words: en(`(?:lead|leads|ahead|behind|clear) by ${EN1} points?\\b`) },
    { kind: 'points', words: en(`${EN}[- ](?:league )?points?\\b`) },
    { kind: 'points', words: en('points:? (\\d+)') },
    {
      kind: 'never',
      words: en(`${EN} places? (?:clear|above|below|behind|ahead|apart|between)\\b`),
    },
    { kind: 'minute', words: en(`minute:? ${EN}\\b`) },
    { kind: 'minute', words: en('(\\d+)(?:st|nd|rd|th)?[- ]?minutes?\\b') },
    { kind: 'place', words: en(`place:? ${EN}\\b`) },
    {
      kind: 'place',
      words: en('(\\d+)(?:st|nd|rd|th)\\b(?! (?:match|game|win|draw|loss|defeat|goal|point))'),
    },
    { kind: 'place', words: en(`(${oneOf(EN_PLACES)})[- ]place(?:d)?\\b`) },
    {
      kind: 'place',
      words: en('(?:top of the (?:table|league)|top spot|(?:league|table) leaders)\\b'),
      n: 1,
    },
    { kind: runOf(2), words: en(`${EN} (?:straight|consecutive|successive) ${EN_RESULT}`) },
    { kind: runOf(1), words: en(`back-to-back ${EN_RESULT}`), n: 2 },
    { kind: runOf(2), words: en(`${EN} (?:\\w+ )?${EN_RESULT} ${EN_CONS}`) },
    {
      kind: (found) => `run:${resultOf(found[1]!)}`,
      words: en(
        `(won|win|wins|winning|drew|drawn|draw|lost|lose|losing) (?:(?:its|their|the) )?(?:(?:last|latest) )?${EN} (?:(?:games|matches) )?(?:${EN_CONS}|straight\\b)`,
      ),
    },
    {
      kind: runOf(2),
      words: en(
        `${EN}[- ](?:game|match) (?:(winning|losing|drawing) )?(?:run|streak|roll|slide)\\b`,
      ),
    },
    { kind: 'run', words: en(`${EN} (?:games |matches )?${EN_CONS}`) },
    {
      kind: (found) => resultOf(found[2]!),
      words: en(`${EN} (?:recent |league |home |away )?${EN_RESULT}`),
    },
    {
      kind: (found) => resultOf(found[1]!),
      words: en(`one ${EN_RESULT}(?=,| and\\b| from\\b| in (?:its|their|the|\\d|five|four|three))`),
      n: 1,
    },
    {
      kind: (found) => resultOf(found[1]!),
      words: en(
        `(won|drew|drawn|lost) (?:only |just )?${EN1.replace('|a|', '|')}\\b(?![-–:]\\d| (?:goals?|points?|places?|nil)\\b)`,
      ),
    },
    {
      kind: 'margin',
      words: en(
        `${EN1}[- ]goals? (?:down|behind|up|ahead|clear|lead|deficit|advantage|cushion|in front)\\b`,
      ),
    },
    {
      kind: 'margin',
      words: en(
        `(?:lead|leads|leading|trail|trails|trailing|ahead|behind|up|down) by ${EN1}\\b(?: goals?\\b)?`,
      ),
    },
  ],
  fa: [
    { kind: 'never', words: fa(`${FA} دقیقه (?:ی )?(?:مانده|باقی|دیگر|تا)`) },
    { kind: 'never', words: fa(`${FA} (?:روز|هفته|ماه|سال|فصل|ساعت)`) },
    {
      kind: 'never',
      words: fa('یک (?:روز|هفته|ماه|سال|ساعت) (?:ی )?(?:پیش|قبل|دیگر|تا|بعد|مانده|اخیر)'),
      n: 0,
    },
    {
      kind: 'never',
      words: fa(
        '(?:اولین|نخستین) (?:برد|پیروزی|مساوی|باخت|شکست|بار|امتیاز)|(?:نباخته|نبرده)(?: ?(?:اند|است))?|شکست ?ناپذیر|بدون (?:برد|باخت|شکست)',
      ),
      n: 0,
    },
    { kind: 'gap', words: fa(`${FA1}(?: تا)? ?امتیاز(?: از \\S+)? ${FA_APART}`) },
    {
      kind: 'gap',
      words: fa(`(?:فاصله|اختلاف)(?: ?ی)?(?: [^\\d\\s:،]+){0,3}:? ${FA1} ?امتیاز(?:ی)?`),
    },
    { kind: 'points', words: fa(`${FA}(?: تا)? ?امتیاز(?: ?ی)?`) },
    { kind: 'minute', words: fa('دقیقه(?: ?ی)? (\\d+)(?: ?ام)?') },
    {
      kind: 'place',
      words: fa(
        `(?:رتبه|رده|جایگاه|مکان|پله)(?: ?(?:ی|ها|های))? (\\d+|${oneOf([...FA_PLACES, 'نخست'])})`,
      ),
    },
    { kind: 'place', words: fa('(\\d+) ?(?:امین|مین|ام|م)') },
    { kind: 'place', words: fa(`${FA_PLACE.replace(')', ')ین')} (?:تیم|رتبه|جایگاه)`) },
    { kind: 'place', words: fa('صدر(?: ?(?:جدول|نشین|نشینی))?'), n: 1 },
    {
      kind: (found) => `run:${resultOf(found[2]!)}`,
      words: fa(`${FA}(?: تا)? ?${FA_RESULT}(?: آخر| اخیر)? ?${FA_CONS}`),
    },
    {
      kind: (found) => `run:${resultOf(found[1]!)}`,
      words: fa(`(برد|پیروزی|مساوی|تساوی|باخت|شکست) ${FA_PLACE} ${FA_CONS}`),
    },
    {
      kind: (found) => `run:${resultOf(found[2]!)}`,
      words: fa(
        `${FA} بازی (?:(?:آخرش|اخیرش|آخر|اخیر) )?(?:را )?${FA_CONS} (?:را )?(برد|برده|مساوی|باخت|باخته)`,
      ),
    },
    { kind: 'run', words: fa(`${FA} (?:بازی|بار|نتیجه) ${FA_CONS}`) },
    { kind: (found) => resultOf(found[2]!), words: fa(`${FA}(?: تا)? ?${FA_RESULT}`) },
    {
      kind: (found) => resultOf(found[1]!),
      words: fa(
        `یک ${FA_RESULT.replace('(?: ?(?:ی|ها|های))?', '')}(?:(?<=(?:فقط|تنها) یک \\S+)|(?=[،,]| و | در | از ))`,
      ),
      n: 1,
    },
    {
      kind: 'margin',
      words: fa(`${FA1} گل (?:(?:از|به) \\S+ )?(?:عقب|جلو|پیش)(?: ?(?:تر|افتاده))?`),
    },
  ],
};

/** One way of writing it: figures in Western digits, the half-space a space, a straight apostrophe. */
const plainly = (text: string): string =>
  text
    .normalize('NFKC')
    .replace(/[۰-۹٠-٩]/g, (digit) => String((digit.codePointAt(0)! & 0xf) % 10))
    .replace(/[’‘ʼ´`]/g, "'")
    .replace(/[\u064b-\u0655\u0640*]/gu, '')
    .replace(/[\u200c\u00a0]/g, ' ')
    .replace(/[ \t]+/g, ' ');

/** `three points` is what a win brings, and no side's tally. */
const isAWin = ({ kind, n }: Claim): boolean => kind === 'points' && n === 3;

function claimsIn(text: string, language: CrewLanguage): Claim[] {
  const claims: Claim[] = [];
  let left = text;
  for (const { kind, words, n } of WAYS[language])
    left = left.replace(words, (...args: unknown[]) => {
      const end = args.findIndex((one) => typeof one === 'number');
      const found = args.slice(0, end) as unknown as RegExpExecArray;
      const said = found.slice(1).find((one) => one !== undefined && !Number.isNaN(valueOf(one)));
      claims.push({
        kind: typeof kind === 'function' ? kind(found) : kind,
        n: n ?? (said === undefined ? Number.NaN : valueOf(said)),
        at: args[end] as number,
      });
      // As long as it was, so that where the others stand is not moved.
      return '\u0000'.repeat(found[0].length);
    });
  return claims;
}

/** What the facts say, for all or for the club whose row it is. */
const holds = (facts: readonly Claim[], { kind, n }: Claim): boolean => {
  const has = (...kinds: Kind[]): boolean =>
    facts.some((fact) => kinds.includes(fact.kind) && fact.n === n);
  switch (kind) {
    case 'never':
      return false;
    case 'run':
      return has('run', 'run:W', 'run:D', 'run:L');
    case 'W':
    case 'D':
    case 'L':
      // "Two wins" may be the two in a row.
      return has(kind, `run:${kind}`);
    default:
      return has(kind);
  }
};

/** Words of a club's name that are words of the language too, or half the league's. */
const COMMON = new Set(
  'Real City Town United County Forest Palace Villa Athletic Sporting Club Rovers Wanderers Inter Racing Union Young Boys رئال اتلتیک یونایتد سیتی باشگاه'.split(
    ' ',
  ),
);
const bounded = (words: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\d])(?:${words})(?![\\p{L}\\d])`, 'gu');
const literal = (words: string): string => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Row {
  called: RegExp;
  claims: Claim[];
}

/** The rows of the table among the facts: a club, a colon and its points. */
function rowsOf(lines: readonly string[], language: CrewLanguage): Row[] {
  const rows = lines.flatMap((line) => {
    const name = /^(?:- )?([^:]+): /.exec(line)?.[1];
    if (name === undefined) return [];
    const claims = claimsIn(line, language);
    return claims.some(({ kind }) => kind === 'points') ? [{ name, claims }] : [];
  });
  return rows.map(({ name, claims }, at) => {
    const others = new Set(rows.filter((_, n) => n !== at).flatMap((row) => row.name.split(' ')));
    const own = name
      .split(' ')
      .filter((word) => word.length >= 4 && !COMMON.has(word) && !others.has(word));
    return { called: bounded([name, ...own].map(literal).join('|')), claims };
  });
}

/** Whether a figure of the text is, in the facts, a figure of something or somebody else. */
export function misread(text: string, source: string, language: CrewLanguage): boolean {
  const lines = plainly(source).split('\n');
  const rows = rowsOf(lines, language);
  const all = lines.flatMap((line) => claimsIn(line, language));
  const ofRows = new Set(rows.flatMap(({ claims }) => claims.map(({ kind, n }) => `${kind} ${n}`)));
  const shared = all.filter(({ kind, n }) => !ofRows.has(`${kind} ${n}`));
  return plainly(text)
    .split(/(?<=[.!?؟…؛;])\s+|\n+/)
    .some((sentence) => {
      const named = rows
        .flatMap(({ called, claims }) =>
          [...sentence.matchAll(called)].map((found) => ({ at: found.index, claims })),
        )
        .sort((a, b) => a.at - b.at);
      return claimsIn(sentence, language).some((claim) => {
        if (holds(all, claim)) {
          const whose = named.filter(({ at }) => at < claim.at).at(-1);
          return whose !== undefined && !holds([...whose.claims, ...shared], claim);
        }
        return !isAWin(claim);
      });
    });
}
