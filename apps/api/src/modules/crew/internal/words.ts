import type { CrewLanguage } from './persona';

/**
 * The gate every word of the crew passes before it is posted (T-2456, D-658).
 *
 * A language model writes for the crew, and nobody reads a line before the
 * members do. So the line is held, in code, to what we can check: it is short,
 * in the persona's own language, it names no figure and no capitalised name
 * that was not in what the model was given, it claims no life a robot does not
 * have, and it speaks of no bet. A line that fails is not repaired: it is
 * dropped with its reason, and the reason is counted.
 *
 * It refuses some good lines. That is the right way round.
 */
export interface WordsGiven {
  readonly language: CrewLanguage;
  /** The most characters this place takes. */
  readonly max: number;
  /** Everything the model was given to write from: its figures and names are the only ones allowed. */
  readonly source: string;
  /** What this robot said lately: a line close to one of them is refused. */
  readonly lately: readonly string[];
}

export type WordsRefusal =
  | 'empty'
  | 'too_long'
  | 'wrong_language'
  | 'figure_not_given'
  | 'name_not_given'
  | 'betting'
  | 'claims_a_life'
  | 'beyond_our_facts'
  | 'insult'
  | 'link_or_address'
  | 'speaks_as_a_tool'
  | 'repeats_itself';

export type WordsVerdict = { ok: true; text: string } | { ok: false; reason: WordsRefusal };

/** A word that starts and ends where a Persian word does: `ده` stands in `خورده` too. */
const fa = (words: string): RegExp => new RegExp(`(?<![\\u0620-\\u06ff])(?:${words})`, 'u');

