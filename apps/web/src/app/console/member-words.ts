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
import { ago } from './ui';

/** The words of the console's pages of the site's members (T-2288, D-575). */

/** What each filter lists, on its chip and in one sentence under it. */
export const FILTER_WORDS: Record<ConsoleMemberFilter, { chip: string; what: string }> = {
  all: { chip: 'همه', what: 'همه‌ی حساب‌ها، جز حذف‌شده‌ها.' },
  new: { chip: 'تازه', what: 'حساب‌هایی که در ۷ روز گذشته ساخته شده‌اند.' },
  active: {
    chip: 'فعال',
    what: 'کسانی که در ۷ روز گذشته با حساب خود به سایت آمده‌اند؛ تعلیق‌شده‌ها در این شمار نیستند.',
  },
  predicted: {
    chip: 'پیش‌بینی‌کرده',
    what: 'کسانی که در ۷ روز گذشته پیش‌بینی ثبت یا عوض کرده‌اند؛ تعلیق‌شده‌ها در این شمار نیستند.',
  },
  unverified: { chip: 'ایمیل تأییدنشده', what: 'کسانی که پیوند تأیید ایمیل را باز نکرده‌اند.' },
  no_prediction: {
    chip: 'بدون پیش‌بینی',
    what: 'ایمیلشان تأیید شده، ولی هنوز هیچ پیش‌بینی‌ای نکرده‌اند.',
  },
  quiet: {
    chip: 'بی‌خبر',
    what: 'حسابشان دست‌کم ۳۰ روزه است و در ۳۰ روز گذشته دیده نشده‌اند.',
  },
  review: { chip: 'نیازمند بررسی', what: 'گزارش یا اعتراض بی‌پاسخ دارند.' },
  restricted: { chip: 'محدود یا تعلیق', what: 'حسابشان تعلیق شده یا محدودیتی دارند.' },
  roles: { chip: 'نقش‌دار', what: 'در سایت نقش مدیر، بنیان‌گذار، ناظر یا نویسنده دارند.' },
  deleted: {
    chip: 'حذف‌شده',
    what: 'حساب‌هایی که صاحبشان حذف کرده است؛ نام و ایمیلشان پاک شده.',
  },
};

export const SORT_WORDS: Record<ConsoleMemberSort, string> = {
  joined: 'تازه‌ترین عضو',
  seen: 'آخرین بازدید',
  predictions: 'بیشترین پیش‌بینی',
  name: 'نام کاربری',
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
export function nameWords(member: ConsoleMemberRow): { name: string; handle: string | null } {
  return member.status === 'deleted'
    ? { name: 'عضو حذف‌شده', handle: null }
    : { name: member.display_name, handle: `@${member.username}` };
}

const ROLE_WORDS: Record<string, string> = {
  admin: 'مدیر سایت',
  founder: 'بنیان‌گذار',
  moderator: 'ناظر',
  editor: 'نویسنده',
};
export const roleWords = (role: string): string => ROLE_WORDS[role] ?? 'نقش ناشناخته';

export interface MemberMark {
  key: string;
  words: string;
  tone: string;
}
const RED = 'border-danger text-danger';
const AMBER = 'border-warning text-warning';

/** How an account stands, worst first: every mark is words, never a colour alone. */
export function memberMarks(member: ConsoleMemberRow): MemberMark[] {
  if (member.status === 'deleted')
    return [{ key: 'deleted', words: 'حذف‌شده', tone: 'border-default text-caption' }];
  const marks: MemberMark[] = [];
  const add = (key: string, words: string, tone: string) => marks.push({ key, words, tone });
  if (member.status === 'suspended') add('suspended', 'تعلیق‌شده', RED);
  if (member.open_reports > 0) add('reports', 'گزارش بی‌پاسخ', RED);
  if (member.open_appeals > 0) add('appeals', 'اعتراض بی‌پاسخ', RED);
  if (member.restrictions > 0) add('restricted', 'محدودشده', AMBER);
  if (!member.email_verified) add('unverified', 'ایمیل تأییدنشده', AMBER);
  for (const role of member.roles) add(role, roleWords(role), 'border-strong text-fg');
  return marks;
}

/** How long ago; null is "no visit is kept", which is not "never". */
export function sinceWords(iso: string | null, now: Date): string {
  if (iso === null) return 'نگه داشته نشده';
  return ago(Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000)));
}

