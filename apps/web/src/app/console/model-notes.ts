import type { ConsoleModelInputKey } from '@fmip/contracts';
import { CONSOLE_T, type ConsoleT, type Words } from '@/lib/console-lang';

/**
 * What each forecast-model version is made of, in Persian (T-1729, D-355;
 * every version, T-1752, D-371): the console's model page reads the figures
 * from the API and the make-up from here, written from the version files in
 * `apps/model/fmip_model/model/{published,candidates,retired}/`, the baseline
 * in `version.py` and the decisions named beside each line. A version that
 * is not listed here is shown with its name and figures and the sentence
 * that its make-up is not written yet, never with another version's (rule
 * 3); `model-notes.spec.ts` fails when a version file has no entry. What was
 * tested and left out is not here: that is the lab's ledger, from the
 * snapshot.
 */

/** Every version that ever existed, oldest first: the order of the matrix's columns. */
export const VERSION_ORDER = [
  '0.1.0',
  '0.2.0',
  '0.3.0',
  '0.4.0',
  '0.5.0',
  '0.6.0',
  '0.7.0',
  '0.8.0',
  '0.9.0',
] as const;
export type VersionNumber = (typeof VERSION_ORDER)[number];

export const MODEL_NAME = 'dixon-coles-elo';
export const versionId = (number: VersionNumber): string => `${MODEL_NAME}@${number}`;
export const versionNumber = (id: string): string => id.slice(id.indexOf('@') + 1);

/**
 * What became of a version, by the decisions: on the site at some time, in
 * shadow with stored forecasts, in shadow for hours and replaced before it
 * stored one, or never shipped at all.
 */
export type VersionFate = 'published' | 'shadow' | 'shadow_unstored' | 'never_shipped';

export interface ModelVersionNote {
  number: VersionNumber;
  fate: VersionFate;
  /** The decision that published it, put it in shadow, or refused it. */
  decision: string;
  /** What it changed from the version before it, in one sentence. */
  delta: Words;
  /** A version that went through shadow: the rule its promotion is (or was) judged by. */
  rule?: 'D-336' | 'D-139';
  /** The version it was made from, where that is not the one before it. */
  base?: VersionNumber;
  /** The version its promotion was judged against. */
  against?: VersionNumber;
  /** The paired matches its one look needs, where its decision says other than 300. */
  needed?: number;
  /**
   * What was decided of it, closed and dated (T-2275). A version still being
   * judged says `none`; its verdict then comes from the ledger's judgements
   * (`model-reading.ts`), and is written here when it is closed.
   */
  verdict: {
    result: 'passed' | 'refused' | 'none';
    /** On what, and what came of it, in a sentence. */
    words: Words;
    on: string | null;
    matches: number | null;
  };
}

const REPLACED_EARLY: ModelVersionNote['verdict'] = {
  result: 'none',
  words: {
    fa: 'حکمی نگرفت: پیش از آنکه پیش‌بینی‌ای ذخیره کند، نسخه‌ی بعد جایش را گرفت.',
    en: 'Got no verdict: before it stored a forecast, the next version took its place.',
  },
  on: null,
  matches: null,
};

