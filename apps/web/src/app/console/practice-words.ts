import type {
  PracticeAnswer,
  PracticeDials,
  PracticeEdition,
  PracticeLineName,
  PracticeRunRow,
} from '@fmip/contracts';
import { PRACTICE_DIAL_FULL, PRACTICE_DIAL_MAX, PRACTICE_STRENGTH } from '@fmip/contracts/console';
import { type ConsoleT, type Words, plural } from '@/lib/console-lang';

/** The words of the practice page of the forecast model (T-2504, D-662). */

export const PRACTICE_PATH = '/practice';
export const PRACTICE_TITLE: Words = { fa: 'تمرین مدل پیش‌بینی', en: 'Forecast model practice' };
/** Where the five places stand on that page. */
export const PRACTICE_PLACES_ID = 'practice-places';

export const PRACTICE_GROUPS = ['results', 'play', 'side', 'calendar'] as const;
export type PracticeGroup = (typeof PRACTICE_GROUPS)[number];
export const GROUP_WORDS: Record<PracticeGroup, Words> = {
  results: { fa: 'قدرت و نتیجه', en: 'Strength and results' },
  play: { fa: 'بازی تیم', en: 'How they play' },
  side: { fa: 'ترکیب و باشگاه', en: 'The side and the club' },
  calendar: { fa: 'تقویم', en: 'Calendar' },
};

export interface FamilyWords {
  name: Words;
  /** What it is, never which way it pulls: that is what the machine learns. */
  says: Words;
  group: PracticeGroup;
  /** It added something beside team strength when all were measured once (families.md 1.4). */
  spoke?: true;
}