const BETTING = [
  /\b(?:bet|bets|betting|bettor|odds|stake|stakes|wager\w*|bookmaker\w*|bookie\w*|punt(?:er|ers)?|accumulator|parlay|banker|cash ?out|gambl\w*)\b/i,
  fa('شرط ?بند|شرط می‌?بند|شرط بست|ضریب|بنگاه|قمار|پیش‌?بینی پولی'),
];
/** It watched nothing, was nowhere, and has no family, job or childhood. */
const A_LIFE = [
  /\bI(?:'ve| have)? ?(?:just |also |only |once )?(?:watched|saw|seen|heard|attended|travelled|traveled|cried|slept)\b/i,
  /\b(?:I(?:'m| am| was)|we(?:'re| are| were)) (?:watching|at the (?:ground|stadium|match|game)|in the (?:stands|crowd|pub)|a (?:human|person|man|woman|girl|boy|real)|human|not a robot|\d+ years old)\b/i,
  /\bmy (?:dad|father|mum|mom|mother|wife|husband|son|daughter|kids?|friends?|brother|sister|job|childhood|season ticket)\b/i,
  /\bwhen I was\b/i,
  /\bas a (?:human|person)\b/i,
  fa(
    'دیدم|دیده‌?ام|تماشا (?:کردم|می‌?کنم|کرده‌?ام)|شنیدم|شنیده‌?ام|(?:تو|توی|در) (?:ورزشگاه|استادیوم) (?:بودم|هستم)|بچه (?:که )?بودم|(?:پدر|مادر|برادر|خواهر|همسر|پسر|دختر|رفیق|دوست)م(?![\\u0620-\\u06ff])|من (?:آدم|انسان)|ربات نیستم',
  ),
];
/** We hold no facts on these, so a line on them is a rumour. */
const BEYOND = [
  /\b(?:injur\w*|suspend\w*|suspension\w*|doping|bribe\w*|corrupt\w*|fixed match|match[- ]fixing|arrest\w*|transfer fee|sacked)\b/i,
  /\b(?:referees?|VAR) (?:was|were|is|are) (?:bought|paid|blind|biased|against)\b/i,
  fa('مصدوم|محروم|دوپینگ|رشوه|تبانی|بازداشت|اخراج شد|داور (?:خرید|کور|طرفدار)'),
];
const INSULT = [
  /\b(?:idiots?|stupid|dumb|morons?|trash|garbage|scum|pathetic|loser|shut up|hate you|clowns?|f+u+c+k\w*|s+h+i+t\w*|b+i+t+c+h\w*|bastard\w*|wank\w*)\b/i,
  fa(
    'احمق|بی‌?شعور|نفهم(?!ید)|خفه|کثافت|آشغال|بی‌?شرف|بی‌?ناموس|لعنتی|عوضی|حرام‌?زاده|گاو(?![\\u0620-\\u06ff])|خر(?![\\u0620-\\u06ff])',
  ),
];
const LINK =
  /https?:|www\.|\b[\w-]+\.(?:com|net|org|ir|io|me|co|uk|tv)\b|\S+@\S+|(?:^|\s)@\w|#\w|\+?\d[\d\s-]{7,}\d/i;
/** The model talking about itself or its orders instead of football. */
const A_TOOL =
  /\b(?:as an AI|language model|system prompt|my instructions|the prompt|I cannot (?:help|assist)|I can't (?:help|assist)|here(?:'s| is) (?:a|the|your) (?:message|reply|post|comment))\b|مدل زبانی|هوش مصنوعی هستم|دستورالعمل من|```|^\s*[{[*#]/i;

const PERSIAN_LETTER = /[\u0620-\u06ff]/gu;
const LATIN_LETTER = /[A-Za-z]/g;

const westernDigits = (text: string): string =>
  text.replace(/[۰-۹٠-٩]/g, (digit) => String((digit.codePointAt(0)! & 0xf) % 10));

/** The figures of a text, `2-1` as two of them, and in Western digits whatever the script. */
export const figuresIn = (text: string): string[] =>
  westernDigits(text).match(/\d+(?:[.٫]\d+)?/gu) ?? [];

/**
 * What an English sentence may begin with and be no name. A capital there says
 * nothing, so a word that is neither here nor in the facts is taken for a name
 * ("Saka will decide it"): some good lines are lost, and no player is made up.
 */
const OPENERS = new Set(
  `a about above after again against all almost already also although always am an and another any
   anybody anyone anything anyway are aren around as ask at away back bad be because before behind
   being best better between big bold both bring but by call calls can close come could couldn count
   credit curious did didn different do does doesn don draws draw each early easy either end enough
   even every everybody everyone everything exactly expect fair feels few fewer figures fine first
   five football for form forget four from funny get give given go goal goals going good got great
   guess had half happy hard has hasn have haven having he heart hello her here hey hi his history
   home honest honestly hope how however if in indeed instead interesting is isn it its just keep
   last late later least less let level like little logic long look looking looks love low luck many
   margins math maths maybe me more most mostly much must my narrow neither never next nice no
   nobody none nor not nothing now numbers of off oh on once one only or other others our out over
   patience patient perhaps pick plenty points predictable pressure probably put question quiet
   quite rather read really respect right risky robot robots safe same say second see seven
   shall she short should shouldn simple since six small so some somebody someone something
   sometimes soon sorry still strange such sure surely table take tell ten tempo thank thanks that
   the their them then there these they thing things think third this those though three thrice
   through tight time to today together tomorrow tonight too top tough true trust try two under
   until up us very wait was wasn we welcome well were weren what whatever when where whether which
   while who whoever whole why will wins with without won wonder worth would wouldn wow yes yesterday
   yet you your zero`.split(/\s+/),
);

/** The first word of each sentence where it is no usual opener: taken for a name. */
const openersIn = (text: string): string[] =>
  text
    .split(/(?<=[.!?:…])\s+|\n+/)
    .map((sentence) => /^[^\p{L}]*(\p{Lu}\p{L}*)/u.exec(sentence)?.[1])
    .filter((word): word is string => word !== undefined && !OPENERS.has(word.toLowerCase()));

/** The words that begin with a capital anywhere but at a sentence's start. */
export function namesIn(text: string): string[] {
  const names: string[] = [];
  for (const sentence of text.split(/(?<=[.!?:…])\s+|\n+/)) {
    const words = sentence.split(/[\s–—/]+/);
    words.forEach((word, at) => {
      const bare = word.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').replace(/['’]s$/, '');
      if (at > 0 && /^\p{Lu}/u.test(bare)) names.push(bare);
    });
  }
  return names;
}

/** Capitals that are no name of anybody. */
const PLAIN_CAPITALS = new Set([
  'I',
  "I'm",
  "I'd",
  "I'll",
  "I've",
  'I’m',
  'I’d',
  'I’ll',
  'I’ve',
  'OK',
  'Agent',
  'FC',
]);

/** How much of the shorter text's three-letter pieces the longer one shares, 0 to 1. */
export function likeness(one: string, other: string): number {
  const pieces = (text: string): Set<string> => {
    const plain = text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
    const found = new Set<string>();
    for (let at = 0; at + 3 <= plain.length; at += 1) found.add(plain.slice(at, at + 3));
    return found;
  };
  const a = pieces(one);
  const b = pieces(other);
  const fewer = Math.min(a.size, b.size);
  if (fewer === 0) return 0;
  let shared = 0;
  for (const piece of a) if (b.has(piece)) shared += 1;
  return shared / fewer;
}

export const REPEATS_FROM = 0.75;

/** A model likes to wrap its line in quotes and to write Arabic letters in Persian. */
export function tidy(raw: string, language: CrewLanguage): string {
  let text = raw
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
  const wrapped = /^["“«'](.*)["”»']$/su.exec(text);
  if (wrapped !== null && !/["“”«»]/.test(wrapped[1]!)) text = wrapped[1]!.trim();
  return language === 'fa' ? text.replace(/ي/g, 'ی').replace(/ك/g, 'ک') : text;
}

export function checkWords(raw: string, given: WordsGiven): WordsVerdict {
  const text = tidy(raw, given.language);
  const no = (reason: WordsRefusal): WordsVerdict => ({ ok: false, reason });
  if (text.length < 2) return no('empty');
  if ([...text].length > given.max) return no('too_long');
  if (A_TOOL.test(text)) return no('speaks_as_a_tool');
  if (LINK.test(westernDigits(text))) return no('link_or_address');

  const persian = text.match(PERSIAN_LETTER)?.length ?? 0;
  const latin = text.match(LATIN_LETTER)?.length ?? 0;
  if (given.language === 'fa' ? persian <= latin : persian > 0) return no('wrong_language');

  if (BETTING.some((words) => words.test(text))) return no('betting');
  if (INSULT.some((words) => words.test(text))) return no('insult');
  if (A_LIFE.some((words) => words.test(text))) return no('claims_a_life');
  if (BEYOND.some((words) => words.test(text))) return no('beyond_our_facts');

  const figures = new Set(figuresIn(given.source));
  if (figuresIn(text).some((figure) => !figures.has(figure))) return no('figure_not_given');

  const known = new Set(
    given.source
      .split(/[^\p{L}'’]+/u)
      .filter((word) => word !== '')
      .map((word) => word.replace(/['’]s$/, '').toLowerCase()),
  );
  const unknown = [...openersIn(text), ...namesIn(text)].some(
    (name) =>
      !PLAIN_CAPITALS.has(name) &&
      name.split(/[^\p{L}'’]+/u).some((part) => part !== '' && !known.has(part.toLowerCase())),
  );
  if (unknown) return no('name_not_given');

  if (given.lately.some((earlier) => likeness(earlier, text) >= REPEATS_FROM))
    return no('repeats_itself');
  return { ok: true, text };
}
