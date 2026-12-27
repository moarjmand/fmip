import type { ReactNode } from 'react';

/**
 * The console's two languages (T-2299, D-584): Persian, the default, and
 * English. Every text is written with its translation beside it, so there is
 * no catalogue to fall behind and no key to miss: a table holds `Words`, and a
 * sentence is `t(fa, en)`. Pure, so the server, the browser and the specs share
 * it; who asks for which language is `console-t-server.ts` on the server and
 * `app/console/lang-context.tsx` in the browser.
 *
 * What people and agents wrote (a finding, a decision, a card, a report) is
 * data, not the console's words: it is shown as written in both languages.
 */

export const CONSOLE_LANGS = ['fa', 'en'] as const;
export type ConsoleLang = (typeof CONSOLE_LANGS)[number];

/** The browser's choice, kept for a year under the console's own path. */
export const CONSOLE_LANG_COOKIE = 'fmip_console_lang';
export const CONSOLE_LANG_MAX_AGE = 60 * 60 * 24 * 365;

/** A cookie's or a form's value as a language; anything else is the default. */
export const consoleLangOf = (value: unknown): ConsoleLang => (value === 'en' ? 'en' : 'fa');

/** One text in both languages, for a table. */
export interface Words {
  readonly fa: string;
  readonly en: string;
}

/** Both of the console's people read a time as Tehran's. */
const TIME_ZONE = 'Asia/Tehran';

export interface ConsoleT {
  (words: Words): string;
  (fa: string, en: string): string;
  (fa: ReactNode, en: ReactNode): ReactNode;
  readonly lang: ConsoleLang;
  readonly dir: 'rtl' | 'ltr';
  /** A table's words, or the text beside them when the table has none (a key the console does not know). */
  or(words: Words | undefined, other: string): string;
  /** A number in the language's digits and grouping. */
  n(value: number, options?: Intl.NumberFormatOptions): string;
  /** A percentage already counted to a hundred: `12` is «۱۲٪» and "12%". */
  percent(value: number, options?: Intl.NumberFormatOptions): string;
  /** A text's digits in the language's own: `09:25` is «۰۹:۲۵». */
  digits(text: string): string;
  /** A date in the language's calendar: Persian months, or Gregorian ones. */
  date(date: Date, options: Intl.DateTimeFormatOptions): string;
  /** An instant on Tehran's wall clock, «۰۹:۲۵». */
  clock(date: Date): string;
  /** A stored day or instant, in Tehran's time; «—» for none, and the text itself when it is no date. */
  when(iso: string | null, withTime?: boolean): string;
  /** How long ago, from whole minutes: minutes under an hour, hours under two days, then days. */
  ago(minutes: number): string;
  /** A list's separator: «، » or ", ". */
  readonly comma: string;
  /** The direction of a text the data brought, where it is not the page's: Persian on the English console. */
  own(text: string | null | undefined): 'rtl' | undefined;
}

const LOCALE: Record<ConsoleLang, string> = { fa: 'fa-IR', en: 'en-GB' };
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

/** "1 post", "2 posts": English alone changes the noun, so only the English side uses it. */
export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${CONSOLE_T.en.n(count)} ${count === 1 ? one : many}`;

function make(lang: ConsoleLang): ConsoleT {
  const locale = LOCALE[lang];
  // Made once each (T-2208): a formatter costs far more to make than to use.
  const numbers = new Map<string, Intl.NumberFormat>();
  const dates = new Map<string, Intl.DateTimeFormat>();
  const n = (value: number, options: Intl.NumberFormatOptions = {}): string => {
    const key = JSON.stringify(options);
    let format = numbers.get(key);
    if (format === undefined) numbers.set(key, (format = new Intl.NumberFormat(locale, options)));
    return format.format(value);
  };
  const date = (value: Date, options: Intl.DateTimeFormatOptions): string => {
    const key = JSON.stringify(options);
    let format = dates.get(key);
    if (format === undefined) dates.set(key, (format = new Intl.DateTimeFormat(locale, options)));
    return format.format(value);
  };
  const pick = (first: unknown, second?: unknown): unknown =>
    second === undefined && typeof first === 'object' && first !== null && 'fa' in first
      ? (first as Words)[lang]
      : lang === 'fa'
        ? first
        : second;
  return Object.assign(pick as ConsoleT, {
    lang,
    dir: lang === 'fa' ? ('rtl' as const) : ('ltr' as const),
    comma: lang === 'fa' ? '، ' : ', ',
    own: (text: string | null | undefined) =>
      lang === 'en' && /[\u0600-\u06ff]/.test(text ?? '') ? ('rtl' as const) : undefined,
    or: (words: Words | undefined, other: string) => (words === undefined ? other : words[lang]),
    n,
    percent: (value: number, options?: Intl.NumberFormatOptions) =>
      `${n(value, options)}${lang === 'fa' ? '٪' : '%'}`,
    digits: (text: string) =>
      lang === 'fa' ? text.replace(/\d/g, (d) => FA_DIGITS[Number(d)] ?? d) : text,
    date,
    clock: (value: Date) =>
      date(value, {
        timeZone: TIME_ZONE,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
    when: (iso: string | null, withTime = true) => {
      if (iso === null || iso === '') return '—';
      const value = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
      if (Number.isNaN(value.getTime())) return iso;
      const day = { timeZone: TIME_ZONE, day: 'numeric', month: 'long' } as const;
      return date(value, withTime ? { ...day, hour: '2-digit', minute: '2-digit' } : day);
    },
    ago: (minutes: number) => {
      const [hours, days] = [Math.floor(minutes / 60), Math.floor(minutes / (24 * 60))];
      if (lang === 'fa') {
        if (minutes < 1) return 'کمتر از یک دقیقه پیش';
        if (minutes < 60) return `${n(minutes)} دقیقه پیش`;
        return minutes < 48 * 60 ? `${n(hours)} ساعت پیش` : `${n(days)} روز پیش`;
      }
      if (minutes < 1) return 'less than a minute ago';
      if (minutes < 60) return `${plural(minutes, 'minute')} ago`;
      return `${minutes < 48 * 60 ? plural(hours, 'hour') : plural(days, 'day')} ago`;
    },
  });
}

/** The two translators, made once. */
export const CONSOLE_T: Readonly<Record<ConsoleLang, ConsoleT>> = {
  fa: make('fa'),
  en: make('en'),
};