export const MODEL_VERSIONS: Record<VersionNumber, ModelVersionNote> = {
  '0.1.0': {
    number: '0.1.0',
    fate: 'published',
    decision: 'D-029',
    delta: {
      fa: 'نخستین نسخه: یک وزن زمانی و یک مهار برای همه‌ی لیگ‌ها، پنجره‌ی ۴۰۰ روزه و پیشین Club Elo.',
      en: 'The first version: one time weight and one shrinkage for all leagues, a 400-day window and a Club Elo prior.',
    },
    verdict: {
      result: 'none',
      words: {
        fa: 'نخستین نسخه بود و پیش از آن چیزی نبود؛ 0.6.0 جایش را گرفت (D-191).',
        en: 'It was the first version, with nothing before it; 0.6.0 took its place (D-191).',
      },
      on: null,
      matches: null,
    },
  },
  '0.2.0': {
    number: '0.2.0',
    fate: 'shadow_unstored',
    decision: 'D-082',
    delta: {
      fa: 'وزن زمانی و مهار جدا برای هر لیگ (دور اول تنظیم) و پنجره‌ی ۱۱۰۰ روزه.',
      en: 'A separate time weight and shrinkage for each league (first round of tuning) and a 1,100-day window.',
    },
    verdict: REPLACED_EARLY,
  },
  '0.3.0': {
    number: '0.3.0',
    fate: 'shadow_unstored',
    decision: 'D-082',
    delta: {
      fa: 'دور دوم تنظیم: حافظه‌ی بلندتر و مهار سنگین‌تر برای بیشتر لیگ‌ها.',
      en: 'Second round of tuning: longer memory and heavier shrinkage for most leagues.',
    },
    verdict: REPLACED_EARLY,
  },
  '0.4.0': {
    number: '0.4.0',
    fate: 'shadow_unstored',
    decision: 'D-085',
    delta: {
      fa: 'برازش میان‌لیگی برای جام‌ها و مسابقه‌های قاره‌ای افزوده شد.',
      en: 'A cross-league fit for cups and continental matches was added.',
    },
    verdict: REPLACED_EARLY,
  },
  '0.5.0': {
    number: '0.5.0',
    fate: 'shadow',
    decision: 'D-111',
    delta: {
      fa: 'پیشین Elo از Club Elo به Elo خود سکو عوض شد.',
      en: 'The Elo prior changed from Club Elo to the platform’s own Elo.',
    },
    verdict: {
      result: 'passed',
      words: {
        fa: 'معیار آزمایشگاه را گذراند، ولی هرگز روی سایت نرفت؛ 0.6.0 جایش را گرفت.',
        en: 'It met the lab’s bar, but never went on the site; 0.6.0 took its place.',
      },
      on: '2026-09-29',
      matches: 3724,
    },
  },
  '0.6.0': {
    number: '0.6.0',
    fate: 'published',
    decision: 'D-191',
    delta: {
      fa: 'فقط وزن زمانی و مهار ویژه‌ی لیگ برتر خلیج فارس؛ بقیه همان 0.5.0.',
      en: 'Only a time weight and shrinkage specific to the Persian Gulf Pro League; the rest is the same as 0.5.0.',
    },
    verdict: {
      result: 'passed',
      words: {
        fa: 'با شواهد آزمایشگاه روی یازده لیگ اصلی منتشر شد، پیش از ۳۰۰ مسابقه‌ی خودش: استثنایی ثبت‌شده.',
        en: 'Published on lab evidence from the eleven main leagues, before 300 matches of its own: a recorded exception.',
      },
      on: '2026-10-09',
      matches: 3724,
    },
  },
  '0.7.0': {
    number: '0.7.0',
    fate: 'published',
    decision: 'D-410',
    delta: {
      fa: 'یازده لیگ تازه: یونان، سوئیس، دانمارک، آمریکا، برزیل، آرژانتین، چک، کرواسی، صربستان، عربستان و امارات. ثابت‌های 0.6.0 عوض نشد؛ ولی برازش میان‌لیگی هر نسخه مسابقه‌های همه‌ی لیگ‌های همان نسخه را می‌خواند، پس پیش‌بینی جام‌ها هم می‌تواند فرق کند.',
      en: 'Eleven new leagues: Greece, Switzerland, Denmark, the United States, Brazil, Argentina, Czechia, Croatia, Serbia, Saudi Arabia and the UAE. The constants of 0.6.0 did not change; but each version’s cross-league fit reads the matches of all that version’s leagues, so the cup forecasts can differ too.',
    },
    rule: 'D-336',
    against: '0.6.0',
    verdict: {
      result: 'passed',
      words: {
        fa: 'هر دو شرط برقرار بود: روی ۴۹۶ مسابقه‌ی مشترک بدتر از 0.6.0 نبود، و روی ۱۶۸ مسابقه‌ی لیگ‌های تازه از حدس یک‌سوم بهتر بود.',
        en: 'Both conditions were met: over 496 shared matches it was no worse than 0.6.0, and over 168 matches of the new leagues it was better than the one-third guess.',
      },
      on: '2026-11-09',
      matches: 496,
    },
  },
  '0.8.0': {
    number: '0.8.0',
    fate: 'never_shipped',
    decision: 'D-329',
    delta: {
      fa: 'همان 0.7.0 با وزن زمانی و مهار تازه برای نُه لیگ؛ روی فصل کنارگذاشته از معیار رد نشد و هرگز به shadow نرفت.',
      en: 'The same as 0.7.0 with a new time weight and shrinkage for nine leagues; on the held-out season it did not meet the bar and never went to shadow.',
    },
    verdict: {
      result: 'refused',
      words: {
        fa: 'در آزمایشگاه روی فصل کنارگذاشته سنجیده شد و معیار را نگذراند.',
        en: 'Scored in the lab on the held-out season; it did not meet the bar.',
      },
      on: '2026-10-31',
      matches: 3819,
    },
  },
  '0.9.0': {
    number: '0.9.0',
    fate: 'shadow',
    decision: 'D-450',
    delta: {
      fa: 'همان 0.7.0 با یک گام تنظیم سه احتمال: دما و جمله‌ی مساوی، یک بار روی کارنامه‌ی مسابقه‌های 2026-10-10 تا 2026-11-17 برازش و به نیمه کاهش داده شد؛ تیم برتر کمی بالاتر، مساوی کمی پایین‌تر.',
      en: 'The same as 0.7.0 with one step that adjusts the three probabilities: a temperature and a draw term, fitted once on the record of the matches from 2026-10-10 to 2026-11-17 and cut to half; the favourite a little higher, the draw a little lower.',
    },
    rule: 'D-139',
    base: '0.7.0',
    against: '0.7.0',
    needed: 1000,
    verdict: {
      result: 'refused',
      words: {
        fa: 'معیار را نگذراند: برآوردش کمی بدتر از 0.7.0 بود (بازه صفر را در بر می‌گیرد) و در ۲ از ۳ رقابت بدتر بود.',
        en: 'Did not meet the bar: its estimate was slightly worse than 0.7.0 (the interval includes zero) and it was worse in 2 of 3 competitions.',
      },
      on: '2026-12-21',
      matches: 1027,
    },
  },
};

