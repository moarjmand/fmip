import type {
  AccountStatus,
  ConsoleMemberActing,
  ConsoleMemberFilter,
  ConsoleMemberModeration,
  ConsoleMemberResponse,
  ConsoleMemberRow,
  ConsoleMemberSort,
} from '@fmip/contracts';
import { CONSOLE_MEMBER_FILTERS, CONSOLE_MEMBER_SORTS } from '@fmip/contracts/console';
import { CONSOLE_T, type ConsoleT, type Words } from '@/lib/console-lang';

/** The words of the console's pages of the site's members (T-2288, D-575). */

/** What each filter lists, on its chip and in one sentence under it. */
export const FILTER_WORDS: Record<ConsoleMemberFilter, { chip: Words; what: Words }> = {
  all: {
    chip: { fa: 'همه', en: 'All' },
    what: { fa: 'همه‌ی حساب‌ها، جز حذف‌شده‌ها.', en: 'Every account except deleted ones.' },
  },
  new: {
    chip: { fa: 'تازه', en: 'New' },
    what: {
      fa: 'حساب‌هایی که در ۷ روز گذشته ساخته شده‌اند.',
      en: 'Accounts made in the last 7 days.',
    },
  },
  active: {
    chip: { fa: 'فعال', en: 'Active' },
    what: {
      fa: 'کسانی که در ۷ روز گذشته با حساب خود به سایت آمده‌اند؛ تعلیق‌شده‌ها در این شمار نیستند.',
      en: 'People who came to the site with their account in the last 7 days; suspended accounts are not counted.',
    },
  },
  predicted: {
    chip: { fa: 'پیش‌بینی‌کرده', en: 'Predicted' },
    what: {
      fa: 'کسانی که در ۷ روز گذشته پیش‌بینی ثبت یا عوض کرده‌اند؛ تعلیق‌شده‌ها در این شمار نیستند.',
      en: 'People who made or changed a prediction in the last 7 days; suspended accounts are not counted.',
    },
  },
  unverified: {
    chip: { fa: 'ایمیل تأییدنشده', en: 'E-mail not verified' },
    what: {
      fa: 'کسانی که پیوند تأیید ایمیل را باز نکرده‌اند.',
      en: 'People who have not opened the link that verifies their e-mail.',
    },
  },
  no_prediction: {
    chip: { fa: 'بدون پیش‌بینی', en: 'No predictions' },
    what: {
      fa: 'ایمیلشان تأیید شده، ولی هنوز هیچ پیش‌بینی‌ای نکرده‌اند.',
      en: 'Their e-mail is verified, but they have made no prediction yet.',
    },
  },
  quiet: {
    chip: { fa: 'بی‌خبر', en: 'Quiet' },
    what: {
      fa: 'حسابشان دست‌کم ۳۰ روزه است و در ۳۰ روز گذشته دیده نشده‌اند.',
      en: 'Their account is at least 30 days old and has not been seen for 30 days.',
    },
  },
  review: {
    chip: { fa: 'نیازمند بررسی', en: 'Needs review' },
    what: {
      fa: 'گزارش یا اعتراض بی‌پاسخ دارند.',
      en: 'They have a report or an appeal without an answer.',
    },
  },
  restricted: {
    chip: { fa: 'محدود یا تعلیق', en: 'Restricted or suspended' },
    what: {
      fa: 'حسابشان تعلیق شده یا محدودیتی دارند.',
      en: 'Their account is suspended or has a restriction.',
    },
  },
  roles: {
    chip: { fa: 'نقش‌دار', en: 'With a role' },
    what: {
      fa: 'در سایت نقش مدیر، بنیان‌گذار، ناظر یا نویسنده دارند.',
      en: 'They are an administrator, founder, moderator or editor on the site.',
    },
  },
  deleted: {
    chip: { fa: 'حذف‌شده', en: 'Deleted' },
    what: {
      fa: 'حساب‌هایی که صاحبشان حذف کرده است؛ نام و ایمیلشان پاک شده.',
      en: 'Accounts their owner deleted; the name and the e-mail are erased.',
    },
  },
};

