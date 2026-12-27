import type { Words } from '@/lib/console-lang';

/** The console password asked for again before a change, wherever one asks (T-2289, T-2308). */
export const PASSWORD_WORDS = {
  label: { fa: 'رمز کنسول خودتان', en: 'Your own console password' },
  why: {
    fa: 'تا کسی که کنسول باز شما را دارد نتواند این کار را بکند.',
    en: 'So that someone holding your open console cannot do this.',
  },
  wrong: {
    fa: 'رمز کنسول درست نیست. پس از پنج رمز نادرست، کنسول بسته می‌شود.',
    en: 'The console password is wrong. After five wrong passwords, the console locks.',
  },
  locked: {
    fa: 'رمز چند بار نادرست زده شد؛ یک ربع دیگر دوباره امتحان کنید.',
    en: 'The password was entered wrong several times; try again in a quarter of an hour.',
  },
} as const satisfies Record<string, Words>;

/** The API's 429 for a locked name, told from an hourly ceiling's by its message. */
export const passwordLocked = (message: string | undefined): boolean =>
  message?.startsWith('Too many wrong passwords') === true;