/** A version the API lists nothing of; one it lists is said by `placeWords` (`model-reading.ts`). */
export const FATE_WORDS: Record<VersionFate, Words> = {
  published: { fa: 'زمانی روی سایت', en: 'On the site at one time' },
  shadow: { fa: 'فقط در shadow', en: 'Only in shadow' },
  shadow_unstored: { fa: 'shadow؛ پیش‌بینی‌ای ذخیره نکرد', en: 'In shadow; stored no forecast' },
  never_shipped: { fa: 'فقط در آزمایشگاه؛ رد شد', en: 'Only in the lab; rejected' },
};

/** From which version an element is in the model, and from which it is not any more. */
interface Span {
  from: VersionNumber;
  /** The first version without it. */
  until?: VersionNumber;
  /** Versions that name it and got nothing from it. */
  silent?: VersionNumber[];
}

export type Use = 'used' | 'not' | 'silent';

const index = (number: string): number => VERSION_ORDER.indexOf(number as VersionNumber);

/** Whether a version has an element; a version this file does not know has none to show. */
export function hasElement(span: Span, number: string): Use {
  const at = index(number);
  if (at < 0 || at < index(span.from)) return 'not';
  if (span.until !== undefined && at >= index(span.until)) return 'not';
  return span.silent?.includes(number as VersionNumber) === true ? 'silent' : 'used';
}