export const SORT_WORDS: Record<ConsoleMemberSort, Words> = {
  joined: { fa: 'تازه‌ترین عضو', en: 'Newest member' },
  seen: { fa: 'آخرین بازدید', en: 'Last seen' },
  predictions: { fa: 'بیشترین پیش‌بینی', en: 'Most predictions' },
  name: { fa: 'نام کاربری', en: 'Username' },
};

export interface MembersPageQuery {
  q?: string;
  filter?: ConsoleMemberFilter;
  sort?: ConsoleMemberSort;
  page?: number;
}

/** The query as the API and the page's own links have it: only what is not the default. */
export function membersQuery(query: MembersPageQuery): string {
  const out = new URLSearchParams();
  if (query.q !== undefined && query.q !== '') out.set('q', query.q);
  if (query.filter !== undefined && query.filter !== 'all') out.set('filter', query.filter);
  if (query.sort !== undefined && query.sort !== 'joined') out.set('sort', query.sort);
  if (query.page !== undefined && query.page > 1) out.set('page', String(query.page));
  const text = out.toString();
  return text === '' ? '' : `?${text}`;
}
export const membersHref = (query: MembersPageQuery): string => `/members${membersQuery(query)}`;

/** The sign of an address, as it is also typed on another keyboard and pasted from a link. */
export const ADDRESS_SIGN = /[@＠﹫]|%40/i;

/** The page's address read back; anything it does not know is the default. */
export function membersQueryOf(
  raw: Record<string, string | string[] | undefined>,
): Required<MembersPageQuery> {
  const one = (name: string) => {
    const value = raw[name];
    return (Array.isArray(value) ? value[0] : value) ?? '';
  };
  const known = <T extends string>(list: readonly T[], value: string, other: T): T =>
    list.find((item) => item === value) ?? other;
  return {
    // An address in the page's own URL is dropped here and never sent on.
    q: ADDRESS_SIGN.test(one('q').replace(/^@/, '')) ? '' : one('q').trim().slice(0, 60),
    filter: known(CONSOLE_MEMBER_FILTERS, one('filter'), 'all'),
    sort: known(CONSOLE_MEMBER_SORTS, one('sort'), 'joined'),
    page: /^[1-9]\d{0,4}$/.test(one('page')) ? Number(one('page')) : 1,
  };
}

/**
 * How the console names a member. Deletion leaves a stored English name and a
 * made-up handle (D-094); neither is shown, here as on the site (T-908).
 */
export function nameWords(
  member: ConsoleMemberRow,
  t: ConsoleT = CONSOLE_T.fa,
): { name: string; handle: string | null } {
  return member.status === 'deleted'
    ? { name: t('عضو حذف‌شده', 'Deleted member'), handle: null }
    : { name: member.display_name, handle: `@${member.username}` };
}

const ROLE_WORDS: Record<string, Words> = {
  admin: { fa: 'مدیر سایت', en: 'Site administrator' },
  founder: { fa: 'بنیان‌گذار', en: 'Founder' },
  moderator: { fa: 'ناظر', en: 'Moderator' },
  editor: { fa: 'نویسنده', en: 'Editor' },
};
export const roleWords = (role: string, t: ConsoleT = CONSOLE_T.fa): string =>
  t(ROLE_WORDS[role] ?? { fa: 'نقش ناشناخته', en: 'Unknown role' });

export interface MemberMark {
  key: string;
  words: string;
  tone: string;
}
const RED = 'border-danger text-danger';
const AMBER = 'border-warning text-warning';

