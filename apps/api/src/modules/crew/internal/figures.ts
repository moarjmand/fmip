import type { CrewLanguage } from './persona';
import {
  clubsOf,
  EN_NUMBERS,
  EN_PLACES,
  FA_NUMBERS,
  FA_PLACES,
  mentionsIn,
  namedAfter,
  oneOf,
  plainly,
  sentencesOf,
  subjectBefore,
  valueOf,
  withoutTheirDigits,
} from './reading';

/**
 * What a figure counts (T-2488, D-658 point 6). A small model takes a side's
 * place for its points, three wins of five for three in a row, and the one
 * club's run for the other's: each figure is in the facts, and the line is
 * false. So the same words are read in the facts and in the text, and a figure
 * passes when the facts have it for the same thing and, where a club stands
 * before it in the sentence, for that club. Scores and leads are `scores.ts`'s.
 *
 * It reads the usual ways of saying these things and no others: what it does
 * not know as a claim is left to the list of figures in `words.ts`.
 */
type Kind =
  | 'gap'
  | 'points'
  | 'place'
  | 'minute'
  | 'played'
  | 'last'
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
  end: number;
  /** For a gap: 1 when the side spoken of has more, -1 when it has less. */
  lean: number;
}

interface Way {
  kind: Kind | ((found: RegExpExecArray) => Kind);
  words: RegExp;
  /** The figure itself, where the words have none of their own. */
  n?: number;
  /** Which way a gap goes, by its own words. */
  lean?: boolean;
}

/** From two on: "one" and «یک» are as often no count at all, and «نه» is "no". */
const EN = `((?!0\\d)\\d+|${oneOf(EN_NUMBERS.slice(1))})`;
const EN1 = `(\\d+|a|${oneOf(EN_NUMBERS)})`;
const FA = `(\\d+|${oneOf(FA_NUMBERS.filter((word) => word !== 'یک' && word !== 'نه'))})`;
const FA1 = `(\\d+|${oneOf(FA_NUMBERS.filter((word) => word !== 'نه'))})`;
const FA_PLACE = `(${oneOf([...FA_PLACES, 'نخست'])})`;

/** A figure of a score, `2-1`, counts nothing of a table. */
const en = (words: string): RegExp => new RegExp(`(?<![\\w.]|\\d[-–:])${words}`, 'giu');
const fa = (words: string): RegExp =>
  new RegExp(`(?<![\\u0620-\\u06ff\\d.]|\\d[-–:])${words}(?![\\u0620-\\u06ff])`, 'gu');

