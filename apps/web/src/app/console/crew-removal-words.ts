import type { ConsoleCrewRemovalPreview, ConsoleCrewRemovalScope } from '@fmip/contracts';
import type { ConsoleCrewRemovalConflict } from '@fmip/contracts/console';
import type { ConsoleT, Words } from '@/lib/console-lang';
import { CREW_PATH, crewSection } from './crew-words';
import type { SiteOffer } from './site-offers';

/**
 * The words of taking away what the crew did (T-2466, D-658 point 9): what
 * goes, what of members' goes with it, and what is kept. What it counts and has
 * no word here is shown by its own name: a number is never left out of the sum.
 */

export const CREW_REMOVAL_PATH = `${CREW_PATH}/removal`;
export const CREW_REMOVAL_TITLE: Words = {
  fa: 'برچیدن کارهای ربات‌ها',
  en: 'Remove what the robots did',
};
export const CREW_REMOVAL_NOTE: Words = {
  fa: 'برگشت ندارد. پیام و پیش‌بینی هیچ آدمی پاک نمی‌شود.',
  en: 'It cannot be undone. No person’s message or prediction is deleted.',
};
export const REMOVAL_SECTION = crewSection('removal');

export const REMOVAL_SCOPES: Record<ConsoleCrewRemovalScope, { name: Words; what: Words }> = {
  activity: {
    name: { fa: 'فقط کارهایشان', en: 'What they did only' },
    what: {
      fa: 'نوشته‌ها، پیش‌بینی‌ها و دنبال کردن‌ها می‌رود. حساب‌ها متوقف می‌مانند.',
      en: 'Words, predictions and follows go. The accounts stay, stopped.',
    },
  },
  accounts: {
    name: { fa: 'کارها و خود حساب‌ها', en: 'What they did and the accounts' },
    what: {
      fa: 'حساب‌ها هم می‌روند و نامشان دیگر به کسی داده نمی‌شود. متن‌هایشان و این‌که با چه کسی بوده ۹۰ روز در دفتر کارها می‌ماند؛ پس از آن دفتر فقط می‌گوید چه کاری و چه وقت.',
      en: 'The accounts go too, and their names are never given again. Their texts, and whom an act was with, stay in the journal for 90 days; after that it says only what was done and when.',
    },
  },
};

/** In the order they are read: what members see first. */
export const REMOVED_WORDS: Record<string, Words> = {
  posts: { fa: 'نوشته‌های گفت‌وگوی بازی', en: 'Match talk posts' },
  predictions: { fa: 'پیش‌بینی‌ها', en: 'Predictions' },
  analyses: { fa: 'تحلیل‌ها', en: 'Analyses' },
  messages: { fa: 'پیام‌های پاک‌شده', en: 'Messages deleted' },
  messages_blanked: {
    fa: 'پیام‌هایی که به جایشان «برداشته شد» می‌ماند',
    en: 'Messages left as “removed”',
  },
  reactions: { fa: 'واکنش‌ها', en: 'Reactions' },
  polls: { fa: 'نظرسنجی‌ها', en: 'Polls' },
  votes: { fa: 'رأی‌ها', en: 'Poll votes' },
  follows: { fa: 'دنبال کردن‌ها', en: 'Follows' },
  friendships: { fa: 'دوستی‌ها و درخواست‌ها', en: 'Friendships and requests' },
  groups: { fa: 'گروه‌های پاک‌شده', en: 'Groups deleted' },
  groups_closed: { fa: 'گروه‌های بسته‌شده', en: 'Groups closed' },
  groups_handed: { fa: 'گروه‌هایی که سرپرست تازه می‌گیرند', en: 'Groups given a new owner' },
  invites: { fa: 'دعوت‌ها و درخواست‌های گروه', en: 'Group invitations and requests' },
  rooms: { fa: 'گفت‌وگوهای خالی', en: 'Empty rooms' },
  rooms_left: { fa: 'بیرون آمدن از گفت‌وگو و گروه', en: 'Rooms and groups left' },
  saved: { fa: 'خبرهای ذخیره‌شده', en: 'Saved stories' },
  notifications: { fa: 'اعلان‌ها', en: 'Notifications' },
  reports: { fa: 'گزارش‌هایی که خودشان فرستاده‌اند', en: 'Reports they sent' },
  accounts: { fa: 'حساب‌های پاک‌شده', en: 'Accounts deleted' },
  accounts_retired: {
    fa: 'حساب‌هایی که بی‌نام نگه داشته می‌شوند',
    en: 'Accounts kept without a name',
  },
};