/** In the order of what each added beside team strength. */
export const FAMILY_WORDS: Record<string, FamilyWords> = {
  strength: {
    name: { fa: 'قدرت تیم', en: 'Team strength' },
    says: {
      fa: 'امتیازی که با هر نتیجه‌ی لیگ بالا و پایین می‌رود و بردن تیم قوی‌تر آن را بیشتر بالا می‌برد.',
      en: 'A score that moves with every league result, more for beating a stronger side.',
    },
    group: 'results',
    spoke: true,
  },
  shots: {
    name: { fa: 'شوت', en: 'Shots' },
    says: {
      fa: 'تیم در ۱۰ بازی آخر چند شوت در چارچوب و بیرون از چارچوب بیشتر از حریف‌هایش زده است.',
      en: 'How many more shots, on and off target, than their opponents in the last 10 matches.',
    },
    group: 'play',
    spoke: true,
  },
  chances: {
    name: { fa: 'موقعیت‌سازی', en: 'Chances created' },
    says: {
      fa: 'پاس‌هایی که به شوت رسیده‌اند و دریبل‌های موفق، در برابر حریف‌ها، در ۱۰ بازی آخر.',
      en: 'Passes that led to a shot and dribbles won, against their opponents, in the last 10 matches.',
    },
    group: 'play',
    spoke: true,
  },
  corners: {
    name: { fa: 'کرنر و آفساید', en: 'Corners and offsides' },
    says: {
      fa: 'تیم در ۱۰ بازی آخر چند کرنر و آفساید بیشتر از حریف‌هایش داشته است.',
      en: 'How many more corners and offsides than their opponents in the last 10 matches.',
    },
    group: 'play',
    spoke: true,
  },
  possession: {
    name: { fa: 'مالکیت و پاس', en: 'Possession and passing' },
    says: {
      fa: 'چند درصد از توپ دست تیم بوده و چند درصد پاس‌هایش درست رسیده است، در ۱۰ بازی آخر.',
      en: 'The share of the ball they had and of their passes that arrived, in the last 10 matches.',
    },
    group: 'play',
    spoke: true,
  },
  ratings: {
    name: { fa: 'نمره‌ی بازیکن‌ها', en: 'Player ratings' },
    says: {
      fa: 'میانگین نمره‌ای که شرکت داده به بازیکن‌های تیم در ۱۰ بازی آخر داده است.',
      en: 'The mean rating the data company gave their players in the last 10 matches.',
    },
    group: 'play',
    spoke: true,
  },
  table: {
    name: { fa: 'امتیاز در جدول', en: 'League points' },
    says: {
      fa: 'تیم در این فصل در هر بازی به طور میانگین چند امتیاز گرفته است.',
      en: 'Points a match in this season’s table.',
    },
    group: 'results',
    spoke: true,
  },
  venue: {
    name: { fa: 'خانه و بیرون', en: 'Home and away record' },
    says: {
      fa: 'میزبان در خانه و مهمان بیرون از خانه چطور نتیجه گرفته‌اند، و آیا بازی در زمین همیشگی میزبان است.',
      en: 'How the home side does at home and the visitors away, and whether it is the usual ground.',
    },
    group: 'results',
    spoke: true,
  },
  goals: {
    name: { fa: 'تفاضل گل', en: 'Goal difference' },
    says: {
      fa: 'گل زده منهای گل خورده در ۱۰ بازی آخر.',
      en: 'Goals scored less goals conceded in the last 10 matches.',
    },
    group: 'results',
    spoke: true,
  },
  regulars: {
    name: { fa: 'غایب‌های بازی قبل', en: 'Absent last time' },
    says: {
      fa: 'چند نفر از بازیکن‌های ثابت در بازی قبل اصلاً در فهرست نبودند یا کارت قرمز گرفتند.',
      en: 'How many regulars were not in the last squad at all, or were sent off.',
    },
    group: 'side',
    spoke: true,
  },
  halftime: {
    name: { fa: 'نتیجه‌ی نیمه‌ی اول', en: 'First halves' },
    says: {
      fa: 'تفاضل گل نیمه‌ی اول در ۱۰ بازی آخر.',
      en: 'Goal difference at half-time in the last 10 matches.',
    },
    group: 'results',
  },
  duels: {
    name: { fa: 'نبردها', en: 'Duels' },
    says: {
      fa: 'چند درصد نبردهای تن‌به‌تن را برده و چند بار توپ را پس گرفته است، در ۱۰ بازی آخر.',
      en: 'The share of duels they won and how often they won the ball back, in the last 10 matches.',
    },
    group: 'play',
  },
  tempo: {
    name: { fa: 'پرگل یا کم‌گل', en: 'Goals in their matches' },
    says: {
      fa: 'بازی‌های این دو تیم از میانگین لیگشان پرگل‌تر است یا کم‌گل‌تر.',
      en: 'Whether the two sides’ matches have more or fewer goals than their league’s.',
    },
    group: 'results',
  },
  transfers: {
    name: { fa: 'نقل‌وانتقال', en: 'Transfers' },
    says: {
      fa: 'چند بازیکن در چهار ماه گذشته به تیم آمده و چند بازیکن رفته‌اند.',
      en: 'How many players came and went in the last four months.',
    },
    group: 'side',
  },
  cards: {
    name: { fa: 'کارت و خطا', en: 'Cards and fouls' },
    says: {
      fa: 'کارت زرد، کارت قرمز و خطای تیم در ۱۰ بازی آخر.',
      en: 'Yellow cards, red cards and fouls in the last 10 matches.',
    },
    group: 'play',
  },
  h2h: {
    name: { fa: 'رودررو', en: 'Head to head' },
    says: {
      fa: 'نتیجه‌ی ۶ بازی آخر همین دو تیم با هم.',
      en: 'The last 6 matches between the two sides.',
    },
    group: 'results',
  },
  form: {
    name: { fa: 'فرم ۵ بازی آخر', en: 'Form' },
    says: {
      fa: 'میانگین امتیاز تیم در ۵ بازی آخر لیگ.',
      en: 'Points a match in the last 5 league matches.',
    },
    group: 'results',
  },
  age: {
    name: { fa: 'سن ترکیب', en: 'Age of the side' },
    says: {
      fa: 'میانگین سن ترکیب اصلی در ۵ بازی آخر.',
      en: 'The mean age of the starting eleven in the last 5 matches.',
    },
    group: 'side',
  },
  promoted: {
    name: { fa: 'تیم تازه‌وارد', en: 'New to the league' },
    says: {
      fa: 'تیم فصل قبل در این لیگ نبوده است.',
      en: 'The side was not in this league last season.',
    },
    group: 'side',
  },
  stability: {
    name: { fa: 'ثبات ترکیب', en: 'Settled side' },
    says: {
      fa: 'ترکیب و سیستم تیم در بازی‌های اخیر چقدر عوض شده است.',
      en: 'How much the eleven and the formation changed in recent matches.',
    },
    group: 'side',
  },
  coach: {
    name: { fa: 'سرمربی تازه', en: 'New coach' },
    says: {
      fa: 'سرمربی تیم در چند بازی اخیر عوض شده است.',
      en: 'The coach changed within the last few matches.',
    },
    group: 'side',
  },
  rest: {
    name: { fa: 'روزهای استراحت', en: 'Rest' },
    says: {
      fa: 'چند روز از بازی قبلی هر تیم گذشته است، با حساب جام‌ها.',
      en: 'Days since each side’s last match, cups counted.',
    },
    group: 'calendar',
  },
  load: {
    name: { fa: 'فشردگی بازی‌ها', en: 'Match load' },
    says: {
      fa: 'تیم در ۱۴ روز و ۳۰ روز گذشته چند بازی داشته است، با حساب جام‌ها.',
      en: 'Matches in the last 14 and 30 days, cups counted.',
    },
    group: 'calendar',
  },
};

