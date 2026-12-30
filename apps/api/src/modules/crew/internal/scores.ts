import type { CrewLanguage } from './persona';
import {
  clubsOf,
  EN_NUMBERS,
  FA_NUMBERS,
  literal,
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
const LOSES =
  /^(?:lost|los|beaten|trail|down|behind|defeat|deficit|باخت|می ?باز|بازنده|عقب|شکست(?! داد))/iu;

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