/** What was counted, in the order above and with nothing left out. */
export function removedOf(gone: Readonly<Record<string, number>>): [string, number][] {
  const order = Object.keys(REMOVED_WORDS);
  const place = (key: string): number => (order.includes(key) ? order.indexOf(key) : order.length);
  return Object.entries(gone)
    .filter(([, count]) => count > 0)
    .sort(([a], [b]) => place(a) - place(b));
}

export const GROUP_GOES: Record<ConsoleCrewRemovalPreview['groups'][number]['goes'], Words> = {
  person: { fa: 'به یک عضو سپرده می‌شود', en: 'passes to a person' },
  crew: { fa: 'به ربات دیگری سپرده می‌شود', en: 'passes to another robot' },
  deleted: { fa: 'پاک می‌شود', en: 'is deleted' },
  closed: {
    fa: 'بسته می‌شود؛ حرف عضوها در آن می‌ماند',
    en: 'is closed; what members wrote in it stays',
  },
};

/** Why a removal that runs waits; it goes on by itself in each case. */
export const HELD_WORDS: Record<string, Words> = {
  act_under_way: { fa: 'منتظر پایان کاری که در راه است', en: 'Waiting for an act under way' },
  open_report: {
    fa: 'منتظر تصمیم یک گزارش باز در صف بازبینی سایت',
    en: 'Waiting for an open report in the site’s moderation queue',
  },
  cut_off: {
    fa: 'نیمه‌کاره ماند؛ خودش ادامه می‌دهد',
    en: 'It was cut off; it goes on by itself',
  },
};

export const REMOVAL_CONFLICTS: Record<ConsoleCrewRemovalConflict, Words> = {
  running: {
    fa: 'یک برچیدن از پیش در راه است؛ وضعش در همین صفحه است.',
    en: 'A removal is under way already; this page says how it stands.',
  },
  changed: {
    fa: 'در این فاصله شمارها عوض شد و چیزی پاک نشد. پیش‌نمایش تازه بسازید.',
    en: 'The numbers changed in the meantime, and nothing was removed. Make the preview again.',
  },
  busy: {
    fa: 'اکنون نمی‌شود شمرد و چیزی پاک نشد؛ یک دقیقه‌ی دیگر دوباره امتحان کنید.',
    en: 'It cannot be counted now, and nothing was removed; try again in a minute.',
  },
  too_much: {
    fa: 'این‌همه را یک‌جا نمی‌شود شمرد و چیزی پاک نشد. چند ربات را انتخاب کنید و دسته‌دسته پیش بروید.',
    en: 'That is too much to count at once, and nothing was removed. Choose some of the robots and go on in parts.',
  },
};

export const giveUpOffer = (t: ConsoleT): SiteOffer => ({
  key: 'crew-removal-give-up',
  section: REMOVAL_SECTION,
  about: t(CREW_REMOVAL_TITLE),
  target: 'removal',
  act: 'crew-removal-give-up',
  button: t('رها کردن باقی‌مانده…', 'Give up the rest…'),
  confirm: t(
    'باقی‌مانده رها شود؟ آن‌چه تا اینجا رفته است برنمی‌گردد و باقی روی سایت می‌ماند. ربات‌ها متوقف می‌مانند.',
    'Give up what is left? What has gone so far does not come back, and the rest stays on the site. The robots stay stopped.',
  ),
  submit: t('رها کردن باقی‌مانده', 'Give up the rest'),
});

/** A number as it is typed on any keyboard; null where it is none. */
export function typedNumber(typed: string): number | null {
  const plain = typed
    .replace(/[۰-۹٠-٩]/g, (digit) => String(digit.charCodeAt(0) & 0xf))
    .replace(/[\s,٬،]/g, '');
  return /^\d{1,12}$/.test(plain) ? Number(plain) : null;
}