export const familyName = (key: string, t: ConsoleT): string => t.or(FAMILY_WORDS[key]?.name, key);

/** The sample's four ready settings: each only moves the dials. */
export const READY: { key: string; words: Words; dial: (family: string) => number }[] = [
  {
    key: 'strength',
    words: { fa: 'فقط قدرت تیم', en: 'Strength alone' },
    dial: (family) => (family === PRACTICE_STRENGTH ? PRACTICE_DIAL_FULL : 0),
  },
  {
    key: 'machine',
    words: { fa: 'تنظیم ماشین', en: 'The machine’s setting' },
    dial: () => PRACTICE_DIAL_FULL,
  },
  {
    key: 'common',
    words: { fa: 'حس رایج', en: 'Common belief' },
    dial: (family) =>
      ['form', 'h2h', 'rest'].includes(family)
        ? PRACTICE_DIAL_MAX
        : family === 'shots'
          ? 50
          : PRACTICE_DIAL_FULL,
  },
  {
    key: 'most',
    words: { fa: 'همه جز قدرت تیم: ۱۵۰', en: 'All but strength: 150' },
    dial: (family) => (family === PRACTICE_STRENGTH ? PRACTICE_DIAL_FULL : PRACTICE_DIAL_MAX),
  },
];
export const readyDials = (key: string, families: readonly string[]): PracticeDials => {
  const ready = READY.find((one) => one.key === key)!;
  return Object.fromEntries(families.map((family) => [family, ready.dial(family)]));
};
export const sameDials = (a: PracticeDials, b: PracticeDials): boolean =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.keys(a).every((key) => a[key] === b[key]);

export const ANSWER_WORDS: Record<PracticeAnswer, { words: Words; tone: string; sign: string }> = {
  better: { words: { fa: 'بهتر', en: 'Better' }, tone: 'text-model', sign: '▲' },
  worse: { words: { fa: 'بدتر', en: 'Worse' }, tone: 'text-danger', sign: '▼' },
  no_difference: {
    words: { fa: 'فرقی دیده نشد', en: 'No difference seen' },
    tone: 'text-fg',
    sign: '＝',
  },
  too_few: {
    words: { fa: 'بازی‌ها برای جواب کم است', en: 'Too few matches for an answer' },
    tone: 'text-fg',
    sign: '–',
  },
};

