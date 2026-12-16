import type {
  ClipGoal,
  ClipLocale,
  ClipTeam,
  FullTimeResultProps,
  Localised,
  Outcome,
} from './props.ts';

/**
 * The preview's words, pure: no clock, no host locale, no host time zone.
 * English follows the social card (`apps/web/src/lib/social-card.ts`):
 * London time, "UK time", the shares as the forecast holds them. Persian
 * follows the site's Persian pages: Tehran time, the Persian calendar and
 * Persian digits.
 */

const ZONE = { en: 'Europe/London', fa: 'Asia/Tehran' } as const;

export const pick = (value: Localised, locale: ClipLocale): string =>
  locale === 'fa' ? (value.fa ?? value.en) : value.en;

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
/** ASCII digits as Persian ones, the decimal point as the Persian separator. */
export function persianDigits(value: string): string {
  return value
    .replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)] ?? d)
    .replace(/(?<=[۰-۹])\.(?=[۰-۹])/g, '٫');
}

/** A team's badge as the card letters it: the code, else two initials. */
export function badgeLetters(team: ClipTeam): string {
  const code = team.code?.trim() ?? '';
  if (/^[\p{L}\p{N}]{3}$/u.test(code)) return code.toLocaleUpperCase('en');
  const words = team.name.en.trim().split(/\s+/).filter(Boolean);
  const letters =
    words.length >= 2
      ? `${Array.from(words[0] ?? '')[0] ?? ''}${Array.from(words[1] ?? '')[0] ?? ''}`
      : Array.from(words[0] ?? '')
          .slice(0, 2)
          .join('');
  return letters.toLocaleUpperCase('en');
}

/** One decimal when any share has one, as the card prints them. */
export function shareDecimals(percent: Record<Outcome, number>): 0 | 1 {
  return [percent.home, percent.draw, percent.away].some((p) => !Number.isInteger(p)) ? 1 : 0;
}

/** "24.8" or "۲۴٫۸". */
export function shareText(value: number, decimals: 0 | 1, locale: ClipLocale): string {
  const fixed = value.toFixed(decimals);
  return locale === 'fa' ? persianDigits(fixed) : fixed;
}

/** Equal shares share a rank: two equal largest are both the model's colour. */
export function shareRank(percent: Record<Outcome, number>, outcome: Outcome): 1 | 2 | 3 {
  const above = (['home', 'draw', 'away'] as const).filter((o) => percent[o] > percent[outcome]);
  return (1 + above.length) as 1 | 2 | 3;
}

/** "Thu 19 Nov · 13:00 UK time" / "پنجشنبه ۲۸ آبان · ۱۶:۳۰ به وقت تهران". */
export function kickOffText(iso: string, locale: ClipLocale): string {
  const at = new Date(iso);
  if (locale === 'fa') {
    const day = new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-arabext', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: ZONE.fa,
    }).format(at);
    const clock = new Intl.DateTimeFormat('fa-IR-u-nu-arabext', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: ZONE.fa,
    }).format(at);
    return `${day} · ${clock} به وقت تهران`;
  }
  const day = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: ZONE.en,
  })
    .format(at)
    .replace(',', '');
  const clock = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: ZONE.en,
  }).format(at);
  return `${day} · ${clock} UK time`;
}

/** "Computed 13 Nov, 09:55 UK time": always Latin, it is the model's receipt line. */
export function computedText(iso: string): string {
  const stamp = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: ZONE.en,
  }).format(new Date(iso));
  return `Computed ${stamp} UK time`;
}

/** A whole number in the locale's digits. */
export const numberText = (value: number, locale: ClipLocale): string =>
  locale === 'fa' ? persianDigits(String(value)) : String(value);

/** "Sun 13 Dec" / "یکشنبه ۲۲ آذر": the day a finished match was played. */
export function matchDayText(iso: string, locale: ClipLocale): string {
  const at = new Date(iso);
  if (locale === 'fa')
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-arabext', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: ZONE.fa,
    }).format(at);
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: ZONE.en,
  })
    .format(at)
    .replace(',', '');
}

/** The fixed words of the result in each language; the English ones are the result card's. */
export const RESULT_WORDS = {
  en: {
    chip: 'FULL TIME',
    fullTime: 'FT',
    extraTime: 'AET',
    halfTime: 'HT',
    penalties: 'Pens',
    penalty: 'pen.',
    ownGoal: 'o.g.',
  },
  fa: {
    chip: 'پایان بازی',
    fullTime: 'پایان',
    extraTime: 'پس از وقت اضافه',
    halfTime: 'نیمه‌ی اول',
    penalties: 'پنالتی‌ها',
    penalty: 'پنالتی',
    ownGoal: 'گل به خودی',
  },
} as const;

