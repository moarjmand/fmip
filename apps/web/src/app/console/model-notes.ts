import type { ConsoleModelInputKey } from '@fmip/contracts';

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
  delta: string;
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
    words: string;
    on: string | null;
    matches: number | null;
  };
}

const REPLACED_EARLY: ModelVersionNote['verdict'] = {
  result: 'none',
  words: 'حکمی نگرفت: پیش از آنکه پیش‌بینی‌ای ذخیره کند، نسخه‌ی بعد جایش را گرفت.',
  on: null,
  matches: null,
};

export const MODEL_VERSIONS: Record<VersionNumber, ModelVersionNote> = {
  '0.1.0': {
    number: '0.1.0',
    fate: 'published',
    decision: 'D-029',
    delta:
      'نخستین نسخه: یک وزن زمانی و یک مهار برای همه‌ی لیگ‌ها، پنجره‌ی ۴۰۰ روزه و پیشین Club Elo.',
    verdict: {
      result: 'none',
      words: 'نخستین نسخه بود و پیش از آن چیزی نبود؛ 0.6.0 جایش را گرفت (D-191).',
      on: null,
      matches: null,
    },
  },
  '0.2.0': {
    number: '0.2.0',
    fate: 'shadow_unstored',
    decision: 'D-082',
    delta: 'وزن زمانی و مهار جدا برای هر لیگ (دور اول تنظیم) و پنجره‌ی ۱۱۰۰ روزه.',
    verdict: REPLACED_EARLY,
  },
  '0.3.0': {
    number: '0.3.0',
    fate: 'shadow_unstored',
    decision: 'D-082',
    delta: 'دور دوم تنظیم: حافظه‌ی بلندتر و مهار سنگین‌تر برای بیشتر لیگ‌ها.',
    verdict: REPLACED_EARLY,
  },
  '0.4.0': {
    number: '0.4.0',
    fate: 'shadow_unstored',
    decision: 'D-085',
    delta: 'برازش میان‌لیگی برای جام‌ها و مسابقه‌های قاره‌ای افزوده شد.',
    verdict: REPLACED_EARLY,
  },
  '0.5.0': {
    number: '0.5.0',
    fate: 'shadow',
    decision: 'D-111',
    delta: 'پیشین Elo از Club Elo به Elo خود سکو عوض شد.',
    verdict: {
      result: 'passed',
      words: 'معیار آزمایشگاه را گذراند، ولی هرگز روی سایت نرفت؛ 0.6.0 جایش را گرفت.',
      on: '2026-09-29',
      matches: 3724,
    },
  },
  '0.6.0': {
    number: '0.6.0',
    fate: 'published',
    decision: 'D-191',
    delta: 'فقط وزن زمانی و مهار ویژه‌ی لیگ برتر خلیج فارس؛ بقیه همان 0.5.0.',
    verdict: {
      result: 'passed',
      words:
        'با شواهد آزمایشگاه روی یازده لیگ اصلی منتشر شد، پیش از ۳۰۰ مسابقه‌ی خودش: استثنایی ثبت‌شده.',
      on: '2026-10-09',
      matches: 3724,
    },
  },
  '0.7.0': {
    number: '0.7.0',
    fate: 'published',
    decision: 'D-410',
    delta:
      'یازده لیگ تازه: یونان، سوئیس، دانمارک، آمریکا، برزیل، آرژانتین، چک، کرواسی، صربستان، عربستان و امارات. ثابت‌های 0.6.0 عوض نشد؛ ولی برازش میان‌لیگی هر نسخه مسابقه‌های همه‌ی لیگ‌های همان نسخه را می‌خواند، پس پیش‌بینی جام‌ها هم می‌تواند فرق کند.',
    rule: 'D-336',
    against: '0.6.0',
    verdict: {
      result: 'passed',
      words:
        'هر دو شرط برقرار بود: روی ۴۹۶ مسابقه‌ی مشترک بدتر از 0.6.0 نبود، و روی ۱۶۸ مسابقه‌ی لیگ‌های تازه از حدس یک‌سوم بهتر بود.',
      on: '2026-11-09',
      matches: 496,
    },
  },
  '0.8.0': {
    number: '0.8.0',
    fate: 'never_shipped',
    decision: 'D-329',
    delta:
      'همان 0.7.0 با وزن زمانی و مهار تازه برای نُه لیگ؛ روی فصل کنارگذاشته از معیار رد نشد و هرگز به shadow نرفت.',
    verdict: {
      result: 'refused',
      words: 'در آزمایشگاه روی فصل کنارگذاشته سنجیده شد و معیار را نگذراند.',
      on: '2026-10-31',
      matches: 3819,
    },
  },
  '0.9.0': {
    number: '0.9.0',
    fate: 'shadow',
    decision: 'D-450',
    delta:
      'همان 0.7.0 با یک گام تنظیم سه احتمال: دما و جمله‌ی مساوی، یک بار روی کارنامه‌ی مسابقه‌های 2026-10-10 تا 2026-11-17 برازش و به نیمه کاهش داده شد؛ تیم برتر کمی بالاتر، مساوی کمی پایین‌تر.',
    rule: 'D-139',
    base: '0.7.0',
    against: '0.7.0',
    needed: 1000,
    verdict: {
      result: 'refused',
      words:
        'معیار را نگذراند: برآوردش کمی بدتر از 0.7.0 بود (بازه صفر را در بر می‌گیرد) و در ۲ از ۳ رقابت بدتر بود.',
      on: '2026-12-21',
      matches: 1027,
    },
  },
};