export const LINE_WORDS: Record<PracticeLineName, { name: Words; says: Words }> = {
  usual_rates: {
    name: { fa: '«هیچ نمی‌دانیم»', en: 'Knowing nothing' },
    says: {
      fa: 'برای همه‌ی بازی‌های یک لیگ همان سهم همیشگی برد، مساوی و باخت.',
      en: 'The league’s usual shares of wins, draws and losses for every match.',
    },
  },
  strength: {
    name: { fa: 'فقط قدرت تیم', en: 'Strength alone' },
    says: { fa: 'خطی که هر اجرا با آن سنجیده می‌شود.', en: 'The line every run is held to.' },
  },
  machine: {
    name: { fa: 'تنظیم ماشین', en: 'The machine’s setting' },
    says: { fa: 'همه‌ی درجه‌ها روی ۱۰۰.', en: 'Every dial at 100.' },
  },
  prices: {
    name: { fa: 'قیمت بازار', en: 'Bookmakers’ prices' },
    says: {
      fa: 'فقط برای مقایسه و فقط روی بازی‌هایی که قیمت دارند؛ هیچ‌وقت داده‌ی مدل نیست.',
      en: 'For comparison only, on just the matches that have one; never given to a model.',
    },
  },
  site_method: {
    name: { fa: 'روش مدل سایت', en: 'The site model’s method' },
    says: {
      fa: 'همان روش سایت، روی همین بازی‌های گذشته.',
      en: 'The site’s method over the same past matches.',
    },
  },
  published: {
    name: { fa: 'پیش‌بینی منتشرشده‌ی سایت', en: 'The site’s published forecast' },
    says: {
      fa: 'آنچه سایت پیش از بازی گفته بود، روی بازی‌هایی که پیش‌بینی داشتند.',
      en: 'What the site had said before a match, on those it had a forecast of.',
    },
  },
};

/**
 * '2025-H1' is a half-year of the Gregorian calendar. Persian names it by its
 * own months, as the console's other dates: 1 January and 1 July are 11 Dey and
 * 10 Tir, a day either way.
 */
export function periodWords(period: string, t: ConsoleT): string {
  const [year = '', half] = period.split('-');
  return half === 'H1'
    ? t(
        `دی ${t.digits(String(Number(year) - 622))} تا تیر ${t.digits(String(Number(year) - 621))}`,
        `Jan to Jun ${year}`,
      )
    : t(`تیر تا دی ${t.digits(String(Number(year) - 621))}`, `Jul to Dec ${year}`);
}

/** A gain in points, with its sign in front in both directions: «‎+۴٫۵». */
export function pointsOf(gain: number, t: ConsoleT): string {
  const digits = { minimumFractionDigits: 1, maximumFractionDigits: 1 };
  const size = Math.round(Math.abs(gain) * 10) / 10;
  return `\u200e${size === 0 ? '' : gain > 0 ? '+' : '−'}${t.n(size, digits)}`;
}