/** How an account stands, worst first: every mark is words, never a colour alone. */
export function memberMarks(member: ConsoleMemberRow, t: ConsoleT = CONSOLE_T.fa): MemberMark[] {
  if (member.status === 'deleted')
    return [
      { key: 'deleted', words: t('حذف‌شده', 'Deleted'), tone: 'border-default text-caption' },
    ];
  const marks: MemberMark[] = [];
  const add = (key: string, words: string, tone: string) => marks.push({ key, words, tone });
  if (member.status === 'suspended') add('suspended', t('تعلیق‌شده', 'Suspended'), RED);
  if (member.open_reports > 0) add('reports', t('گزارش بی‌پاسخ', 'Report unanswered'), RED);
  if (member.open_appeals > 0) add('appeals', t('اعتراض بی‌پاسخ', 'Appeal unanswered'), RED);
  if (member.restrictions > 0) add('restricted', t('محدودشده', 'Restricted'), AMBER);
  if (!member.email_verified) add('unverified', t('ایمیل تأییدنشده', 'E-mail not verified'), AMBER);
  for (const role of member.roles) add(role, roleWords(role, t), 'border-strong text-fg');
  return marks;
}

/** How long ago; null is "no visit is kept", which is not "never". */
export function sinceWords(iso: string | null, now: Date, t: ConsoleT = CONSOLE_T.fa): string {
  if (iso === null) return t('نگه داشته نشده', 'Not kept');
  return t.ago(Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000)));
}