/** A version the API lists nothing of; one it lists is said by `placeWords` (`model-reading.ts`). */
export const FATE_WORDS: Record<VersionFate, string> = {
  published: 'زمانی روی سایت',
  shadow: 'فقط در shadow',
  shadow_unstored: 'shadow؛ پیش‌بینی‌ای ذخیره نکرد',
  never_shipped: 'فقط در آزمایشگاه؛ رد شد',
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
  title: string;
  source: string;
  /** Said in place of a count where there is none to give. */
  plain?: string;
}

export const PIPELINE_INPUTS: PipelineInput[] = [
  {
    input: 'results',
    from: '0.1.0',
    title: 'نتیجه‌ی مسابقه‌های لیگ‌ها',
    source: 'انبار آموزش: football-data و داده‌ی خود سکو',
  },
  {
    input: null,
    from: '0.7.0',
    title: 'نتیجه‌ی یازده لیگ تازه',
    source: 'همان انبار؛ فقط نسخه‌ای که این لیگ‌ها را نام برده می‌خواند',
    plain: 'در شمار بالا آمده است',
  },
  {
    input: 'own_elo',
    from: '0.5.0',
    title: 'رتبه‌ی Elo خود سکو',
    source: 'هر شب از همه‌ی نتیجه‌های انبار حساب می‌شود (D-111)',
  },
  {
    input: null,
    from: '0.1.0',
    until: '0.5.0',
    silent: ['0.1.0', '0.2.0', '0.3.0', '0.4.0'],
    title: 'رتبه‌ی Club Elo',
    source: 'منبع بیرونی؛ از ۳ مهر ساکت شد و کنار رفت (D-162)',
    plain: 'بازنشسته؛ بیشتر برازش‌های 0.1.0 بدون آن بود',
  },
  {
    input: 'cross_league',
    from: '0.4.0',
    title: 'مسابقه‌های جام و قاره‌ای',
    source: 'همان انبار، برای مسابقه‌ی دو تیم از دو لیگ',
  },
];

export interface PipelineStep extends Span {
  title: string;
  detail: string;
}