/**
 * Whether `number` is the first of `shown` (oldest first) to have the
 * element, when an older shown version did not: what the picture marks "+".
 */
export function isNewIn(span: Span, number: string, shown: readonly string[]): boolean {
  const having = shown.filter((v) => hasElement(span, v) !== 'not');
  return having[0] === number && shown[0] !== number;
}

export interface PipelineInput extends Span {
  /** The store's count for it, when the API counts one. */
  input: ConsoleModelInputKey | null;
  title: Words;
  source: Words;
  /** Said in place of a count where there is none to give. */
  plain?: Words;
}

export const PIPELINE_INPUTS: PipelineInput[] = [
  {
    input: 'results',
    from: '0.1.0',
    title: { fa: 'نتیجه‌ی مسابقه‌های لیگ‌ها', en: 'League match results' },
    source: {
      fa: 'انبار آموزش: football-data و داده‌ی خود سکو',
      en: 'Training store: football-data and the platform’s data',
    },
  },
  {
    input: null,
    from: '0.7.0',
    title: { fa: 'نتیجه‌ی یازده لیگ تازه', en: 'Eleven new leagues’ results' },
    source: {
      fa: 'همان انبار؛ فقط نسخه‌ای که این لیگ‌ها را نام برده می‌خواند',
      en: 'The same store; read only by a version that names these leagues',
    },
    plain: { fa: 'در شمار بالا آمده است', en: 'Included in the count above' },
  },
  {
    input: 'own_elo',
    from: '0.5.0',
    title: { fa: 'رتبه‌ی Elo خود سکو', en: 'Platform’s own Elo rating' },
    source: {
      fa: 'هر شب از همه‌ی نتیجه‌های انبار حساب می‌شود (D-111)',
      en: 'Computed every night from all the store’s results (D-111)',
    },
  },
  {
    input: null,
    from: '0.1.0',
    until: '0.5.0',
    silent: ['0.1.0', '0.2.0', '0.3.0', '0.4.0'],
    title: { fa: 'رتبه‌ی Club Elo', en: 'Club Elo rating' },
    source: {
      fa: 'منبع بیرونی؛ از ۳ مهر ساکت شد و کنار رفت (D-162)',
      en: 'External; silent since 25 September, dropped (D-162)',
    },
    plain: {
      fa: 'بازنشسته؛ بیشتر برازش‌های 0.1.0 بدون آن بود',
      en: 'Retired; most fits of 0.1.0 were without it',
    },
  },
  {
    input: 'cross_league',
    from: '0.4.0',
    title: { fa: 'مسابقه‌های جام و قاره‌ای', en: 'Cup and continental matches' },
    source: {
      fa: 'همان انبار، برای مسابقه‌ی دو تیم از دو لیگ',
      en: 'The same store, for two teams of two leagues',
    },
  },
];

export interface PipelineStep extends Span {
  title: Words;
  detail: Words;
}