/** The day an account was opened, with its year: an account outlives one. */
export const joinedWords = (iso: string, t: ConsoleT = CONSOLE_T.fa): string =>
  t.date(new Date(iso), {
    timeZone: 'Asia/Tehran',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

const LANGUAGE = {
  fa: new Intl.DisplayNames('fa', { type: 'language' }),
  en: new Intl.DisplayNames('en', { type: 'language' }),
};
export function languageWords(tag: string, t: ConsoleT = CONSOLE_T.fa): string {
  try {
    return LANGUAGE[t.lang].of(tag) ?? tag;
  } catch {
    return tag;
  }
}

export const MAIL_WORDS: Record<
  NonNullable<ConsoleMemberResponse['verification_mail']>['outcome'],
  Words
> = {
  sent: { fa: 'فرستاده شد', en: 'Sent' },
  failed: { fa: 'فرستاده نشد؛ سرور ایمیل خطا داد', en: 'Not sent; the mail server gave an error' },
  absent: { fa: 'فرستاده نشد؛ سرور ایمیل تنظیم نیست', en: 'Not sent; no mail server is set up' },
  skipped: {
    fa: 'فرستاده نشد؛ سرویس ایمیل این نشانی را نپذیرفت',
    en: 'Not sent; the mail service did not accept this address',
  },
};

type Moderation = ConsoleMemberModeration;
export const REASON_WORDS: Record<Moderation['reports'][number]['reason'], Words> = {
  spam: { fa: 'هرزنامه یا تبلیغ', en: 'Spam or advertising' },
  abuse: { fa: 'توهین یا آزار', en: 'Insult or harassment' },
  impersonation: { fa: 'جا زدن خود به‌جای دیگری', en: 'Impersonation' },
  other: { fa: 'دلیل دیگر', en: 'Another reason' },
};
export const OUTCOME_WORDS: Record<Moderation['decisions'][number]['outcome'], Words> = {
  no_action: { fa: 'بدون اقدام', en: 'No action' },
  warned: { fa: 'هشدار', en: 'Warning' },
  content_removed: { fa: 'حذف محتوا', en: 'Content removed' },
  sanctioned: { fa: 'محدود کردن', en: 'Restricted' },
  group_closed: { fa: 'بستن گروه', en: 'Group closed' },
  group_reopened: { fa: 'باز کردن دوباره‌ی گروه', en: 'Group reopened' },
};
export const SCOPE_WORDS: Record<Moderation['sanctions'][number]['scope'], Words> = {
  contact: { fa: 'درخواست دوستی', en: 'Friend requests' },
  messaging: { fa: 'پیام دادن', en: 'Messages' },
};
export const ANSWER_WORDS: Record<'upheld' | 'overturned', Words> = {
  upheld: { fa: 'رد شد؛ تصمیم سر جایش ماند', en: 'Refused; the decision stands' },
  overturned: { fa: 'پذیرفته شد؛ تصمیم برگشت', en: 'Upheld; the decision is reversed' },
};

/** Why this person has no action to choose on a member (T-2289); nothing to say when they do. */
export const ACTING_WORDS: Record<Exclude<ConsoleMemberActing, 'ready'>, Words> = {
  not_linked: {
    fa: 'برای شما فقط خواندنی است: هنوز حساب مدیر سایت شما به این کنسول وصل نشده است. هر کار روی یک عضو به نام همان حساب ثبت می‌شود.',
    en: 'Read-only for you: your site administrator account is not linked to this console yet. Every action on a member is recorded under that account.',
  },
  link_closed: {
    fa: 'فقط خواندنی است: حساب سایتی که به کنسول شما وصل است دیگر مدیر فعال سایت نیست.',
    en: 'Read-only: the site account linked to your console is no longer an active administrator of the site.',
  },
  own_account: {
    fa: 'این حساب خود شماست؛ از اینجا کاری روی حساب خودتان نمی‌شود.',
    en: 'This is your own account; nothing can be done to it from here.',
  },
  owner_only: {
    fa: 'این عضو در سایت نقش دارد؛ کار روی حساب او با مالک کنسول است.',
    en: 'This member has a role on the site; only the console’s owner may act on their account.',
  },
  deleted: { fa: 'این حساب حذف شده است.', en: 'This account is deleted.' },
};

/** The moderators' own actions, which the page lists with their decisions. */
export const isModeration = (action: string): boolean => action.startsWith('moderation.');

const HISTORY_WORDS: Record<string, Words> = {
  'role.granted': { fa: 'دادن نقش در سایت', en: 'Role given on the site' },
  'role.revoked': { fa: 'گرفتن نقش در سایت', en: 'Role taken away on the site' },
  'moderation.decide': { fa: 'تصمیم ناظر', en: 'Moderator’s decision' },
  'moderation.lift': { fa: 'برداشتن محدودیت', en: 'Restriction lifted' },
  'moderation.appeal_answer': { fa: 'پاسخ به اعتراض', en: 'Appeal answered' },
  'contributor.grant': { fa: 'دادن نشان مشارکت', en: 'Contributor badge given' },
  'contributor.flag_dismiss': {
    fa: 'کنار گذاشتن هشدار نشان مشارکت',
    en: 'Contributor badge warning dismissed',
  },
  'identity.password_changed': {
    fa: 'تغییر رمز به دست خود عضو',
    en: 'Password changed by the member',
  },
  'account.export': {
    fa: 'گرفتن نسخه‌ی داده‌ها به دست خود عضو',
    en: 'Copy of their data taken by the member',
  },
  'account.delete': { fa: 'حذف حساب', en: 'Account deleted' },
  'user.sessions_ended': { fa: 'پایان دادن به همه‌ی ورودها', en: 'Signed out everywhere' },
  'user.verification_resent': {
    fa: 'فرستادن دوباره‌ی ایمیل تأیید',
    en: 'Verification e-mail sent again',
  },
  'user.address_shown': { fa: 'دیدن ایمیل کامل', en: 'Full e-mail shown' },
};
const STATUS_CHANGE: Record<AccountStatus, Words> = {
  suspended: { fa: 'تعلیق حساب', en: 'Account suspended' },
  active: { fa: 'فعال کردن دوباره‌ی حساب', en: 'Account reopened' },
  deleted: { fa: 'حذف حساب', en: 'Account deleted' },
};
/** An audited action on an account; null when the console has no words for it. */
export function historyWords(
  action: string,
  status: AccountStatus | null,
  t: ConsoleT = CONSOLE_T.fa,
): string | null {
  if (action === 'user.status')
    return status === null
      ? t('تغییر وضعیت حساب', 'Account status changed')
      : t(STATUS_CHANGE[status]);
  return HISTORY_WORDS[action] === undefined ? null : t(HISTORY_WORDS[action]);
}