/** Log loss as the typical chance given to what happened: 0.98 is «۳۷٫۵٪». */
export const chanceOf = (loss: number, t: ConsoleT): string =>
  t.percent(Math.exp(-loss) * 100, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** What the factor on everything a run said tells: 0.91 is nine percent too sure. */
export function confidenceWords(factor: number, t: ConsoleT): string {
  const off = Math.round(Math.abs(1 - factor) * 100);
  if (off < 2)
    return t(
      'درصدهای این تنظیم به‌اندازه قاطع بودند.',
      'The chances this setting gave were about as bold as they should be.',
    );
  return factor < 1
    ? t(
        `درصدهای این تنظیم حدود ${t.percent(off)} بیش از اندازه قاطع بودند.`,
        `The chances this setting gave were about ${t.percent(off)} too bold.`,
      )
    : t(
        `درصدهای این تنظیم حدود ${t.percent(off)} کمتر از اندازه قاطع بودند.`,
        `The chances this setting gave were about ${t.percent(off)} too careful.`,
      );
}

export const matchesWords = (matches: number, t: ConsoleT): string =>
  t(`${t.n(matches)} بازی`, plural(matches, 'match', 'matches'));

/** The database keeps a setting's keys in its own order; people read strength first. */
export function inOrder(keys: readonly string[]): string[] {
  const known = Object.keys(FAMILY_WORDS);
  return [...keys].sort((a, b) => known.indexOf(a) - known.indexOf(b));
}

/** How many times its error a gain must be, at a run's own number. */
export const barWords = (bar: number, t: ConsoleT): string =>
  t.n(bar, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** A setting as a run is called in a list: what stands apart from most of it. */
export function dialsWords(dials: PracticeDials, t: ConsoleT): string {
  const entries = inOrder(Object.keys(dials)).map((key) => [key, dials[key]!] as const);
  const on = entries.filter(([, dial]) => dial !== 0);
  const off = entries.filter(([, dial]) => dial === 0);
  const said = (some: typeof entries): string =>
    some.map(([key, dial]) => `${familyName(key, t)} ${t.n(dial)}`).join(t.comma);
  if (on.length <= 5) return said(on);
  const often = (dial: number): number => on.filter(([, other]) => other === dial).length;
  const usual = on.reduce(
    (most, [, dial]) => (often(dial) > often(most) ? dial : most),
    PRACTICE_DIAL_FULL,
  );
  const moved = on.filter(([, dial]) => dial !== usual);
  const parts: string[] = [];
  if (moved.length > 0) parts.push(said(moved));
  if (off.length > 0) {
    const names = off.map(([key]) => familyName(key, t)).join(t.comma);
    parts.push(t(`بدون ${names}`, `without ${names}`));
  }
  const all = t.n(usual);
  parts.push(
    parts.length === 0 ? t(`همه ${all}`, `all at ${all}`) : t(`بقیه ${all}`, `the rest at ${all}`),
  );
  return parts.join(t('؛ ', '; '));
}

const REFUSALS: [string, Words][] = [
  [
    'There is no table of past matches yet.',
    {
      fa: 'هنوز جدول بازی‌های گذشته ساخته نشده است.',
      en: 'The table of past matches is not made yet.',
    },
  ],
  [
    'This is the machine’s own setting: it is on the page and is not a run.',
    {
      fa: 'این همان تنظیم ماشین است؛ خودش خط مقایسه است و اجرا نمی‌خواهد.',
      en: 'This is the machine’s own setting: it is a line of comparison, not a run.',
    },
  ],
  [
    'This is team strength alone: it is on the page and is not a run.',
    {
      fa: 'این همان «فقط قدرت تیم» است؛ خودش خط مقایسه است و اجرا نمی‌خواهد.',
      en: 'This is team strength alone: it is a line of comparison, not a run.',
    },
  ],
  [
    'This choice has the matches of less than two weeks: no error can be told from them.',
    {
      fa: 'این انتخاب بازی‌های کمتر از دو هفته را دارد و از آن چیزی نمی‌شود فهمید.',
      en: 'This choice has the matches of less than two weeks, which tell nothing.',
    },
  ],
  [
    'That is the most runs an hour allows.',
    {
      fa: 'به سقف ۶۰ اجرا در یک ساعت رسیده‌اید؛ ساعت بعد دوباره امتحان کنید. درجه‌ها می‌مانند.',
      en: 'That is the most runs an hour allows. Try again next hour; your dials stay.',
    },
  ],
  [
    'A note is one line, with no hidden',
    {
      fa: 'یادداشت نویسه‌ی پنهان دارد؛ آن را پاک کنید و دوباره بنویسید.',
      en: 'The note has a hidden character. Clear it and type it again.',
    },
  ],
  [
    'A note holds no e-mail address.',
    {
      fa: 'یادداشت نباید نشانی ایمیل داشته باشد، چون برای همیشه می‌ماند.',
      en: 'A note holds no e-mail address, since it is kept for good.',
    },
  ],
  [
    'A note is',
    {
      fa: 'یادداشت باید یک خط، تا ۲۰۰ نویسه باشد.',
      en: 'A note is one line of up to 200 characters.',
    },
  ],
  [
    'This run is of an older table.',
    {
      fa: 'این اجرا روی داده‌ی قدیمی‌تر است؛ روی داده‌ی تازه دوباره اجرایش کنید و آن را قفل کنید.',
      en: 'This run is of older data. Run it again on the newest, and freeze that.',
    },
  ],
  [
    'Only a run on every league and half-year can be frozen',
    {
      fa: 'فقط اجرا روی همه‌ی لیگ‌ها و نیمه‌سال‌ها قفل می‌شود.',
      en: 'Only a run on every league and half-year can be frozen.',
    },
  ],
  [
    'This setting is already frozen.',
    { fa: 'این تنظیم همین حالا قفل است.', en: 'This setting is frozen already.' },
  ],
  [
    'The five places are taken.',
    {
      fa: 'هر پنج جا پر است؛ اول یکی را متوقف کنید.',
      en: 'The five places are taken. Stop one first.',
    },
  ],
  [
    'This setting has already ended.',
    { fa: 'این تنظیم پیش از این تمام شده است.', en: 'This setting has ended already.' },
  ],
  [
    'That is the most settings an hour may be frozen.',
    {
      fa: 'به سقف قفل کردن در یک ساعت رسیده‌اید؛ ساعت بعد دوباره امتحان کنید.',
      en: 'That is the most settings an hour may be frozen. Try again next hour.',
    },
  ],
  [
    'A name is one line, with no hidden',
    {
      fa: 'نام نویسه‌ی پنهان دارد؛ آن را پاک کنید و دوباره بنویسید.',
      en: 'The name has a hidden character. Clear it and type it again.',
    },
  ],
  [
    'A name holds no e-mail address.',
    {
      fa: 'نام نباید نشانی ایمیل داشته باشد، چون برای همیشه می‌ماند.',
      en: 'A name holds no e-mail address, since it is kept for good.',
    },
  ],
  [
    'A name is',
    { fa: 'نام باید یک خط، تا ۶۰ نویسه باشد.', en: 'A name is one line of up to 60 characters.' },
  ],
  ['Why, in', { fa: 'دلیل را در ۳ تا ۳۰۰ نویسه بنویسید.', en: 'Say why, in 3 to 300 characters.' }],
  [
    'A reason has no hidden',
    {
      fa: 'دلیل نویسه‌ی پنهان دارد؛ آن را پاک کنید و دوباره بنویسید.',
      en: 'The reason has a hidden character. Clear it and type it again.',
    },
  ],
  [
    'A reason holds no e-mail address.',
    {
      fa: 'دلیل نباید نشانی ایمیل داشته باشد، چون برای همیشه می‌ماند.',
      en: 'A reason holds no e-mail address, since it is kept for good.',
    },
  ],
  ['No such run here.', { fa: 'این اجرا پیدا نشد.', en: 'There is no such run.' }],
  ['No such setting here.', { fa: 'این تنظیم پیدا نشد.', en: 'There is no such setting.' }],
  [
    'Sign in to the console.',
    { fa: 'از کنسول خارج شده‌اید؛ دوباره وارد شوید.', en: 'You are signed out; sign in again.' },
  ],
];
/** Why a run was not made, or undefined when the console has other words for it. */
export const refusalOf = (message: string | undefined, t: ConsoleT): string | undefined => {
  const known = REFUSALS.find(([start]) => message?.startsWith(start) === true);
  return known === undefined ? undefined : t(known[1]);
};

/** Runs set side by side at once: a column each still fits beside the names. */
export const PRACTICE_COMPARE_MAX = 4;

/** Which matches a run is of, in a few words. */
export function partWords(
  run: Pick<PracticeRunRow, 'competitions' | 'periods' | 'edition'>,
  edition: PracticeEdition | null,
  t: ConsoleT,
): string {
  const leagues =
    run.competitions === null
      ? t('همه‌ی لیگ‌ها', 'all leagues')
      : t(`${t.n(run.competitions.length)} لیگ`, plural(run.competitions.length, 'league'));
  const halves =
    run.periods === null
      ? ''
      : t.comma + t(`${t.n(run.periods.length)} نیمه‌سال`, plural(run.periods.length, 'half-year'));
  const table =
    edition !== null && edition.number !== run.edition
      ? t.comma + t(`داده‌ی نسخه‌ی ${t.n(run.edition)}`, `data version ${t.n(run.edition)}`)
      : '';
  return `${leagues}${halves}${table}`;
}

/** Why these runs cannot be set side by side, or null when they can. */
export function comparable(
  runs: readonly Pick<PracticeRunRow, 'edition' | 'competitions' | 'periods'>[],
  t: ConsoleT,
): string | null {
  const [first, ...rest] = runs;
  if (first === undefined) return null;
  if (rest.some((run) => run.edition !== first.edition))
    return t(
      'این اجراها روی یک نسخه از داده نیستند، پس عددهایشان کنار هم معنا ندارد.',
      'These runs are not of one version of the data, so their figures mean nothing side by side.',
    );
  const part = (run: (typeof runs)[number]): string =>
    JSON.stringify([run.competitions, run.periods].map((one) => one && [...one].sort()));
  return rest.some((run) => part(run) !== part(first))
    ? t(
        'این اجراها روی یک دسته بازی نیستند، پس عددهایشان کنار هم معنا ندارد.',
        'These runs are not of the same matches, so their figures mean nothing side by side.',
      )
    : null;
}