export const PIPELINE_STEPS: PipelineStep[] = [
  {
    from: '0.1.0',
    title: { fa: 'برازش حمله و دفاع هر تیم', en: 'Each team’s attack and defence fit' },
    detail: {
      fa: 'از گل‌های زده و خورده در پنجره‌ی نتیجه‌ها؛ مسابقه‌ی تازه‌تر وزن بیشتری دارد',
      en: 'From goals scored and conceded in the results window; a newer match weighs more',
    },
  },
  {
    from: '0.2.0',
    title: { fa: 'وزن زمانی و مهار، جدا برای هر لیگ', en: 'Time weight and shrinkage, per league' },
    detail: {
      fa: 'نیمه‌عمر از ۱۰۷ تا حدود ۱۴۰۰ روز؛ در 0.7.0 ده لیگ، از جمله چمپیونشیپ، هنوز مقدار پیش‌فرض ۱۰۷ روز را دارند. پنجره‌ی ۱۱۰۰ روزه',
      en: 'Half-life from 107 to about 1,400 days; in 0.7.0 ten leagues, the Championship among them, still have the default of 107 days. 1,100-day window',
    },
  },
  {
    from: '0.6.0',
    title: { fa: 'ثابت‌های لیگ برتر خلیج فارس', en: 'Persian Gulf Pro League constants' },
    detail: {
      fa: 'وزن زمانی و مهار ویژه‌ی این لیگ (D-190)',
      en: 'Its own time weight and shrinkage (D-190)',
    },
  },
  {
    from: '0.1.0',
    silent: ['0.1.0', '0.2.0', '0.3.0', '0.4.0'],
    title: { fa: 'پیشین Elo', en: 'Elo prior' },
    detail: {
      fa: 'قدرت تیمِ کم‌مسابقه را به سمت جایگاهش می‌کشد؛ وزن ۰٫۵. فقط در لیگ‌ها؛ برازش جام‌ها آن را ندارد. تا 0.4.0 از Club Elo، که بیشتر وقت‌ها ساکت بود',
      en: 'Pulls the strength of a team with few matches toward its standing; weight 0.5. Leagues only, not the cup fit. Up to 0.4.0 from Club Elo, silent most of the time',
    },
  },
  {
    from: '0.1.0',
    title: { fa: 'اصلاح نتیجه‌های کم‌گل', en: 'Low-score correction' },
    detail: {
      fa: 'احتمال ۰–۰، ۱–۰، ۰–۱ و ۱–۱ با یک عدد برازش‌شده اصلاح می‌شود',
      en: 'Probabilities of 0–0, 1–0, 0–1 and 1–1, corrected by one fitted number',
    },
  },
  {
    from: '0.4.0',
    title: { fa: 'برازش میان‌لیگی برای جام‌ها', en: 'Cross-league fit for cups' },
    detail: {
      fa: 'قدرت باشگاه = قدرت لیگش + قدرت خودش، روی یک مقیاس (D-085)',
      en: 'Club strength = its league’s strength + its own, on one scale (D-085)',
    },
  },
  {
    from: '0.1.0',
    title: { fa: 'جدول پواسون تا ۱۰ گل', en: 'Poisson table up to 10 goals' },
    detail: {
      fa: 'از میانگین گل هر طرف، احتمال هر نتیجه و جمع آن‌ها',
      en: 'From each side’s mean goals: every score’s probability, and their sums',
    },
  },
  {
    from: '0.9.0',
    title: { fa: 'تنظیم سه احتمال', en: 'Adjusting the three probabilities' },
    detail: {
      fa: 'دما ۱٫۰۴ و جمله‌ی مساوی −۰٫۱۲، ثابت و نیمه‌قدرت (D-450)؛ گل مورد انتظار همان جدول. فقط در 0.9.0، که رد شد و روی سایت نیست',
      en: 'Temperature 1.04, draw term −0.12, fixed and half strength (D-450); expected goals stay the table’s. Only in 0.9.0, which was rejected and is not on the site',
    },
  },
];