const EN_RESULT = '(win|wins|victory|victories|draw|draws|loss|losses|defeat|defeats)\\b';
const EN_CONS = '(?:in a row|in succession|on the (?:bounce|spin|trot)|straight|running)\\b';
const FA_RESULT = '(برد|پیروزی|مساوی|تساوی|باخت|شکست)(?: ?(?:ی|ها|های))?';
const FA_CONS = '(?:پیاپی|متوالی|پشت ?(?:سر ?هم|به ?پشت|پشت)|پی ?در ?پی)';
const LAST = '(?:last|latest|past|previous)';
const FA_LAST = '(?:آخر|اخیر|گذشته)(?: ?(?:ش|شان|شون|خود))?';
/** The words of a gap that say who has less. */
const LESS = /behind|adrift|below|deficit|fewer|less|worse|\boff\b|trail|کمتر|عقب|پایین/i;
const MORE = /ahead|clear|above|cushion|lead|advantage|more|better|بیشتر|جلو|بالاتر|(?:به سود)/i;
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
      words: en('(?:neither|none|nobody)(?: \\w+){0,3} (?:has|have) (?:won|lost|drawn)\\b'),
      n: 0,
    },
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
    // Of all the others, and we hold two rows.
    {
      kind: 'never',
      words: en(`(?:lead|leads|leading|top|topping) the (?:league|table) by ${EN1}\\b`),
    },
    {
      kind: 'gap',
      words: en(
        `(?:lead|leads|leading|ahead|clear|trail|trails|trailing|behind|adrift)(?: [\\p{L}'.]+){0,4}? by ${EN1} points?\\b`,
      ),
      lean: true,
    },
    { kind: 'gap', words: en(`${EN1}[- ]points? (?:(?:further|now|to) )?${APART}`), lean: true },
    { kind: 'gap', words: en(`(?:gap|difference|between them)(?: is| of|:)? ${EN1} points?\\b`) },
    { kind: 'played', words: en(`(?:from|after) ${EN} (?:games|matches)\\b`) },
    { kind: 'played', words: en(`${EN} (?:games|matches) (?:played|gone|into)\\b`) },
    { kind: 'played', words: en(`played (?:only |just )?${EN} (?:games|matches)\\b`) },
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
      words: en(
        `(?:are|is|sit|sits|sitting|stand|stands|lie|lies) (?:only |still |now )?(${oneOf(EN_PLACES)})(?=[.,;!?]|$| in the| and\\b| on\\b| with\\b)`,
      ),
    },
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
    // "Won their last four" and "the last four were wins" say the same, and are said more often.
    {
      kind: (found) => `run:${resultOf(found[1]!)}`,
      words: en(
        `(won|win|wins|winning|drew|drawn|draw|lost|lose|losing) (?:all )?(?:of )?(?:(?:its|their|the) )?${LAST} ${EN}\\b`,
      ),
    },
    {
      kind: runOf(2),
      words: en(
        `${LAST} ${EN} (?:(?:games|matches) )?(?:(?:were|are|have been|ended in|finished in) )?(?:all )?${EN_RESULT}`,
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
    { kind: 'last', words: en(`${LAST} ${EN}\\b`) },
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
    { kind: 'gap', words: fa(`${FA1}(?: تا)? ?امتیاز(?: از \\S+)? ${FA_APART}`), lean: true },
    {
      kind: 'gap',
      words: fa(`(?:فاصله|اختلاف)(?: ?ی)?(?: [^\\d\\s:،]+){0,3}:? ${FA1} ?امتیاز(?:ی)?`),
    },
    // «سه بازی آخرش را برد»: the most usual way of saying it. «در پنج بازی آخرش برد و باخت دارد» is another thing.
    {
      kind: (found) => `run:${resultOf(found[2]!)}`,
      words: fa(`${FA} بازی ${FA_LAST} (?:را |رو )?(?:هم )?(برده|باخته|مساوی کرده)`),
    },
    {
      kind: (found) => `run:${resultOf(found[2]!)}`,
      words: fa(`(?<!در )${FA} بازی ${FA_LAST} (?:را |رو )?(?:هم )?(برد|باخت|مساوی)(?! و )`),
    },
    { kind: 'played', words: fa(`${FA} بازی (?:کرده|انجام داده)(?: ?(?:است|اند))?`) },
    {
      kind: 'played',
      words: fa(`(?:از|در|بعد از|پس از) ${FA} بازی(?! (?:آخر|اخیر|گذشته))`),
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
    { kind: 'place', words: fa(`${FA_PLACE} (?:جدول|لیگ)`) },
    {
      kind: 'place',
      words: fa(
        `(?<!(?:نیمه|بازی|گل|بار|هفته|روز|شب|فصل|دور)(?: ?ی)? )${FA_PLACE} (?:است|هست|هستند|ایستاده)`,
      ),
    },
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
    {
      kind: (found) => `run:${resultOf(found[2]!)}`,
      words: fa(`${FA} (برد|پیروزی|مساوی|تساوی|باخت|شکست) ${FA_LAST}`),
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
    { kind: 'last', words: fa(`${FA} بازی ${FA_LAST}`) },
  ],
};

/** `three points` is what a win brings, and no side's tally. */
const isAWin = ({ kind, n }: Claim): boolean => kind === 'points' && n === 3;

function claimsIn(text: string, language: CrewLanguage): Claim[] {
  const claims: Claim[] = [];
  let left = text;
  for (const { kind, words, n, lean } of WAYS[language])
    left = left.replace(words, (...args: unknown[]) => {
      const end = args.findIndex((one) => typeof one === 'number');
      const found = args.slice(0, end) as unknown as RegExpExecArray;
      const said = found.slice(1).find((one) => one !== undefined && !Number.isNaN(valueOf(one)));
      claims.push({
        kind: typeof kind === 'function' ? kind(found) : kind,
        n: n ?? (said === undefined ? Number.NaN : valueOf(said)),
        at: args[end] as number,
        end: (args[end] as number) + found[0].length,
        lean: lean !== true ? 0 : LESS.test(found[0]) ? -1 : MORE.test(found[0]) ? 1 : 0,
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
    // "The last two" may be the two in a row, and "from five matches" the last five.
    case 'last':
      return has('last', 'played', 'run', 'run:W', 'run:D', 'run:L');
    case 'played':
      return has('played', 'last');
    default:
      return has(kind);
  }
};

/** Only a comma between a figure and the club it is told of, or a word that gives it to the club. */
const GIVEN_TO = /^(?:[,،] | (?:for|برای) )$/;
/** A gap to whom: "21 points behind Leeds" is told of the other one. */
const TO_WHOM = /^ (?:of |از )?$/;
/** What is said of a side's place or its last matches, where the facts have no row of a table. */
const OF_A_TABLE: Record<CrewLanguage, RegExp> = {
  en: /\b(?:(?:recent|current|good|better|best|poor|strong|stronger|identical) (?:form|runs?|results|record)|in form|last (?:few|five|\d) (?:games|matches)|(?:top|bottom|above|below|higher|lower)\b.{0,16}\b(?:table|league|standings))\b/iu,
  fa: /(?<![\u0620-\u06ff])(?:رتبه|صدر|(?:روند|فرم|عملکرد|نتایج|آمادگی)(?: ?ی)? (?:بهتر|بیشتر|اخیر|خوب|قوی|ضعیف)|بازی ?(?:ها)?(?: ?ی)? (?:آخر|اخیر))/u,
};

/** Whether a figure of the text is, in the facts, a figure of something or somebody else. */
export function misread(text: string, source: string, language: CrewLanguage): boolean {
  const facts = plainly(source);
  const clubs = clubsOf(facts, language);
  const lines = facts.split('\n').map((line) => ({
    club: clubs.findIndex(({ name }) => line.replace(/^- /, '').startsWith(`${name}: `)),
    line,
    claims: claimsIn(withoutTheirDigits(line, clubs), language),
  }));
  const all = lines.flatMap(({ claims }) => claims);
  const rowOf = (club: number): Claim[] =>
    lines.flatMap((one) => (one.club === club || one.club === -1 ? one.claims : []));
  /** Who has more points, where the facts say it. */
  const between = lines.find(({ claims }) => claims.some(({ kind }) => kind === 'gap'));
  const ahead = between === undefined ? null : (mentionsIn(between.line, clubs)[0]?.club ?? null);

  const read = plainly(text);
  if (
    clubs.length > 0 &&
    !all.some(({ kind }) => kind === 'place' || kind === 'points') &&
    OF_A_TABLE[language].test(read)
  )
    return true;
  return sentencesOf(read).some((sentence) => {
    const mentions = mentionsIn(sentence, clubs);
    return claimsIn(withoutTheirDigits(sentence, clubs), language).some((claim) => {
      if (!holds(all, claim)) return !isAWin(claim);
      if (claim.kind === 'gap') {
        if (claim.lean === 0 || ahead === null) return false;
        const to = namedAfter(sentence, mentions, claim.end, TO_WHOM);
        const whose =
          subjectBefore(sentence, mentions, claim.at) ??
          namedAfter(sentence, mentions, claim.end, GIVEN_TO) ??
          (to === null ? null : 1 - to);
        return whose !== null && (whose === ahead) !== claim.lean > 0;
      }
      const whose =
        subjectBefore(sentence, mentions, claim.at) ??
        namedAfter(sentence, mentions, claim.end, GIVEN_TO);
      return whose !== null && !holds(rowOf(whose), claim);
    });
  });
}
