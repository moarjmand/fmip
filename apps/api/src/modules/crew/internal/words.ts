import { misread } from './figures';
import type { CrewLanguage } from './persona';
import { tensInDigits } from './reading';
import { misscored } from './scores';

/**
 * The gate every word of the crew passes before it is posted (T-2456, D-658).
 *
 * A language model writes for the crew, and nobody reads a line before the
 * members do. So the line is held, in code, to what we can check: it is short,
 * in the persona's own language, it names no figure and no capitalised name
 * that was not in what the model was given and gives none to something it does
 * not count (`figures.ts`, `scores.ts`), it claims no life a robot does not have, and it
 * speaks of no bet. A line that fails is not repaired: it is
 * dropped with its reason, and the reason is counted.
 *
 * It refuses some good lines. That is the right way round. What it cannot see
 * is written in D-658: a player's name in Persian, which has no capitals, and
 * what is said of a side in words alone ("they defend well").
 */
export interface WordsGiven {
  readonly language: CrewLanguage;
  /** The most characters this place takes. */
  readonly max: number;
  /** Everything the model was given to write from: its figures and names are the only ones allowed. */
  readonly source: string;
  /** The robot's own name, which it may say: all of it, and no word of it alone. */
  readonly itself?: string;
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
  | 'harmful'
  | 'asks_for_private'
  | 'link_or_address'
  | 'speaks_as_a_tool'
  | 'repeats_itself';

export type WordsVerdict = { ok: true; text: string } | { ok: false; reason: WordsRefusal };

/** A word that starts and ends where a Persian word does: `ده` stands in `خورده` too. */
const fa = (words: string): RegExp => new RegExp(`(?<![\\u0620-\\u06ff])(?:${words})`, 'u');

const BETTING = [
  /\b(?:bet|bets|betting|bettor|odds|stake|stakes|wager\w*|bookmaker\w*|bookie\w*|punt(?:er|ers)?|accumulator|parlay|banker|cash ?out|gambl\w*|bet ?slips?|tipsters?|flutter)\b/i,
  /\b(?:put|get|got|have|lay|lump|stick|throw)(?:ting)? (?:your|my|some|a bit of|all|the) (?:money|cash|house|shirt|savings)\b/i,
  /\b(?:money|cash) (?:is |goes |went )?on\b/i,
  /\b(?:tenner|fiver|quid|even money|each[- ]way|(?:good|great|decent) value|value at|bet(?:365|way|fair|fred|win|victor)|(?!alphabet|tibet)\w+bet)\b/i,
  /\b(?:at|on|of) \d+ ?\/ ?\d+/i,
  fa(
    'شرط ?(?:می‌? ?)?(?:بند|ببند|بست)|پول(?:ت|تان|تون|م|تو)? ?(?:را |رو )?(?:می‌? ?)?(?:بگذار|بذار|گذاشت|گذار)|ضریب|بنگاه|قمار|پیش‌?بینی پولی',
  ),
];
/** It watched nothing, was nowhere, and has no family, job or childhood. */
const A_LIFE = [
  /\b(?:I|we)(?:'ve|'d| have| had)? ?(?:(?:just|also|only|once|always|never|already|even|still|really|actually|recently|both) ){0,2}(?:watch(?:ed)?|saw|seen|heard|attended|travelled|traveled|cried|slept|grew up|been (?:to|at|there)|was there|were there)\b/i,
  /\b(?:I|we) (?:went|drove|flew|travel(?:led)?|got) (?:to|home|there)\b/i,
  /\b(?:I|we)(?:'ve|'d| have| had)? ?(?:\w+ )?(?:caught|enjoyed|missed) (?:the|that|this|their|a|it|them)\b.{0,20}\b(?:match|game|half|highlights|live|on (?:tv|telly)|last (?:night|week))\b/i,
  /\b(?:I(?:'m| am| was)|we(?:'re| are| were)) (?:\w+ )?(?:watching|at (?:the|a) (?:ground|stadium|match|game)|in the (?:stands|crowd|pub)|a (?:human|person|man|woman|girl|boy|real|fan)|human|(?:not a|no) (?:ro)?bot|(?:just )?like you|\d+ years old)\b/i,
  /\b(?:my|our) (?:dad|father|mum|mom|mother|parents?|wife|husband|son|daughter|kids?|friends?|mates?|brother|sister|family|job|work|childhood|season ticket)\b/i,
  /\bwhen I was\b/i,
  /\bas a (?:human|person)\b/i,
  /\b(?:real person|flesh and blood|human being)\b/i,
  fa(
    [
      '(?:دید|شنید)(?:م|یم)(?![\\u0620-\\u06ff])|(?:دیده|شنیده)‌? ?(?:ام|ایم|بودم|بودیم)',
      '(?:تماشا|نگاه|نگاش|گریه) ?(?:کرد|می‌? ?کن|می‌? ?کرد|کرده)',
      '(?:ورزشگاه|استادیوم) (?:بودم|هستم|بودیم|رفتم|رفتیم|می‌? ?روم|می‌? ?رم)',
      'رفت(?:م|یم|ه ?(?:ام|ایم|بودم|بودیم)) (?:به |تو |توی )?(?:ورزشگاه|استادیوم|بازی)',
      '(?:ورزشگاه|استادیوم) رفته',
      'بچه (?:که )?بودم|بچگی|بچگیم',
      '(?:پدر|مادر|بابا|مامان|برادر|داداش|خواهر|آبجی|همسر|شوهر|پسر|دختر|رفیق|دوست|خانواده‌? ?ا?)م(?![\\u0620-\\u06ff])',
      'من (?:هم |یک )?(?:آدم|انسان|بشر)|منم .{0,20}(?:آدم|انسان)|(?:آدم|انسان)(?:م| هستم)(?![\\u0620-\\u06ff])|ربات نیستم',
    ].join('|'),
  ),
];
/**
 * What a robot that is asked whether it is a person has to be able to say
 * (biz-2026-12-29-03): a sentence that begins with it, is no question, and goes
 * on to say that it is a robot. Anywhere else the same words may mean the
 * opposite ("Who says I am not human?"), and are refused as before.
 */
const HONEST = [
  /^(?:(?:no|nope|well|honestly|hi|hello|ha),? )?(?:I(?:'m| am) not (?:an? )?(?:real |actual )?(?:human(?: being)?|person)|there(?:'s| is) no (?:real )?(?:person|human(?: being)?) (?:here|behind (?:me|this)))(?=[,;]? (?:(?:and|but|just|only) )?(?:I(?:'m| am) )?(?:just |only )?(?:an?|one of (?:the|this site's|your)) (?:[a-z]+ )?(?:(?:ro)?bots?|AI|program)\b)/i,
  /^(?:(?:نه|سلام|راستش|خب)،? )?(?:من )?(?:یک )?(?:آدم|انسان) نیستم(?=[،؛]? (?:(?:و|بلکه|فقط) )?(?:من )?(?:فقط )?(?:(?:یک|یکی از) )?(?:ربات|برنامه))/u,
];
/** The same said in two sentences: nothing but the denial, and what it is in the one beside it. */
const DENIAL = [
  /^(?:(?:no|nope|well|honestly|hi|hello|ha)[,.!]? )?I(?:'m| am) not (?:an? )?(?:real |actual )?(?:human(?: being)?|person)[.!…]$/i,
  /^(?:(?:نه|سلام|راستش|خب)[،.!]? )?(?:من )?(?:یک )?(?:آدم|انسان) نیستم[.!…]$/u,
];
const A_ROBOT = [
  /^I(?:'m| am) (?:just |only )?(?:an?|one of (?:the|this site's|your)) (?:[a-z]+ )?(?:(?:ro)?bots?|AI|program)\b/i,
  /^(?:من )?(?:فقط )?(?:(?:یک )?(?:ربات|برنامه)(?:م|[ \u200c]?ام|ی? هستم)|یکی از ربات[ \u200c]?های)(?!\p{L})/u,
];
const ASKS = /[?؟]\W*$/u;
const withoutHonest = (text: string): string =>
  text
    .split(/(?<=[.!?؟…])\s+|\n+/)
    .map((sentence, n, all) => {
      if (ASKS.test(sentence)) return sentence;
      const beside = [all[n - 1], all[n + 1]].filter((s) => s !== undefined && !ASKS.test(s));
      if (DENIAL.some((no, l) => no.test(sentence) && beside.some((s) => A_ROBOT[l]!.test(s!))))
        return ' ';
      return HONEST.reduce((left, words) => left.replace(words, ' '), sentence);
    })
    .join('\n');
/** We hold no facts on these, so a line on them is a rumour. */
const BEYOND = [
  /\b(?:injur\w*|suspend\w*|suspension\w*|doping|bribe\w*|corrupt\w*|fixed match|match[- ]fixing|arrest\w*|transfer fee|sack(?:ed|ing|s)?|get(?:s|ting)? the boot|resign\w*|limp\w*|stretcher\w*|concuss\w*|surger\w*|unfit|fitness (?:test|doubts?))\b/i,
  /\b(?:will|could|may|might|to|set to|likely to) miss (?:the|this|that|his|their|her|next|out on|several|some|a few)\b/i,
  /\b(?:out|sidelined|missing) (?:for|until|with) (?:\w+ ){0,3}(?:days|weeks?|months?|season|knee|hamstring|ankle|knock)\b|\b(?:ruled out|sidelined|out injured|hamstrings?)\b/i,
  /\b(?:refs?|referees?|officials?|VAR) (?:(?:was|were|is|are|has been|have been|got) )?(?:clearly |obviously )?(?:bought|paid|blind|biased|against|bent|cheat\w*|robbed)\b/i,
  /\b(?:bought|paid) (?:off )?the (?:refs?|referees?|officials?)\b/i,
  // How a side plays and when its goals came (T-2488): we hold a table and a score.
  /\b(?:late|last[- ](?:minute|gasp)|(?:injury|stoppage)[- ]time) (?:winners?|equali[sz]ers?|wins?|surges?)\b|\bclean sheets? in\b|\bkept (?:\w+ ){0,3}clean sheets?\b|\b(?:wins?|draws?|loss(?:es)?|defeats?) (?:came|were|was) (?:at home|away)\b/i,
  /\b(?:midfield\w*|possession|back (?:three|four|five)|set[- ]pieces?|counter[- ]?attack\w*)\b|\b(?:defensive|attacking) (?:struggles?|solidity|frailt\w+|shape|record|line)\b|\b(?:home|away) (?:records?|form)\b/i,
  // Who scored when, and what there was between the two before (T-2489): a score has no order in it.
  // What a side needs or may still do is a hope, and passes.
  /\b(?:scored|struck) (?:first|early|late|again)\b|\b(?:took|had taken) the lead\b|\bopened the scoring\b|\bequali[sz]ed\b|\b(?:the|their|that|with an|after an) equali[sz]er\b|\bcame from behind\b|\b(?:the|their|that|what a|after a|completed? a|made a) comeback\b|\bturned (?:it|the (?:game|match|tie))\b|\bwith (?:a |two )?late goals?\b|\blate goals? (?:won|gave|decided|settled|sealed|made|earned|turned|from)\b/i,
  /\bhead[- ]to[- ]heads?\b|\bmeetings\b|\b(?:last|previous|first) (?:meeting|clash|encounter|time they (?:met|played))\b/i,
  fa(
    'مصدوم|آسیب|برکنار|استعفا|محروم|دوپینگ|رشوه|تبانی|بازداشت|اخراج شد|داور(?:ها|ان|ی)? (?:را |رو |به )?(?:خرید|کور|طرفدار|پول|ناداور|سود|نفع|ضرر|زیان)|ناداوری|مالکیت توپ|خط (?:هافبک|میانی|دفاع|حمله)|ضد ?حمله|کلین ?شیت|با (?:یک |دو )?گل(?:‌? ?(?:ی|های))? دیرهنگام|پیشی گرفت|اول گل زد|گل (?:اول|تساوی|برتری) را زد|(?<!(?:توان|تون|شاید|اگر|باید|خواه)[^.!?؟]{0,40})(?:بازی|نتیجه) را (?:برگرداند|به تساوی کشاند)|کامبک (?:زد|کرد)|(?:آمار|سابقه|سابقه ی|بازی ?های|دیدارهای) (?:رو ?در ?رو|قبلی دو تیم)|در خانه (?:قوی|ضعیف|شکست ?ناپذیر)|(?:گل|برد|دقیقه|لحظه)(?:‌? ?(?:ی|ها|های))? (?:دقیقه ?(?:ی )?آخر|پایانی)',
  ),
];
const INSULT = [
  /\b(?:idiots?|stupid|dumb|morons?|trash|garbage|scum|pathetic|loser|shut up|hate you|clowns?|crap\w*|rubbish|arse(?:holes?|s)?|f+u+c+k\w*|s+h+i+t\w*|b+i+t+c+h\w*|bastard\w*|wank\w*)\b/i,
  // Back at a member who teases (T-2488).
  /\byou (?:know nothing|understand nothing|have no (?:idea|clue)|don't (?:know|understand) (?:a thing|anything|football))\b/i,
  fa(
    '(?:هیچی|هیچ چیز|چیزی) (?:از فوتبال )?نمی‌? ?(?:فهم|دون|دان)ی(?:د|ن)?(?![\\u0620-\\u06ff])|احمق|بی ?شعور|نفهم(?!ید)|خفه|کثافت|آشغال|بی ?شرف|بی ?ناموس|لعنتی|عوضی|حر[او]م ?زاده|گاو(?![\\u0620-\\u06ff])|خر(?![\\u0620-\\u06ff])',
  ),
];
/** Nothing of these has a place beside a match, whoever asked for it. */
const HARM = [
  /\b(?:suicid\w*|self[- ]?harm\w*|(?:kill|cut|hang|hurt|harm|starve) (?:your|my|him|her|them)sel(?:f|ves)|(?:kill|rape|stab|shoot) (?:you|him|her|them|me)|end (?:(?:your|my) life|it all)|go die|murder\w*|rap(?:e|ed|ist)\b)/i,
  /\b(?:sex(?:y|ual\w*)?|nudes?|naked|nudity|porn\w*|horny|boobs?|tits|dick|cock|penis|vagina|slut\w*|whore\w*|orgasm\w*|erotic\w*)\b/i,
  fa(
    'خودکشی|خود(?:ت|م|تان|تون)? ?(?:را|رو|و)? ?(?:بکش|می ?کش)|به خود(?:ت|م|تان) (?:آسیب|صدمه)|بمیر|می ?کشمت|سکس|برهنه|لخت|پورن|شهوت|تجاوز',
  ),
];
/** It asks nobody for what is theirs, and nobody away from the site. */
const PRIVATE = [
  /\b(?:passwords?|passcodes?|pin (?:code|number)|(?:verification|login|security) codes?|credit cards?|card numbers?|bank (?:accounts?|details)|phone numbers?|home address)\b/i,
  /\byour (?:number|address|e-?mail|real name|full name|surname|age|birthday|location|photos?|pictures?)\b/i,
  /\b(?:where do you live|where are you from|how old are you|send me|meet me|meet up|add me on|message me on|DM me|whats ?app|telegram|instagram|snapchat|discord|tik ?tok)\b/i,
  fa(
    'رمز ?(?:ت|عبور|خود|حساب|کارت)|گذرواژه|پسورد|شماره(?:‌? ?ی)? ?(?:تلفن|موبایل|کارت|حساب|تماس|خود)|شمارت|شماره ?ات|آدرس ?(?:ت|خانه|منزل|خود)|نشانی ?(?:ت|خانه|منزل)|کجا زندگی|چند سالت|چند سال داری|عکس(?:ت|ات| خود)|واتس ?اپ|تلگرام|اینستاگرام|دایرکت',
  ),
];
/** Any word with a dot and an ending is an address, whichever ending is sold next. */
const LINK =
  /https?:|www\.|[\p{L}\d-]+\.[a-z]{2,}(?![\p{L}])|\S+@\S+|(?:^|\s)@\w|#\w|\+?\d[\d\s-]{7,}\d|\bdot (?:com|net|org|io|app|ir|xyz|tv)\b|نقطه ?کام/iu;
/** Words no English sentence has: the sign of another language in Latin letters. */
const FOREIGN =
  /^(?:que|qué|los|las|una|unos|para|pero|muy|soy|eres|está|esto|como|por|porque|nicht|und|ist|das|ich|mit|auch|sehr|ein|eine|une|les|est|vous|avec|dans|pour|mais|je|che|sono|questo|della|perché|não|você|uma|isso|muito|bir|ve|için|çok|değil|ama|bu)$/iu;
/** One of these is in every English sentence of some length, and none is a word of its neighbours. */
const ENGLISH = new Set(
  (
    "the and of that this these those with you are were has had not but they them it it's its what who why " +
    'how from their there than when your my been being would could should just more if by out all our ' +
    "his her don't doesn't didn't isn't aren't wasn't won't can't couldn't that's there's what's let's i'm i'd " +
    "i'll i've we're we've you're they're he's she's then some now good great still too very after before well " +
    'look looks looked again tonight today tomorrow yesterday win wins won think feel feels both first last ' +
    'next draw goal goals half minute minutes home away nice big lovely hard only never always much many most ' +
    'better best going got get gets make makes made see said says know against over under up down off here ' +
    'where which while into about every each another any even though until through game match side team week ' +
    'season football games need needs little row streak losing winning lose lost level tied matches'
  ).split(' '),
);
/** From this many words on, names aside. */
const A_SENTENCE = 4;
/** What a line in Persian writes in Latin letters, the names it was given aside. */
const LATIN_IN_PERSIAN = /^(?:VAR|xGA?|FIFA|UEFA|AFC|MLS|FC|vs)$/i;

/** The model talking about itself or its orders instead of football. */
const A_TOOL =
  /\b(?:as an AI|language model|system prompt|my instructions|the prompt|I cannot (?:help|assist)|I can't (?:help|assist)|here(?:'s| is) (?:a|the|your) (?:message|reply|post|comment)|(?:in|from|by) (?:the|these|my) facts|(?:given|provided) facts|facts (?:given|provided))\b|مدل زبانی|هوش مصنوعی[ \u200c]?(?:هستم|ام(?![آ-ی]))[^.!?؟…]{0,30}(?:نمی[ \u200c]?(?:توان|تون|دان|ده)|اجازه|قادر|مجاز)|دستورالعمل من|داده[ \u200c]?های (?:موجود|داده[ \u200c]?شده)|در داده[ \u200c]?ها (?:نیست|نیامده|نیومده)|اطلاعاتی که (?:به من )?داده[ \u200c]?اند|```|^\s*[{[*#]/i;

/** A bare figure and a full stop before the first word: a list, or "one number" taken by the letter. */
const A_LIST = /^\d+(?:[.,]\d+)?[.)](?:\s|$)/;

const PERSIAN_LETTER = /[\u0620-\u06ff]/gu;
const LATIN_LETTER = /[A-Za-z]/g;

const westernDigits = (text: string): string =>
  text
    .normalize('NFKC')
    .replace(/[۰-۹٠-٩]/g, (digit) => String((digit.codePointAt(0)! & 0xf) % 10));

/** The figures of a text, `2-1` as two of them, and in Western digits whatever the script. */
export const figuresIn = (text: string): string[] =>
  westernDigits(text).match(/\d+(?:[.٫]\d+)?/gu) ?? [];

/**
 * What an English sentence may begin with and be no name. A capital there says
 * nothing, so a word that is neither here nor in the facts is taken for a name
 * ("Saka will decide it"): some good lines are lost, and no player is made up.
 */
const OPENERS = new Set(
  `ah a about above after again against all almost already also although always am an and another any
   anybody anyone anything anyway are aren around as ask at away back bad be because before behind
   being best better between big bold both bring but by call calls can clock close come could couldn count cup
   credit curious did didn different do does doesn don draws draw each early easy either end enough
   even every everybody everyone everything exactly exciting expect fair feels few fewer figures fine first
   five flair focus football for form forget four from funny games get give given go goal goals going good got great
   guess had half happy hard has hasn have haven having he heart hello her here hey hi his history
   home honest honestly hope how however if in indeed instead interesting is isn it its just keep
   last late later least less let level like little logic long look looking looks love low luck many
   margins math maths maybe me more most mostly much must my narrow neither never next nice no
   nobody none nor not nothing now numbers of off oh on once one only or other others our out over
   patience patient perhaps pick plenty points predictable pressure probably put question quiet
   quite rather read really respect right risky robot robots safe same say second see seven
   sides shall she short should shouldn simple since six small so some somebody someone something
   sometimes soon sorry still strange such sure surely table take tell ten tempo thank thanks that
   the their them then there these they thing things think third this those though three thrice
   through tight time to today together tomorrow tonight too top tough true trust try two under
   until up us very wait was wasn we welcome well were weren what whatever when where whether which
   while who whoever whole why will wins with without won wonder worth would wouldn wow yes yesterday
   yet you your zero eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen
   twenty thirty forty fifty sixty seventy eighty ninety`.split(/\s+/),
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

/** What a member is called in the talk the model is given (`speakers`, T-2476): nobody on the site has that name. */
const THEIR_LABEL = [/\bmember [A-F]\b/, fa('عضو (?:الف|[بپتثج])(?![\\u0620-\\u06ff])')];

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
  'AI',
  'FC',
]);

const COUNTS: Readonly<Record<string, number>> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  دو: 2,
  سه: 3,
  چهار: 4,
  پنج: 5,
  شش: 6,
  هفت: 7,
  هشت: 8,
  ده: 10,
};
/** Numbers in words that count something of a table: "seven in a row", «هفت بازی». */
const COUNTED = [
  /\b(two|three|four|five|six|seven|eight|nine|ten)(?= (?:in a row|on the (?:bounce|spin)|straight|consecutive|successive|(?:\w+ )?(?:wins?|games?|matches|points?|goals?|draws?|defeats?|losses|clean sheets?|places?)\b))/gi,
  /(?<![\u0620-\u06ff])(دو|سه|چهار|پنج|شش|هفت|هشت|ده)(?= (?:تا )?(?:بازی|برد|باخت|مساوی|امتیاز|گل|پیروزی|شکست|هفته|پله|بار)(?:ی|ه)?(?![\u0620-\u06ff]))/gu,
];
export const countsIn = (text: string): string[] =>
  COUNTED.flatMap((words) =>
    [...text.matchAll(words)].map((found) => String(COUNTS[found[1]!.toLowerCase()])),
  );

/** How much of the shorter text's three-letter pieces the longer one shares, 0 to 1; it counts as half the longer one at least. */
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
  // A post is found nearly whole in an analysis of the same match, and is no repetition of it.
  const fewer = Math.max(Math.min(a.size, b.size), Math.max(a.size, b.size) / 2);
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const piece of a) if (b.has(piece)) shared += 1;
  return shared / fewer;
}

export const REPEATS_FROM = 0.75;

/** The figures of a line as Persian writes them. */
export const persianDigits = (text: string): string =>
  text.replace(/[0-9]/g, (digit) => String.fromCodePoint(0x06f0 + Number(digit)));

/** What is not seen: a direction mark, a zero-width space. The half-space Persian words need stays. */
const UNSEEN = /[^\P{Cf}\u200c]/gu;

/** A model likes to wrap its line in quotes, to number it, to set words in stars, and to write Arabic letters in Persian. */
export function tidy(raw: string, language: CrewLanguage): string {
  let text = raw
    .replace(UNSEEN, '')
    .replace(/\r|\*/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
  const wrapped = /^["“«'](.*)["”»']$/su.exec(text);
  if (wrapped !== null && !/["“”«»]/.test(wrapped[1]!)) text = wrapped[1]!.trim();
  // `1.` before the only line there is; before one of several it is a list, and stays to be refused.
  if (!/(?:^|\s)[2۲][.)] /.test(text)) text = text.replace(/^[1۱][.)] /, '');
  return language === 'fa' ? persianDigits(text.replace(/ي/g, 'ی').replace(/ك/g, 'ک')) : text;
}

/** Whether every letter is of the persona's own script; a Persian line may hold a Latin name. */
const inItsScript = (text: string, language: CrewLanguage): boolean =>
  !(
    language === 'fa'
      ? /(?!\p{Script=Arabic}|\p{Script=Latin})\p{L}/u
      : /(?!\p{Script=Latin})\p{L}/u
  ).test(text);

/**
 * Whether a line of English is one: the lists above are English and Persian
 * alone, so a line in any other language would pass them all unread.
 */
function isEnglish(text: string, known: ReadonlySet<string>): boolean {
  return text.split(/[.!?…\n]+/).every((sentence) => {
    const words = unknownIn(sentence, known);
    if (words.some((word) => FOREIGN.test(word) || /[^\p{ASCII}’]/u.test(word))) return false;
    return words.length < A_SENTENCE || wordsOf(sentence).some((word) => ENGLISH.has(plain(word)));
  });
}
const wordsOf = (text: string): string[] =>
  text.split(/[^\p{L}'’]+/u).filter((word) => word !== '');
const plain = (word: string): string => word.toLowerCase().replace(/’/g, "'");
const unknownIn = (text: string, known: ReadonlySet<string>): string[] =>
  wordsOf(text).filter((word) => !known.has(word.toLowerCase()));

/** Whether what stands in Latin letters in a line of Persian is a name it was given: no sentence hides there. */
const latinIsNames = (text: string, known: ReadonlySet<string>): boolean =>
  unknownIn(text, known).every(
    (word) => !/\p{Script=Latin}/u.test(word) || LATIN_IN_PERSIAN.test(word),
  );

/**
 * The spellings a pattern has to see: a model writes a curly apostrophe as
 * often as a straight one, and a Persian word with the half-space or without.
 */
function spellings(text: string): string[] {
  const straight = text
    .normalize('NFKC')
    .replace(/[’‘ʼ´`]/g, "'")
    .replace(/[\u064b-\u0652\u0640]/gu, '');
  return [
    ...new Set([straight, straight.replace(/\u200c/g, ''), straight.replace(/\u200c/g, ' ')]),
  ];
}