export const PIPELINE_OUTPUTS: { title: Words; detail: Words }[] = [
  {
    title: { fa: 'سه احتمال', en: 'Three probabilities' },
    detail: {
      fa: 'برد میزبان، مساوی، برد میهمان؛ جمعشان دقیقاً یک',
      en: 'Home win, draw, away win; they add up to exactly one',
    },
  },
  {
    title: { fa: 'محتمل‌ترین نتیجه‌ها', en: 'Most likely scores' },
    detail: {
      fa: 'پنج نتیجه‌ی دقیق با احتمال هر کدام',
      en: 'Five exact scores, each with its probability',
    },
  },
  {
    title: { fa: 'وضعیت داده', en: 'Data status' },
    detail: {
      fa: '«کامل» فقط وقتی Elo به‌کار رفته و هر دو تیم ۱۵ مسابقه دارند؛ وگرنه «محدود»',
      en: '“Full” only when Elo was used and both teams have 15 matches; otherwise “limited”',
    },
  },
  {
    title: { fa: 'ذخیره، بدون تغییر', en: 'Stored, never changed' },
    detail: {
      fa: 'هر پیش‌بینی با ورودی‌ها، نسخه و زمان محاسبه‌اش می‌ماند؛ نسخه‌ی تازه کنارش می‌نشیند',
      en: 'Each forecast stays with its inputs, version and time computed; a new version sits beside it',
    },
  },
  {
    title: { fa: 'سنجش پس از بازی', en: 'Scoring after the match' },
    detail: {
      fa: 'آخرین پیش‌بینی پیش از سوت آغاز با نتیجه سنجیده می‌شود؛ پس از شروع شمرده نمی‌شود',
      en: 'The last forecast before kick-off is scored on the result; after kick-off none is counted',
    },
  },
];

/** Data the store holds and no version reads: tested in the lab, left out. */
export const PIPELINE_OUTSIDE: {
  input: ConsoleModelInputKey;
  title: Words;
  detail: Words;
  /** It reaches every version, and none has a weight for it. */
  silent?: boolean;
}[] = [
  {
    input: 'expected_goals',
    title: { fa: 'گل مورد انتظار (xG)', en: 'Expected goals (xG)' },
    detail: {
      fa: 'آزموده شد و بیرون ماند؛ یک آزمون رو به جلو برای ۱۵ دی (۵ ژانویه‌ی ۲۰۲۷) نوشته شده است (D-334)',
      en: 'Tested and left out; one forward test is scheduled for 5 January 2027 (D-334)',
    },
  },
  {
    input: 'lineups',
    title: { fa: 'ترکیب اصلی', en: 'Starting line-up' },
    detail: {
      fa: 'به مدل می‌رسد، ولی اثری ندارد: هیچ نسخه‌ای ضریبی برایش ندارد',
      en: 'Reaches the model but has no effect: no version has a weight for it',
    },
    silent: true,
  },
  {
    input: 'absences',
    title: { fa: 'غایب‌ها', en: 'Absences' },
    detail: { fa: 'آزموده شد و بیرون ماند', en: 'Tested and left out' },
  },
];

/** One row of the make-up matrix: a mark per version, or words where a mark cannot say it. */
export interface MatrixRow {
  title: Words;
  technical: string;
  span: Span;
  /** Words in place of the mark, by the version they start at. */
  values?: Partial<Record<VersionNumber, Words>>;
  /** Read by no version: drawn apart. */
  outside?: boolean;
}