export const PIPELINE_STEPS: PipelineStep[] = [
  {
    from: '0.1.0',
    title: 'برازش حمله و دفاع هر تیم',
    detail: 'از گل‌های زده و خورده در پنجره‌ی نتیجه‌ها؛ مسابقه‌ی تازه‌تر وزن بیشتری دارد',
  },
  {
    from: '0.2.0',
    title: 'وزن زمانی و مهار، جدا برای هر لیگ',
    detail:
      'نیمه‌عمر از ۱۰۷ تا حدود ۱۴۰۰ روز؛ در 0.7.0 ده لیگ، از جمله چمپیونشیپ، هنوز مقدار پیش‌فرض ۱۰۷ روز را دارند. پنجره‌ی ۱۱۰۰ روزه',
  },
  {
    from: '0.6.0',
    title: 'ثابت‌های لیگ برتر خلیج فارس',
    detail: 'وزن زمانی و مهار ویژه‌ی این لیگ (D-190)',
  },
  {
    from: '0.1.0',
    silent: ['0.1.0', '0.2.0', '0.3.0', '0.4.0'],
    title: 'پیشین Elo',
    detail:
      'قدرت تیمِ کم‌مسابقه را به سمت جایگاهش می‌کشد؛ وزن ۰٫۵. فقط در لیگ‌ها؛ برازش جام‌ها آن را ندارد. تا 0.4.0 از Club Elo، که بیشتر وقت‌ها ساکت بود',
  },
  {
    from: '0.1.0',
    title: 'اصلاح نتیجه‌های کم‌گل',
    detail: 'احتمال ۰–۰، ۱–۰، ۰–۱ و ۱–۱ با یک عدد برازش‌شده اصلاح می‌شود',
  },
  {
    from: '0.4.0',
    title: 'برازش میان‌لیگی برای جام‌ها',
    detail: 'قدرت باشگاه = قدرت لیگش + قدرت خودش، روی یک مقیاس (D-085)',
  },
  {
    from: '0.1.0',
    title: 'جدول پواسون تا ۱۰ گل',
    detail: 'از میانگین گل هر طرف، احتمال هر نتیجه و جمع آن‌ها',
  },
  {
    from: '0.9.0',
    title: 'تنظیم سه احتمال',
    detail:
      'دما ۱٫۰۴ و جمله‌ی مساوی −۰٫۱۲، ثابت و نیمه‌قدرت (D-450)؛ گل مورد انتظار همان جدول. فقط در 0.9.0، که رد شد و روی سایت نیست',
  },
];

export const PIPELINE_OUTPUTS: { title: string; detail: string }[] = [
  { title: 'سه احتمال', detail: 'برد میزبان، مساوی، برد میهمان؛ جمعشان دقیقاً یک' },
  { title: 'محتمل‌ترین نتیجه‌ها', detail: 'پنج نتیجه‌ی دقیق با احتمال هر کدام' },
  {
    title: 'وضعیت داده',
    detail: '«کامل» فقط وقتی Elo به‌کار رفته و هر دو تیم ۱۵ مسابقه دارند؛ وگرنه «محدود»',
  },
  {
    title: 'ذخیره، بدون تغییر',
    detail: 'هر پیش‌بینی با ورودی‌ها، نسخه و زمان محاسبه‌اش می‌ماند؛ نسخه‌ی تازه کنارش می‌نشیند',
  },
  {
    title: 'سنجش پس از بازی',
    detail: 'آخرین پیش‌بینی پیش از سوت آغاز با نتیجه سنجیده می‌شود؛ پس از شروع شمرده نمی‌شود',
  },
];

/** Data the store holds and no version reads: tested in the lab, left out. */
export const PIPELINE_OUTSIDE: {
  input: ConsoleModelInputKey;
  title: string;
  detail: string;
  /** It reaches every version, and none has a weight for it. */
  silent?: boolean;
}[] = [
  {
    input: 'expected_goals',
    title: 'گل مورد انتظار (xG)',
    detail:
      'آزموده شد و بیرون ماند؛ یک آزمون رو به جلو برای ۱۵ دی (۵ ژانویه‌ی ۲۰۲۷) نوشته شده است (D-334)',
  },
  {
    input: 'lineups',
    title: 'ترکیب اصلی',
    detail: 'به مدل می‌رسد، ولی اثری ندارد: هیچ نسخه‌ای ضریبی برایش ندارد',
    silent: true,
  },
  { input: 'absences', title: 'غایب‌ها', detail: 'آزموده شد و بیرون ماند' },
];