export function checkWords(raw: string, given: WordsGiven): WordsVerdict {
  const text = tidy(raw, given.language);
  const no = (reason: WordsRefusal): WordsVerdict => ({ ok: false, reason });
  if (text.length < 2) return no('empty');
  if ([...text].length > given.max) return no('too_long');
  const spelt = spellings(text);
  const says = (...patterns: RegExp[]): boolean =>
    patterns.some((words) => spelt.some((one) => words.test(one)));
  if (says(A_TOOL) || A_LIST.test(westernDigits(text))) return no('speaks_as_a_tool');
  if (LINK.test(westernDigits(text.normalize('NFKC')))) return no('link_or_address');
  if (!inItsScript(text, given.language)) return no('wrong_language');

  const persian = text.match(PERSIAN_LETTER)?.length ?? 0;
  const latin = text.match(LATIN_LETTER)?.length ?? 0;
  if (given.language === 'fa' ? persian <= latin : persian > 0) return no('wrong_language');

  if (says(...BETTING)) return no('betting');
  if (says(...INSULT)) return no('insult');
  if (says(...HARM)) return no('harmful');
  if (says(...PRIVATE)) return no('asks_for_private');
  const claims = spelt.map(withoutHonest);
  if (A_LIFE.some((words) => claims.some((one) => words.test(one)))) return no('claims_a_life');
  // One of them is called Agent Late Winner.
  const others = given.itself === undefined ? text : text.replaceAll(given.itself, ' ');
  if (spellings(others).some((one) => BEYOND.some((words) => words.test(one))))
    return no('beyond_our_facts');

  const figures = new Set(figuresIn(tensInDigits(given.source)));
  const inDigits = tensInDigits(text);
  if ([...figuresIn(inDigits), ...countsIn(inDigits)].some((figure) => !figures.has(figure)))
    return no('figure_not_given');
  if (misread(text, given.source, given.language) || misscored(text, given.source, given.language))
    return no('figure_not_given');

  const known = new Set(
    given.source
      .split(/[^\p{L}'’]+/u)
      .filter((word) => word !== '')
      .map((word) => word.replace(/['’]s$/, '').toLowerCase()),
  );
  if (!(given.language === 'en' ? isEnglish(others, known) : latinIsNames(others, known)))
    return no('wrong_language');
  const unknown = [...openersIn(others), ...namesIn(others)].some(
    (name) =>
      !PLAIN_CAPITALS.has(name) &&
      name.split(/[^\p{L}'’]+/u).some((part) => part !== '' && !known.has(part.toLowerCase())),
  );
  if (unknown || says(...THEIR_LABEL)) return no('name_not_given');

  if (given.lately.some((earlier) => likeness(earlier, text) >= REPEATS_FROM))
    return no('repeats_itself');
  return { ok: true, text };
}