export const MODEL_MATRIX: MatrixRow[] = [
  {
    title: { fa: 'نتیجه‌ی مسابقه‌ها', en: 'Match results' },
    technical: 'match results',
    span: { from: '0.1.0' },
  },
  {
    title: { fa: 'پنجره‌ی نتیجه‌ها', en: 'Results window' },
    technical: 'history_days',
    span: { from: '0.1.0' },
    values: {
      '0.1.0': { fa: '۴۰۰ روز', en: '400 days' },
      '0.2.0': { fa: '۱۱۰۰ روز', en: '1,100 days' },
    },
  },
  {
    title: { fa: 'وزن زمانی و مهار', en: 'Time weight and shrinkage' },
    technical: 'xi, ridge',
    span: { from: '0.1.0' },
    values: {
      '0.1.0': { fa: 'یکی برای همه', en: 'One for all' },
      '0.2.0': { fa: 'هر لیگ، دور اول', en: 'Per league, round one' },
      '0.3.0': { fa: 'هر لیگ، دور دوم', en: 'Per league, round two' },
      '0.6.0': { fa: 'و لیگ ایران', en: 'plus the Iranian league' },
      '0.7.0': { fa: 'و دو لیگ تازه', en: 'plus two new leagues' },
      '0.8.0': { fa: 'و نُه لیگ دیگر', en: 'plus nine other leagues' },
    },
  },
  {
    title: { fa: 'پیشین Elo', en: 'Elo prior' },
    technical: 'elo_prior',
    span: { from: '0.1.0' },
    values: {
      '0.1.0': { fa: 'Club Elo، بیشتر ساکت', en: 'Club Elo, mostly silent' },
      '0.5.0': { fa: 'Elo خود سکو', en: 'Platform’s own Elo' },
    },
  },
  {
    title: { fa: 'برازش میان‌لیگی برای جام‌ها', en: 'Cross-league fit for cups' },
    technical: 'cross_league',
    span: { from: '0.4.0' },
  },
  {
    title: { fa: 'شمار لیگ‌ها و بخش‌ها', en: 'Number of leagues and divisions' },
    technical: 'divisions',
    span: { from: '0.1.0' },
    values: {
      '0.1.0': { fa: '۱۲', en: '12' },
      '0.4.0': { fa: '۱۳ با جام‌ها', en: '13 with cups' },
      '0.7.0': { fa: '۲۴', en: '24' },
    },
  },
  {
    title: { fa: 'اصلاح کم‌گل و جدول پواسون', en: 'Low-score correction and Poisson table' },
    technical: 'rho, Poisson',
    span: { from: '0.1.0' },
  },
  {
    title: { fa: 'تنظیم سه احتمال', en: 'Adjusting the three probabilities' },
    technical: 'calibration',
    span: { from: '0.9.0' },
    values: {
      '0.9.0': { fa: 'دما و مساوی، نیمه‌قدرت', en: 'Temperature and draw, half strength' },
    },
  },
  {
    title: { fa: 'ترکیب اصلی', en: 'Starting line-up' },
    technical: 'xi_strength',
    span: { from: '0.1.0', silent: [...VERSION_ORDER] },
    outside: true,
  },
  {
    title: {
      fa: 'گل مورد انتظار، غایب‌ها، استراحت و دیگر عامل‌ها',
      en: 'Expected goals, absences, rest and other factors',
    },
    technical: 'tested inputs',
    span: { from: '0.8.0', until: '0.8.0' },
    outside: true,
  },
];

/** The version a version was made from: the one before it, unless its note says otherwise. */
const baseOf = (number: VersionNumber): VersionNumber | undefined =>
  MODEL_VERSIONS[number].base ?? VERSION_ORDER[index(number) - 1];

/** A row's words for a version: its own, else those of the version it was made from. */
function rowWords(row: MatrixRow, number: VersionNumber): Words | null {
  const own = row.values?.[number];
  if (own !== undefined) return own;
  const base = baseOf(number);
  return base === undefined ? null : rowWords(row, base);
}

/**
 * What a matrix cell says for one version: words, or a mark; and whether it
 * changed there, against the version it was made from (T-2275), which is not
 * always the column beside it. Where the two differ, a cell that only carries
 * its base's words names the base instead.
 */
export function matrixCell(
  row: MatrixRow,
  number: VersionNumber,
  t: ConsoleT = CONSOLE_T.fa,
): { use: Use; words: string | null; changed: boolean } {
  const use = hasElement(row.span, number);
  const base = baseOf(number);
  if (row.values !== undefined && use !== 'not') {
    const words = rowWords(row, number);
    const changed = base !== undefined && row.values[number] !== undefined;
    const beside = VERSION_ORDER[index(number) - 1];
    const apart =
      !changed &&
      base !== undefined &&
      beside !== undefined &&
      rowWords(row, beside)?.fa !== words?.fa;
    return {
      use,
      words: apart ? t(`همان ${base}`, `Same as ${base}`) : words === null ? null : t(words),
      changed,
    };
  }
  return {
    use,
    words: null,
    changed: base !== undefined && use !== hasElement(row.span, base),
  };
}
