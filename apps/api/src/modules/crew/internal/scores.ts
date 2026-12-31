import type { CrewLanguage } from './persona';
import {
  clubsOf,
  EN_NUMBERS,
  FA_NUMBERS,
  literal,
  type Mention,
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
 * Whether a text has the score, and who leads or has won, as the facts have
 * them (T-2488): "Leeds won 2-1" has every figure right and the wrong winner.
 * The robot's own pick is a score too, and may be said of the side it picked.
 */
type Pair = readonly [home: number, away: number];
interface Known {
  phase: 'before' | 'live' | 'over';
  now: Pair | null;
  penalties: Pair | null;
  pick: Pair | null;
}

/** Stopped, broken off or decided at a desk is over too, with no score to tell. */
const STANDS: Record<CrewLanguage, { live: RegExp; over: RegExp; pick: RegExp }> = {
  en: {
    live: /^(?:Being played|Half-time)/,
    over: /^(?:Finished|Its result was|It was broken off|Play was stopped)/,
    pick: /^Your own pick:/,
  },
  fa: {
    live: /^(?:در جریان است|بین دو نیمه است)/,
    over: /^(?:تمام شد|نتیجه ?اش پشت میز|نیمه ?کاره|بازی متوقف)/,
    pick: /^پیش ?بینی خودت:/,
  },
};

function known(lines: readonly string[], names: readonly string[], language: CrewLanguage): Known {
  const { live, over, pick } = STANDS[language];
  const pair = new RegExp(
    `${literal(names[0]!)} (\\d+)(?:[,،]| و) ${literal(names[1]!)} (\\d+)`,
    'gu',
  );
  const pairs = (line: string | undefined): Pair[] =>
    [...(line ?? '').matchAll(pair)].map(([, home, away]) => [Number(home), Number(away)]);
  const bare = lines.map((line) => line.replace(/^- /, ''));
  const said = bare.find((line) => live.test(line) || over.test(line));
  const picked = bare.find((line) => pick.test(line));
  const draw = /(\d+)-(\d+)/.exec(picked ?? '');
  return {
    phase: said === undefined ? 'before' : over.test(said) ? 'over' : 'live',
    now: pairs(said)[0] ?? null,
    penalties: pairs(said)[1] ?? null,
    pick: pairs(picked)[0] ?? (draw === null ? null : [Number(draw[1]), Number(draw[2])]),
  };
}

/** 0 for the home side, 1 for the away side, null for nobody. */
const winnerOf = (pair: Pair, penalties: Pair | null = null): number | null =>
  pair[0] !== pair[1]
    ? Number(pair[1] > pair[0])
    : penalties === null || penalties[0] === penalties[1]
      ? null
      : Number(penalties[1] > penalties[0]);
const same = (one: Pair, other: Pair): boolean =>
  Math.max(...one) === Math.max(...other) && Math.min(...one) === Math.min(...other);

const EN_N = `(?:${oneOf(EN_NUMBERS.slice(0, 9))})`;
const FA_N = `(?:\\d{1,2}|صفر|${oneOf(FA_NUMBERS.slice(0, 9))})`;
/** Two figures of a score, in digits or in the words of the language. */
const SCORE: Record<CrewLanguage, string> = {
  en: `(?<![\\w.]|\\d[-–:])(\\d{1,2}|${EN_N})(?: ?[-–] ?|:(?=\\d(?!\\d))| (?=nil))(\\d{1,2}|nil|${EN_N})(?![\\w]|[-–:]\\d)`,
  fa: `(?<![\\u0620-\\u06ff\\d.]|\\d[-–:])(${FA_N})(?: ?[-–] ?|:(?=\\d(?!\\d))| بر )(${FA_N})(?![\\u0620-\\u06ff\\d]|[-–:]\\d)`,
};
/** A score written over, as long as it was, so that the words round it can be read. */
const PUT = '\u0001';

interface Way {
  /** Group 1 is what says who has the better of it. */
  words: RegExp;
  /** Said of the match as it stands and of nothing else: read only there. */
  only?: 'live' | 'over';
  /** What may stand between these words and the club they are of, when it follows. */
  of?: RegExp;
}
const en = (words: string): RegExp => new RegExp(`\\b${words}`, 'giu');
const fa = (words: string): RegExp =>
  new RegExp(`(?<![\\u0620-\\u06ff])${words}(?![\\u0620-\\u06ff])`, 'gu');
const S = `${PUT}+`;
/** Ahead or behind in the table, which is `figures.ts`'s and nothing of the score. */
const POINTS = `(?:\\d+|an?|${oneOf(EN_NUMBERS)})[- ]points?`;
const IN_TABLE = '(?:in|on|of) (?:the )?(?:table|league|standings|points)';
const FA_POINTS = `(?:\\d+|${oneOf(FA_NUMBERS)})(?: تا)? ?امتیاز(?: ?ی)?`;
const FA_AHEAD = '(?:جلو|عقب|پیش|بالا)\\S*(?: (?:است|هست))?';
/** Only "than whom" stands between: any other words there are of the match ("has 16 points and is ahead"). */
const FA_THAN = '(?: از [^\\s\\d،,.]+(?: (?!و |ولی |اما )[^\\s\\d،,.]+)?)?';
const EN_WHOM =
  "(?: (?!(?:and|but|or|though|while|whatever|not|here|tonight|now|a|an)\\b)[\\p{L}'.]+){0,4}?";
const OF_THE_TABLE: Record<CrewLanguage, RegExp> = {
  en: en(
    `(?:(?:leads?|leading|ahead|up|clear|trails?|trailing|behind|down|adrift)${EN_WHOM} (?:by ${POINTS}|${IN_TABLE})|${POINTS} (?:ahead|up|clear|behind|down|adrift|lead))\\b`,
  ),
  fa: fa(
    `(?:${FA_POINTS}(?: در (?:جدول|لیگ))?${FA_THAN} ${FA_AHEAD}|در (?:جدول|رده ?بندی|لیگ)${FA_THAN} ${FA_AHEAD}|${FA_AHEAD} در (?:جدول|رده ?بندی|لیگ))`,
  ),
};
const GOALS = `(?:(\\d+|a|${oneOf(EN_NUMBERS)})[- ]goals? `;
const FOR = /^ (?:for|by) $/;
const FA_OF = /^ (?:(?:به نفع|به سود|برای) )?$/;

const WAYS: Record<CrewLanguage, readonly Way[]> = {
  en: [
    {
      words: en(
        `(won|wins?|winning|beats?|beating|leads?|leading|up|ahead|in front|edged?|lost|loses?|losing|beaten|trails?|trailing|down|behind)(?: (?!and\\b|but\\b)[\\p{L}'.]+){0,4}? ${S}`,
      ),
    },
    {
      words: new RegExp(
        `${S} (?:\\p{L}+ )?(up|ahead|in front|wins?|winners?|victory|lead|down|behind|defeat|loss|losers?)\\b`,
        'giu',
      ),
      of: FOR,
    },
    { words: new RegExp(`${S} (to|for)\\b`, 'giu'), of: /^ $/ },
    {
      words: en(
        `(?:are|is|sit|stay|go|'re) (?:still )?(ahead|in front|up|winning|behind|down|losing)\\b(?! (?:in the|on points|to|against|by|for|there|from))`,
      ),
      only: 'live',
    },
    { words: en(`(leads?|trails?)\\b(?! (?:the|in the|by|from|to|at))`), only: 'live' },
    { words: en(`(won|beat|lost|beaten|winners|losers)\\b`), only: 'over', of: FOR },
  ],
  fa: [
    {
      words: fa(`(برد|پیروزی|باخت|شکست)(?: (?!و |اما |ولی )[^\\s،,.]+){0,4}? ${S}`),
      of: FA_OF,
    },
    {
      words: new RegExp(
        `${S}(?: (?!و |اما |ولی )[^\\s،,.]+){0,3}? (برد|برده|می ?برد|برنده|پیروز|جلو|جلوست|جلوتر|پیش|شکست داد|به نفع|به سود|باخت|باخته|می ?بازد|بازنده|عقب|عقبه|شکست خورد)(?![\\u0620-\\u06ff])`,
        'gu',
      ),
      of: FA_OF,
    },
    { words: fa('((?:جلو|پیش|عقب) (?:است|هست|هستند|افتاد|افتاده)|جلوست|عقبه)'), only: 'live' },
    {
      words: fa('(برد|برنده شد|پیروز شد|پیروزی|باخت|بازنده شد|شکست خورد)'),
      only: 'over',
      of: FA_OF,
    },
  ],
};
/** The same by a margin: group 1 or 3 is the goals, group 2 the word. */
const MARGINS: Record<CrewLanguage, readonly { words: RegExp; n: number; word: number }[]> = {
  en: [
    {
      words: en(`${GOALS}(down|behind|up|ahead|clear|lead|deficit|advantage|cushion|in front)\\b)`),
      n: 1,
      word: 2,
    },
    {
      words: en(
        `(leads?|leading|trails?|trailing|ahead|behind|up|down) by (\\d+|a|${oneOf(EN_NUMBERS)})\\b(?! (?:points?|places?))`,
      ),
      n: 2,
      word: 1,
    },
  ],
  fa: [
    {
      words: fa(
        `(\\d+|${oneOf(FA_NUMBERS.slice(0, 9))}) گل (?:(?:از|به) \\S+ )?(عقب|جلو|پیش)(?: ?(?:تر|افتاده|ست|است|ه))?`,
      ),
      n: 1,
      word: 2,
    },
  ],
};
const LEVEL: Record<CrewLanguage, RegExp> = {
  en: /\b(?:all square|goalless|(?:score|scores|game|match|it)(?: is| are|'s|'re)? (?:still )?(?:level|tied)(?! on)|level (?:after|at \d))\b/iu,
  fa: /(?<![\u0620-\u06ff])(?:بازی|نتیجه)(?: ?ی بازی)? (?:هنوز |همچنان |فعلا )?مساوی(?! نیست)/u,
};

/** The goals told of one side (T-2492): "Leeds scored twice" has a figure of the score, and it is the other's. */
interface Goals {
  /** Group 1 is how many; without it, one at least. */
  words: RegExp;
  /** Of the other side: "conceded two". */
  against?: true;
  /** What stands between these words and the club they are of, when it follows. */
  of?: RegExp;
}
const EN_GOALS = `(\\d{1,2}|${oneOf(EN_NUMBERS)})`;
const FA_GOALS = `(\\d{1,2}|${oneOf(FA_NUMBERS)})(?: تا)? گل`;
const EN_TIMES = `(once|twice|${EN_GOALS.slice(1, -1)})`;
/** "One more than Leeds", "one of the three": a figure of something else. */
const NOT_ALL = '(?! points?| of | (?:goals? )?(?:more|fewer|less)\\b)';
/** "No goals scored", "goals being scored": of nobody. */
const NOT_ITS =
  "(?<!(?:\\b(?:goals?|nothing|be|been|being|not|never|having)|n't)(?: (?:yet|quite|even|ever))? )";
const NOTHING = '(?! (?:no|nothing|none|zero|nil)\\b)';
/** None scored, or none let in; group 1 is a word after it that makes it no "none", and no claim either. */
const NONE_OF_THEM: Record<CrewLanguage, readonly { words: RegExp; against?: true }[]> = {
  en: [
    {
      words: en(
        `(?:(?:(?:have|has|had|did|do|does)(?:n't| not)|(?:have|has|had) still not|never|yet to|failed to|without)(?: (?!conced|allow)\\p{L}+)? (?:scor(?:ed?|ing)|(?:a|any) goals?)|(?:have|has|got|with) no goals?|scored (?:nothing|no goals?))\\b(?: (more|again|another|enough|many|much|since|as|an? (?:second|third|equali[sz]er)|conceded|from|for|by|against|${EN_TIMES.slice(1, -1)})\\b)?`,
      ),
    },
    {
      words: en(
        `(?:(?:(?:have|has|had|did|do|does)(?:n't| not)|(?:have|has|had) still not|never|yet to|without)(?: \\p{L}+)? conced(?:ed?|ing)|conceded (?:nothing|no goals?))\\b(?: (more|again|another|many|much|since|as|an? (?:second|third)|in|for|${EN_TIMES.slice(1, -1)})\\b)?`,
      ),
      against: true,
    },
  ],
  fa: [
    {
      words: fa(
        '(?<!(?:دیگر|از آن|بیشتر از (?:یک|دو|سه|\\d)) )(?:هنوز )?(?:هیچ )?گلی? (?:نزد|ندار)\\S*',
      ),
    },
    {
      words: fa('(?<!(?:دیگر|از آن|بیشتر از (?:یک|دو|سه|\\d)) )(?:هنوز )?(?:هیچ )?گلی? نخورد\\S*'),
      against: true,
    },
  ],
};
const TOLD_OF_ONE: Record<CrewLanguage, readonly Goals[]> = {
  en: [
    { words: en(`(?:scored|netted)(?: (?:just|only))? ${EN_TIMES}\\b${NOT_ALL}`) },
    {
      words: en(
        `(?:have|has|got|'ve)(?: (?:just|only))? ${EN_GOALS} goals?\\b(?! (?:to|in|from|of|more|fewer|less|between)\\b)`,
      ),
    },
    {
      words: en(`(?:conceded|let in|shipped)(?: (?:just|only))? ${EN_TIMES}\\b${NOT_ALL}`),
      against: true,
    },
    { words: en(`${EN_GOALS} goals\\b`), of: /^ (?:for|from|by) $/ },
    { words: new RegExp(`${NOT_ITS}\\b(?:scored|netted)\\b${NOTHING}`, 'giu') },
    { words: new RegExp(`${NOT_ITS}\\bconceded\\b${NOTHING}`, 'giu'), against: true },
  ],
  fa: [
    {
      words: fa(
        `${FA_GOALS}(?: ?ی)?(?: (?:هم|به \\S+|تا حالا|تا الان))? (?:زد|زده|زده ?اند|زدند|دارد|دارند|به ثمر رساند|به ثمر رسانده)`,
      ),
    },
    {
      words: fa(
        `${FA_GOALS}(?: (?:هم|از \\S+))? (?:خورد|خورده|خورده ?اند|خوردند|دریافت کرد|دریافت کرده)`,
      ),
      against: true,
    },
    { words: fa(`(?<!اختلاف )${FA_GOALS}`), of: /^ (?:برای )?$/ },
    { words: fa('گل (?:زد|زده|زدند|زده ?اند)') },
    { words: fa('گل (?:خورد|خورده|خوردند|خورده ?اند)'), against: true },
  ],
};
/** Wished for, asked, not known, or told of nobody: no claim of what a side has. */
const NOT_SAID: Record<CrewLanguage, RegExp> = {
  en: /^\W*(?:have|has|had|did|if)\b|\?\W*$|\b(?:if|wish|imagine|unless|until|would|could|might|will|need\w*|want\w*|hop(?:e|ing)|expect\w*|takes?|know|can(?:not|'t)|how many|whether|when|last time|enough|neither|nobody|no one|none|either)\b/iu,
  fa: /[؟?]\P{L}*$|(?<![\u0620-\u06ff])(?:اگر|اگه|کاش|شاید|باید|لازم|نیاز|کافی|امید|ممکن|آیا|وقتی|می ?خوا|می ?توان|بتوان|هیچ ?کدام|هیچ ?کس|نمی ?دان|نمی ?دون|خبر ندار|معلوم نیست|چند گل|چه کسی|منتظر|فکر می ?کردم|سخت|نه .* نه )/u,
};
const PICKED: Record<CrewLanguage, RegExp> = {
  en: /\b(?:pick\w*|predict\w*|said|say|went|call|guess|forecast|back(?:ed|ing))\b/iu,
  fa: /پیش ?بینی|انتخاب|گفتم|گفته بودم|حدس|نظر من/u,
};
const ON_PENALTIES = /\bpenalt|\bshoot-?out|\bthe spot\b|پنالتی|ضربات/iu;
/** "They scored twice": of whom, the sentence before says. */
const PRONOUN =
  /(?:\b(?:they|he|she|it|we|you|i|who|each|both)(?:'ve|'s| have| has| had)?(?: (?:just|only|also))?|(?<![\u0620-\u06ff])(?:آن ?ها|اون ?ها|او|هر دو|ما|من|تو)) $/iu;
/** What may stand between a club and what is told of it, when the other club is named before it too. */
const RIGHT_AFTER =
  /^(?:(?: |'(?=ve|s))(?:have|has|had|ve|s|also|already|now|just|only|still|finally|even|هم|حالا|الان|فقط|تازه))* $/iu;
/** "Leeds and Arsenal", «در خانه‌ی لیدز»: told of the two, or of the one before. */
const JOINED = /^(?:,? (?:and|or|nor|v|vs|against) |،? (?:و|یا) )$/iu;
const AT_THEIRS = /(?:خانه|زمین|دروازه|مهمان|میهمان|میزبان|ورزشگاه)(?: ?ی)? $/u;
const COUNTS = new Map([
  ['once', 1],
  ['twice', 2],
]);

const LOSES =
  /^(?:lost|los|beaten|trail|down|behind|defeat|deficit|باخت|می ?باز|بازنده|عقب|شکست(?! داد))/iu;

/**
 * The club that goals are told of, by the words before them; null where the two
 * are named before them and a reader too has to think which one it is.
 */
function scorerBefore(sentence: string, mentions: readonly Mention[], at: number): number | null {
  if (PRONOUN.test(sentence.slice(0, at))) return null;
  const before = mentions.filter((one) => one.end <= at);
  const last = before.at(-1);
  const other = before.filter((one) => one.club !== last?.club).at(-1);
  if (last === undefined || other === undefined) return subjectBefore(sentence, mentions, at);
  return RIGHT_AFTER.test(sentence.slice(last.end, at)) &&
    !JOINED.test(sentence.slice(other.end, last.at)) &&
    !AT_THEIRS.test(sentence.slice(0, last.at))
    ? subjectBefore(sentence, mentions, at)
    : null;
}

/** Whether a side is given goals that the score does not have for it. */
function mistold(
  sentence: string,
  mentions: readonly Mention[],
  { phase, now, penalties, pick }: Known,
  language: CrewLanguage,
): boolean {
  if (NOT_SAID[language].test(sentence)) return false;
  const picks = PICKED[language].test(sentence);
  const goalsOf = (side: number): number[] =>
    [now, penalties, picks ? pick : null].flatMap((pair) => (pair === null ? [] : [pair[side]!]));
  let left = sentence;
  for (const { words, against } of NONE_OF_THEM[language])
    for (const found of sentence.matchAll(words)) {
      left = left.replace(found[0], (all) => '\u0000'.repeat(all.length));
      const side = scorerBefore(sentence, mentions, found.index);
      if (found[1] !== undefined || side === null || now === null) continue;
      if (!goalsOf(against ? 1 - side : side).includes(0)) return true;
    }
  return TOLD_OF_ONE[language].some(({ words, against, of }) =>
    [...left.matchAll(words)].some((found) => {
      const side =
        of === undefined
          ? scorerBefore(left, mentions, found.index)
          : namedAfter(left, mentions, found.index + found[0].length, of);
      if (side === null) return false;
      const goals =
        found[1] === undefined ? null : (COUNTS.get(found[1].toLowerCase()) ?? valueOf(found[1]));
      // "One goal for Leeds" is as often the one they need.
      if (of !== undefined && (goals === 1 || (now === null && phase === 'before' && !picks)))
        return false;
      return !goalsOf(against ? 1 - side : side).some((one) =>
        goals === null ? one > 0 : one === goals,
      );
    }),
  );
}

export function misscored(text: string, source: string, language: CrewLanguage): boolean {
  const facts = plainly(source);
  const clubs = clubsOf(facts, language);
  if (clubs.length < 2) return false;
  const { phase, now, penalties, pick } = known(
    facts.split('\n'),
    clubs.map(({ name }) => name),
    language,
  );
  const scores = new RegExp(SCORE[language], 'giu');
  // "They've beaten" is of who won, "they were beaten" of who lost.
  const read = plainly(text).replace(/\b(have|has|had|'ve|'s)( just)? beaten\b/giu, '$1$2 beat');
  return sentencesOf(read).some((sentence) => {
    const mentions = mentionsIn(sentence, clubs);
    const pairs: { at: number; end: number; pair: Pair }[] = [];
    const ofTheMatch = withoutTheirDigits(sentence, clubs).replace(OF_THE_TABLE[language], (all) =>
      '\u0000'.repeat(all.length),
    );
    const left = ofTheMatch.replace(scores, (all: string, a: string, b: string, at: number) => {
      pairs.push({ at, end: at + all.length, pair: [valueOf(a), valueOf(b)] });
      return PUT.repeat(all.length);
    });
    const told = [now, penalties, pick].filter((one) => one !== null);
    if (pairs.some(({ pair }) => !told.some((one) => same(one, pair)))) return true;
    const kicks = ON_PENALTIES.test(read) ? penalties : null;
    if (mistold(left, mentions, { phase, now, penalties: kicks, pick }, language)) return true;

    /** Whether nobody who is known to have the better of it is the one it is said of. */
    const wrong = (word: string, winners: (number | null)[], of: number | null): boolean => {
      const better = of === null ? null : LOSES.test(word) ? 1 - of : of;
      return !winners.some((one) => one !== null && (better === null || one === better));
    };
    const result = now === null ? null : winnerOf(now, phase === 'over' ? penalties : null);

    // Where the site has no score, nobody leads, has won or is level.
    if (LEVEL[language].test(left) && (now === null ? phase !== 'before' : now[0] !== now[1]))
      return true;
    for (const { words, n, word } of MARGINS[language])
      for (const found of left.matchAll(words)) {
        const goals = valueOf(found[n]!);
        if (now === null || Math.abs(now[0] - now[1]) !== goals) return true;
        if (wrong(found[word]!, [result], subjectBefore(left, mentions, found.index))) return true;
      }
    return WAYS[language].some(({ words, only, of }) => {
      if (only !== undefined && only !== phase && (phase !== 'over' || now !== null)) return false;
      return [...left.matchAll(words)].some((found) => {
        const end = found.index + found[0].length;
        const pair = pairs.find((one) => one.at >= found.index && one.at < end)?.pair;
        const word = found[1]!;
        const wordEnd = found.index + found[0].indexOf(word) + word.length;
        const whose =
          (of === undefined
            ? null
            : (namedAfter(left, mentions, wordEnd, of) ?? namedAfter(left, mentions, end, of))) ??
          subjectBefore(left, mentions, found.index + found[0].indexOf(word));
        if (pair === undefined) return wrong(word, [result], whose);
        // Nobody has won what has not begun.
        if (now === null && /^(?:won|lost)$/i.test(word)) return true;
        return wrong(
          word,
          [
            now !== null && same(now, pair) ? result : null,
            penalties !== null && same(penalties, pair) ? winnerOf(penalties) : null,
            pick !== null && same(pick, pair) ? winnerOf(pick) : null,
          ],
          whose,
        );
      });
    });
  });
}