/** "88′ pen.", "45+2′", "12′ o.g.", as the result card marks them. */
export function goalMinute(
  goal: Pick<ClipGoal, 'minute' | 'added' | 'kind'>,
  locale: ClipLocale,
): string {
  const words = RESULT_WORDS[locale];
  const raw = goal.added === null ? `${goal.minute}′` : `${goal.minute}+${goal.added}′`;
  const minute = locale === 'fa' ? persianDigits(raw) : raw;
  if (goal.kind === 'penalty') return `${minute} ${words.penalty}`;
  if (goal.kind === 'own_goal') return `${minute} ${words.ownGoal}`;
  return minute;
}

/**
 * "FT · HT 1–1", "AET", "AET · Pens 4–3", "FT · Pens 4–3" (straight to a
 * shoot-out), as the result card words them; each part apart, so a frame can
 * set the home figure at the home side in either direction.
 */
export function resultStatus(
  props: Pick<FullTimeResultProps, 'after_extra_time' | 'half_time' | 'penalties'>,
  locale: ClipLocale,
): { label: string; pair: { home: number; away: number } | null }[] {
  const words = RESULT_WORDS[locale];
  return [
    { label: props.after_extra_time ? words.extraTime : words.fullTime, pair: null },
    ...(props.half_time ? [{ label: words.halfTime, pair: props.half_time }] : []),
    ...(props.penalties ? [{ label: words.penalties, pair: props.penalties }] : []),
  ];
}

/** The fixed words of the preview in each language. */
export const WORDS = {
  en: {
    chip: 'MODEL FORECAST',
    versus: 'v',
    draw: 'Draw',
    percent: '%',
  },
  fa: {
    chip: 'پیش‌بینی مدل آماری',
    versus: '–',
    draw: 'مساوی',
    percent: '٪',
  },
} as const;

/** A number in the locale's digits with fixed decimals (T-1937). */
export const digits = (value: number, locale: ClipLocale, decimals = 0): string => {
  const plain = value.toFixed(decimals);
  return locale === 'fa' ? persianDigits(plain) : plain;
};

/** "30 Nov – 6 Dec 2026" / "۹ تا ۱۵ آذر ۱۴۰۵": a week's days, in UTC as the accuracy page buckets them. */
export function weekRangeText(week: { from: string; to: string }, locale: ClipLocale): string {
  const day = (d: string, withYear: boolean) =>
    new Intl.DateTimeFormat(locale === 'fa' ? 'fa-IR-u-ca-persian-nu-arabext' : 'en-GB', {
      day: 'numeric',
      month: 'short',
      ...(withYear ? { year: 'numeric' } : {}),
      timeZone: 'UTC',
    }).format(new Date(`${d}T12:00:00Z`));
  return locale === 'fa'
    ? `${day(week.from, false)} تا ${day(week.to, true)}`
    : `${day(week.from, false)} – ${day(week.to, true)}`;
}

/** The weekly model check's fixed words (T-1937); the Persian is a proposal for the translators. */
export const WEEKLY_WORDS = {
  en: {
    chip: 'MODEL CHECK',
    week: (range: string, key: string) => `The week of ${range} · ${key}`,
    question: "How often did the model's most likely outcome happen?",
    of: (matches: string) => `of ${matches} matches`,
    percent: '%',
    cells: 'One cell a match',
    hit: 'Happened',
    miss: 'Did not',
    uniform: (n: string) => `A uniform guess: about ${n}`,
    brier: 'Brier score',
    brierNote: (uniform: string) => `Lower is better · a uniform guess scores ${uniform}`,
    source: 'Published forecasts, scored after the final whistle',
  },
  fa: {
    chip: 'بررسی مدل آماری',
    week: (range: string, key: string) => `هفته‌ی ${range} · ${key}`,
    question: 'محتمل‌ترین نتیجه‌ی مدل چند بار رخ داد؟',
    of: (matches: string) => `از ${matches} بازی`,
    percent: '٪',
    cells: 'هر خانه یک بازی',
    hit: 'رخ داد',
    miss: 'رخ نداد',
    uniform: (n: string) => `حدس یکسان: حدود ${n}`,
    brier: 'امتیاز برایر',
    brierNote: (uniform: string) => `کمتر بهتر است · حدس یکسان ${uniform} می‌گیرد`,
    source: 'پیش‌بینی‌های منتشرشده، سنجیده پس از سوت پایان',
  },
} as const;