const JOINED = new Intl.DateTimeFormat('fa-IR', {
  timeZone: 'Asia/Tehran',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
/** The day an account was opened, with its year: an account outlives one. */
export const joinedWords = (iso: string): string => JOINED.format(new Date(iso));

const LANGUAGE = new Intl.DisplayNames('fa', { type: 'language' });
export function languageWords(tag: string): string {
  try {
    return LANGUAGE.of(tag) ?? tag;
  } catch {
    return tag;
  }
}

export const MAIL_WORDS: Record<
  NonNullable<ConsoleMemberResponse['verification_mail']>['outcome'],
  string
> = {
  sent: 'فرستاده شد',
  failed: 'فرستاده نشد؛ سرور ایمیل خطا داد',
  absent: 'فرستاده نشد؛ سرور ایمیل تنظیم نیست',
  skipped: 'فرستاده نشد؛ سرویس ایمیل این نشانی را نپذیرفت',
};

type Moderation = ConsoleMemberModeration;
export const REASON_WORDS: Record<Moderation['reports'][number]['reason'], string> = {
  spam: 'هرزنامه یا تبلیغ',
  abuse: 'توهین یا آزار',
  impersonation: 'جا زدن خود به‌جای دیگری',
  other: 'دلیل دیگر',
};
export const OUTCOME_WORDS: Record<Moderation['decisions'][number]['outcome'], string> = {
  no_action: 'بدون اقدام',
  warned: 'هشدار',
  content_removed: 'حذف محتوا',
  sanctioned: 'محدود کردن',
  group_closed: 'بستن گروه',
  group_reopened: 'باز کردن دوباره‌ی گروه',
};
export const SCOPE_WORDS: Record<Moderation['sanctions'][number]['scope'], string> = {
  contact: 'درخواست دوستی',
  messaging: 'پیام دادن',
};
export const ANSWER_WORDS: Record<'upheld' | 'overturned', string> = {
  upheld: 'رد شد؛ تصمیم سر جایش ماند',
  overturned: 'پذیرفته شد؛ تصمیم برگشت',
};

/** Why this person has no action to choose on a member (T-2289); nothing to say when they do. */
export const ACTING_WORDS: Record<Exclude<ConsoleMemberActing, 'ready'>, string> = {
  not_linked:
    'برای شما فقط خواندنی است: هنوز حساب مدیر سایت شما به این کنسول وصل نشده است. هر کار روی یک عضو به نام همان حساب ثبت می‌شود.',
  link_closed: 'فقط خواندنی است: حساب سایتی که به کنسول شما وصل است دیگر مدیر فعال سایت نیست.',
  own_account: 'این حساب خود شماست؛ از اینجا کاری روی حساب خودتان نمی‌شود.',
  owner_only: 'این عضو در سایت نقش دارد؛ کار روی حساب او با مالک کنسول است.',
  deleted: 'این حساب حذف شده است.',
};

/** The moderators' own actions, which the page lists with their decisions. */
export const isModeration = (action: string): boolean => action.startsWith('moderation.');

const HISTORY_WORDS: Record<string, string> = {
  'role.granted': 'دادن نقش در سایت',
  'role.revoked': 'گرفتن نقش در سایت',
  'moderation.decide': 'تصمیم ناظر',
  'moderation.lift': 'برداشتن محدودیت',
  'moderation.appeal_answer': 'پاسخ به اعتراض',
  'contributor.grant': 'دادن نشان مشارکت',
  'contributor.flag_dismiss': 'کنار گذاشتن هشدار نشان مشارکت',
  'identity.password_changed': 'تغییر رمز به دست خود عضو',
  'account.export': 'گرفتن نسخه‌ی داده‌ها به دست خود عضو',
  'account.delete': 'حذف حساب به دست خود عضو',
  'user.sessions_ended': 'پایان دادن به همه‌ی ورودها',
  'user.verification_resent': 'فرستادن دوباره‌ی ایمیل تأیید',
  'user.address_shown': 'دیدن ایمیل کامل',
};
const STATUS_CHANGE: Record<AccountStatus, string> = {
  suspended: 'تعلیق حساب',
  active: 'فعال کردن دوباره‌ی حساب',
  deleted: 'حذف حساب',
};
/** An audited action on an account; null when the console has no Persian for it. */
export function historyWords(action: string, status: AccountStatus | null): string | null {
  if (action === 'user.status') return status === null ? 'تغییر وضعیت حساب' : STATUS_CHANGE[status];
  return HISTORY_WORDS[action] ?? null;
}