/** One row of the make-up matrix: a mark per version, or words where a mark cannot say it. */
export interface MatrixRow {
  title: string;
  technical: string;
  span: Span;
  /** Words in place of the mark, by the version they start at. */
  values?: Partial<Record<VersionNumber, string>>;
  /** Read by no version: drawn apart. */
  outside?: boolean;
}

export const MODEL_MATRIX: MatrixRow[] = [
  {
    title: 'نتیجه‌ی مسابقه‌ها',
    technical: 'match results',
    span: { from: '0.1.0' },
  },
  {
    title: 'پنجره‌ی نتیجه‌ها',
    technical: 'history_days',
    span: { from: '0.1.0' },
    values: { '0.1.0': '۴۰۰ روز', '0.2.0': '۱۱۰۰ روز' },
  },
  {
    title: 'وزن زمانی و مهار',
    technical: 'xi, ridge',
    span: { from: '0.1.0' },
    values: {
      '0.1.0': 'یکی برای همه',
      '0.2.0': 'هر لیگ، دور اول',
      '0.3.0': 'هر لیگ، دور دوم',
      '0.6.0': 'و لیگ ایران',
      '0.7.0': 'و دو لیگ تازه',
      '0.8.0': 'و نُه لیگ دیگر',
    },
  },
  {
    title: 'پیشین Elo',
    technical: 'elo_prior',
    span: { from: '0.1.0' },
    values: { '0.1.0': 'Club Elo، بیشتر ساکت', '0.5.0': 'Elo خود سکو' },
  },
  {
    title: 'برازش میان‌لیگی برای جام‌ها',
    technical: 'cross_league',
    span: { from: '0.4.0' },
  },
  {
    title: 'شمار لیگ‌ها و بخش‌ها',
    technical: 'divisions',
    span: { from: '0.1.0' },
    values: { '0.1.0': '۱۲', '0.4.0': '۱۳ با جام‌ها', '0.7.0': '۲۴' },
  },
  {
    title: 'اصلاح کم‌گل و جدول پواسون',
    technical: 'rho, Poisson',
    span: { from: '0.1.0' },
  },
  {
    title: 'تنظیم سه احتمال',
    technical: 'calibration',
    span: { from: '0.9.0' },
    values: { '0.9.0': 'دما و مساوی، نیمه‌قدرت' },
  },
  {
    title: 'ترکیب اصلی',
    technical: 'xi_strength',
    span: { from: '0.1.0', silent: [...VERSION_ORDER] },
    outside: true,
  },
  {
    title: 'گل مورد انتظار، غایب‌ها، استراحت و دیگر عامل‌ها',
    technical: 'tested inputs',
    span: { from: '0.8.0', until: '0.8.0' },
    outside: true,
  },
];

/** The version a version was made from: the one before it, unless its note says otherwise. */
const baseOf = (number: VersionNumber): VersionNumber | undefined =>
  MODEL_VERSIONS[number].base ?? VERSION_ORDER[index(number) - 1];

/** A row's words for a version: its own, else those of the version it was made from. */
function rowWords(row: MatrixRow, number: VersionNumber): string | null {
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
): { use: Use; words: string | null; changed: boolean } {
  const use = hasElement(row.span, number);
  const base = baseOf(number);
  if (row.values !== undefined && use !== 'not') {
    const words = rowWords(row, number);
    const changed = base !== undefined && row.values[number] !== undefined;
    const beside = VERSION_ORDER[index(number) - 1];
    const apart =
      !changed && base !== undefined && beside !== undefined && rowWords(row, beside) !== words;
    return { use, words: apart ? `همان ${base}` : words, changed };
  }
  return {
    use,
    words: null,
    changed: base !== undefined && use !== hasElement(row.span, base),
  };
}
