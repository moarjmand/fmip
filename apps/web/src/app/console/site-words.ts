import type {
  ConsoleSiteActing,
  ConsoleSiteChange,
  ConsoleSiteMatch,
  ConsoleSiteNamed,
  ConsoleSiteOrderResponse,
  ConsoleSiteResponse,
  IncidentSwitchName,
} from '@fmip/contracts';
import { CONSOLE_SITE_REASON_MAX } from '@fmip/contracts/console';
import { CONSOLE_T, type ConsoleT, type Words, plural } from '@/lib/console-lang';
import { CREW_CHANGE_REASONS } from './crew-words';
import { ROBOT_CHANGE_REASONS } from './robot-words';

/**
 * The words of the console's page «مدیریت سایت» (T-2306, D-590), in both of its
 * languages: what each setting is, what a change will do, and who made the last
 * one. The person who reads them is not an engineer; no name of a table, a
 * route or a variable is among them.
 */

export const SITE_PATH = '/settings';
export const SITE_TITLE: Words = { fa: 'مدیریت سایت', en: 'Site settings' };

/** The page's parts, in the order they are needed; the names are its jump links. */
export const SITE_SECTIONS = [
  ['urgent', { fa: 'اضطراری', en: 'Emergency' }],
  ['home', { fa: 'صفحه‌ی اول و ترتیب', en: 'Home page and order' }],
  ['languages', { fa: 'زبان‌ها', en: 'Languages' }],
  ['server', { fa: 'تنظیم‌شده روی سرور', en: 'Set on the server' }],
  ['elsewhere', { fa: 'تنظیم‌های دیگر', en: 'Other settings' }],
  ['changes', { fa: 'آخرین تغییرها', en: 'Latest changes' }],
] as const satisfies readonly (readonly [string, Words])[];
export type SiteSection = (typeof SITE_SECTIONS)[number][0];

export const SITE_ACTING_WORDS: Record<Exclude<ConsoleSiteActing, 'ready'>, Words> = {
  not_linked: {
    fa: 'برای شما فقط خواندنی است: هنوز حساب مدیر سایت شما به این کنسول وصل نشده است. هر تغییر به نام همان حساب ثبت می‌شود.',
    en: 'You can only read this: your site administrator account is not linked to this console yet. Every change is recorded under that account.',
  },
  link_closed: {
    fa: 'فقط خواندنی است: حساب سایتی که به کنسول شما وصل است دیگر مدیر فعال سایت نیست.',
    en: 'You can only read this: the site account linked to your console is no longer an active administrator of the site.',
  },
};

/** A part that did not answer: said as not known, never as off. */
export const UNREAD_WORDS: Words = {
  fa: 'خوانده نشد؛ یعنی نمی‌دانیم، نه این‌که خاموش است.',
  en: 'It could not be read; that means we do not know, not that it is off.',
};
export const UNKNOWN_WORDS: Words = { fa: 'نامعلوم', en: 'Not known' };
export const NEVER_WORDS: Words = {
  fa: 'هنوز تغییری ثبت نشده است.',
  en: 'No change has been recorded yet.',
};

/** The words of one change: its button, what will happen, and the button that sends it. */
export interface ChangeWords {
  button: Words;
  confirm: Words;
  submit: Words;
}

interface SwitchWords {
  title: Words;
  what: Words;
  pause: ChangeWords;
  resume: ChangeWords;
}

const PAUSE: Words = { fa: 'متوقف کن…', en: 'Pause…' };
const RESUME: Words = { fa: 'دوباره باز کن…', en: 'Open again…' };

export const SWITCH_WORDS: Record<IncidentSwitchName, SwitchWords> = {
  chat: {
    title: { fa: 'گفت‌وگوی عضوها', en: 'Members’ chat' },
    what: {
      fa: 'پیام‌های خصوصی و گروهی، رشته‌های گروه و نظرسنجی‌هایش.',
      en: 'Private and group messages, a group’s threads and its polls.',
    },
    pause: {
      button: PAUSE,
      confirm: {
        fa: 'گفت‌وگوی عضوها متوقف شود؟ تا حدود ۵ ثانیه‌ی دیگر هیچ‌کس پیام، رشته‌ی گروهی تازه یا نظرسنجی تازه نمی‌فرستد. نوشته‌های قبلی خوانا می‌ماند و چیزی پاک نمی‌شود. بحث عمومی بازی‌ها با این کار عوض نمی‌شود.',
        en: 'Pause the members’ chat? In about 5 seconds nobody can send a message, a new group thread or a new poll. What was written stays readable and nothing is deleted. This does not change the public discussion of matches.',
      },
      submit: { fa: 'گفت‌وگو را متوقف کن', en: 'Pause the chat' },
    },
    resume: {
      button: RESUME,
      confirm: {
        fa: 'گفت‌وگوی عضوها دوباره باز شود؟ تا حدود ۵ ثانیه‌ی دیگر همه می‌توانند باز پیام بفرستند.',
        en: 'Open the members’ chat again? In about 5 seconds everybody can send messages again.',
      },
      submit: { fa: 'گفت‌وگو را باز کن', en: 'Open the chat' },
    },
  },
  panel: {
    title: { fa: 'بحث عمومی بازی‌ها', en: 'Public discussion of matches' },
    what: {
      fa: 'نظرهایی که عضوها زیر یک بازی برای همه می‌نویسند.',
      en: 'The comments members write under a match for everybody.',
    },
    pause: {
      button: PAUSE,
      confirm: {
        fa: 'بحث عمومی بازی‌ها متوقف شود؟ تا حدود ۵ ثانیه‌ی دیگر هیچ‌کس نظر تازه نمی‌فرستد. نظرهای قبلی خوانا می‌ماند و چیزی پاک نمی‌شود. گفت‌وگوی خصوصی و گروهی عضوها با این کار عوض نمی‌شود.',
        en: 'Pause the public discussion of matches? In about 5 seconds nobody can send a new comment. Earlier comments stay readable and nothing is deleted. This does not change the members’ private and group chat.',
      },
      submit: { fa: 'بحث را متوقف کن', en: 'Pause the discussion' },
    },
    resume: {
      button: RESUME,
      confirm: {
        fa: 'بحث عمومی بازی‌ها دوباره باز شود؟ تا حدود ۵ ثانیه‌ی دیگر همه می‌توانند باز نظر بنویسند.',
        en: 'Open the public discussion of matches again? In about 5 seconds everybody can comment again.',
      },
      submit: { fa: 'بحث را باز کن', en: 'Open the discussion' },
    },
  },
};

/** What is usually behind a pause, so that a phone needs one tap and not a sentence. */
export const PAUSE_REASONS: readonly Words[] = [
  { fa: 'هرزنامه', en: 'Spam' },
  { fa: 'آزار', en: 'Abuse' },
  { fa: 'خطای فنی', en: 'Technical fault' },
];

/** Closing the door to new accounts, and opening it for the console password (T-2308, D-592). */
export const SIGNUP_WORDS = {
  title: { fa: 'ثبت‌نام', en: 'Sign-ups' },
  what: {
    fa: 'ساختن حساب تازه در سایت. عضوهای فعلی در هر حال وارد می‌شوند.',
    en: 'Making a new account on the site. Members who have one sign in either way.',
  },
  close: {
    button: { fa: 'ببند…', en: 'Close…' },
    confirm: {
      fa: 'ثبت‌نام بسته شود؟ از همین حالا کسی نمی‌تواند حساب تازه بسازد و به هر که فرم ثبت‌نام را بفرستد گفته می‌شود که فعلاً بسته است. عضوهای فعلی مثل همیشه وارد می‌شوند و چیزی پاک نمی‌شود. باز کردن دوباره‌اش رمز کنسول می‌خواهد.',
      en: 'Close sign-ups? From now on nobody can make a new account, and whoever sends the sign-up form is told that it is closed for now. Members sign in as always and nothing is deleted. Opening them again takes the console password.',
    },
    submit: { fa: 'ثبت‌نام را ببند', en: 'Close sign-ups' },
  },
  open: {
    button: RESUME,
    confirm: {
      fa: 'ثبت‌نام دوباره باز شود؟ از همین حالا هر کسی می‌تواند حساب تازه بسازد. اگر برای یک حمله بسته شده بود، اول مطمئن شوید که تمام شده است.',
      en: 'Open sign-ups again? From now on anybody can make a new account. If they were closed because of an attack, make sure first that it is over.',
    },
    submit: { fa: 'ثبت‌نام را باز کن', en: 'Open sign-ups' },
  },
  onServer: {
    fa: 'روی سرور بسته شده است و از این صفحه باز نمی‌شود. تغییرش ویرایش تنظیمات سرور و انتشار دوباره می‌خواهد.',
    en: 'They were closed on the server and cannot be opened from this page. Changing that takes an edit of the server’s settings and a new release.',
  },
} as const satisfies Record<string, Words | ChangeWords>;

/** What is usually behind closed sign-ups. */
export const SIGNUP_REASONS: readonly Words[] = [
  { fa: 'حساب‌های ساختگی', en: 'Fake accounts' },
  ...PAUSE_REASONS,
];

/** Under every field that asks why. */
export const REASON_HINT: Words = {
  fa: `با نام شما در کارنامه می‌ماند؛ خواننده‌ها آن را نمی‌بینند. تا ${CONSOLE_T.fa.n(CONSOLE_SITE_REASON_MAX)} نویسه.`,
  en: `Stays in the log under your name; readers do not see it. Up to ${CONSOLE_T.en.n(CONSOLE_SITE_REASON_MAX)} characters.`,
};

/** Every reason that one tap gives, on the settings' page and on the robots'. */
export const TAPPED_REASONS: readonly Words[] = [
  ...SIGNUP_REASONS,
  ...Object.values(ROBOT_CHANGE_REASONS).flat(),
  ...CREW_CHANGE_REASONS,
];
/** One tap is one reason in the audit, in Persian whichever language it was tapped in (D-584). */
export const storedReason = (typed: string): string =>
  TAPPED_REASONS.find(({ en }) => en === typed.trim())?.fa ?? typed;
export const reasonWords = (reason: string, t: ConsoleT): string =>
  t.or(
    TAPPED_REASONS.find(({ fa }) => fa === reason),
    reason,
  );

export const STORY_WORDS = {
  title: { fa: 'پنهان کردن خبر', en: 'Hiding a story' },
  what: {
    fa: 'یک خبر را از همه‌ی خواننده‌ها برمی‌دارد: از فهرست‌ها، صفحه‌ی خودش، جست‌وجو و اعلان‌ها.',
    en: 'Takes one news story away from every reader: from the lists, its own page, the search and the notifications.',
  },
  hide: {
    button: { fa: 'پنهان کن…', en: 'Hide…' },
    confirm: {
      fa: 'این خبر از دید همه‌ی خواننده‌ها برداشته شود؟ صفحه‌ی خودش بی‌درنگ بسته می‌شود؛ از صفحه‌ی اول تا یک دقیقه و نیم و از صفحه‌ی تیم‌ها، رقابت‌ها و بازیکن‌ها تا شش دقیقه‌ی دیگر می‌رود. اعلانی که پیش‌تر رسیده روی گوشی می‌ماند، و عکس خبر در حافظه‌ی Cloudflare تا وقتی آنجا دستی پاک شود. خود خبر پاک نمی‌شود و می‌توانید برش گردانید.',
      en: 'Take this story away from every reader? Its own page closes at once; it leaves the home page within a minute and a half, and the pages of teams, competitions and players within six minutes. A notification already delivered stays on the phone, and the story’s picture stays in Cloudflare’s cache until it is cleared there by hand. The story itself is not deleted, and you can bring it back.',
    },
    submit: { fa: 'خبر را پنهان کن', en: 'Hide the story' },
  },
  show: {
    button: { fa: 'دوباره نشان بده…', en: 'Show again…' },
    confirm: {
      fa: 'این خبر دوباره برای همه دیده شود؟ تا شش دقیقه‌ی دیگر به همه‌ی فهرست‌ها برمی‌گردد.',
      en: 'Show this story to everybody again? Within six minutes it is back in every list.',
    },
    submit: { fa: 'خبر را نشان بده', en: 'Show the story' },
  },
} as const satisfies Record<string, Words | ChangeWords>;

export const FEATURE_WORDS = {
  title: { fa: 'بازی ویژه‌ی صفحه‌ی اول', en: 'The home page’s featured match' },
  what: {
    fa: 'بازی‌ای که روز خودش بالای صفحه‌ی اول می‌نشیند، با یک یادداشت کوتاه از شما. برای کسی که تیم خودش بازی دارد، بازی تیم خودش بالاتر می‌ماند.',
    en: 'The match that sits at the top of the home page on its day, with a short note from you. For a reader whose own team plays, that team’s match stays above it.',
  },
  usual: {
    fa: 'هیچ بازی‌ای؛ صفحه‌ی اول بازی بزرگ روز را خودش انتخاب می‌کند.',
    en: 'no match; the home page picks the day’s big match by itself.',
  },
  feature: {
    button: { fa: 'ویژه کن…', en: 'Feature…' },
    confirm: {
      fa: 'این بازی ویژه‌ی صفحه‌ی اول شود؟ از همین حالا تا پایان مدتی که انتخاب می‌کنید، در روز بازی و روز پیش از آن بالای صفحه‌ی اول دیده می‌شود.',
      en: 'Feature this match on the home page? From now until the time you choose is over, it is at the top of the home page on the day of the match and the day before.',
    },
    submit: { fa: 'بازی را ویژه کن', en: 'Feature the match' },
  },
  clear: {
    button: { fa: 'بردار…', en: 'Take off…' },
    confirm: {
      fa: 'این بازی از بالای صفحه‌ی اول برداشته شود؟ صفحه‌ی اول دوباره بازی بزرگ روز را خودش انتخاب می‌کند. یادداشت هم دیگر دیده نمی‌شود.',
      en: 'Take this match off the top of the home page? The home page picks the day’s big match by itself again. The note is no longer shown either.',
    },
    submit: { fa: 'از صفحه‌ی اول بردار', en: 'Take it off the home page' },
  },
} as const satisfies Record<string, Words | ChangeWords>;

/** How long a match is featured for: the choices, in hours, and the one chosen first. */
export const FEATURE_HOURS: readonly (readonly [number, Words])[] = [
  [6, { fa: '۶ ساعت', en: '6 hours' }],
  [12, { fa: '۱۲ ساعت', en: '12 hours' }],
  [24, { fa: 'یک روز', en: 'One day' }],
  [48, { fa: 'دو روز', en: 'Two days' }],
  [72, { fa: 'سه روز', en: 'Three days' }],
  [168, { fa: 'یک هفته', en: 'One week' }],
  [336, { fa: 'دو هفته', en: 'Two weeks' }],
];
const FEATURE_HOURS_LEAST = 24;
/** The choice that lasts until this match is over, a day at least; the longest when none does. */
export const featureHoursFor = (covers: number): number =>
  (FEATURE_HOURS.find(([hours]) => hours >= Math.max(covers, FEATURE_HOURS_LEAST)) ??
    FEATURE_HOURS.at(-1)!)[0];

/** Every language the site has, by its name. */
const LANGUAGE_NAMES: Record<string, Words> = {
  fa: { fa: 'فارسی', en: 'Persian' },
  en: { fa: 'انگلیسی', en: 'English' },
  de: { fa: 'آلمانی', en: 'German' },
  fr: { fa: 'فرانسوی', en: 'French' },
  es: { fa: 'اسپانیایی', en: 'Spanish' },
  ar: { fa: 'عربی', en: 'Arabic' },
  it: { fa: 'ایتالیایی', en: 'Italian' },
  pt: { fa: 'پرتغالی', en: 'Portuguese' },
  tr: { fa: 'ترکی', en: 'Turkish' },
};
const nameOf = (locale: string): Words =>
  LANGUAGE_NAMES[locale] ?? { fa: 'زبان دیگر', en: 'Another language' };
export const languageName = (locale: string, t: ConsoleT): string => t(nameOf(locale));

export function holdWords(locale: string): ChangeWords {
  const { fa, en } = nameOf(locale);
  const persian = locale === 'fa';
  return {
    button: { fa: 'کنار بگذار…', en: 'Set aside…' },
    confirm: {
      fa: `${fa} کنار گذاشته شود؟ از درخواست بعدی، ${fa} از انتخاب زبان برداشته می‌شود، کسی که سایت را بی زبان در نشانی باز کند به انگلیسی می‌رسد، و پیوند اعلان‌ها انگلیسی ساخته می‌شود. صفحه‌های ${fa} بسته نمی‌شوند و با نشانی خودشان خوانده می‌شوند، ولی از گوگل و جست‌وجوهای دیگر کنار می‌روند و برگشتنشان بعد از عرضه‌ی دوباره زمان می‌برد. ترجمه‌ها پاک نمی‌شود${persian ? ' و کنسول فارسی می‌ماند' : ''}.`,
      en: `Set ${en} aside? From the next request ${en} leaves the choice of language, whoever opens the site without a language in the address gets English, and the links of notifications are made in English. The ${en} pages are not closed and can be read at their own address, but they leave Google and other searches, and coming back after they are offered again takes time. No translation is deleted${persian ? ', and the console stays in Persian' : ''}.`,
    },
    submit: { fa: `${fa} را کنار بگذار`, en: `Set ${en} aside` },
  };
}
export function releaseWords(locale: string): ChangeWords {
  const { fa, en } = nameOf(locale);
  return {
    button: { fa: 'دوباره عرضه کن…', en: 'Offer again…' },
    confirm: {
      fa: `${fa} دوباره عرضه شود؟ از درخواست بعدی در انتخاب زبان دیده می‌شود، به کسی که آن را انتخاب کرده دوباره همان نشان داده می‌شود، و جست‌وجوها دوباره اجازه دارند صفحه‌هایش را نشان بدهند؛ برگشتن به نتیجه‌ها زمان می‌برد.`,
      en: `Offer ${en} again? From the next request it is in the choice of language, whoever chose it gets it again, and searches may show its pages again; coming back into their results takes time.`,
    },
    submit: { fa: `${fa} را عرضه کن`, en: `Offer ${en}` },
  };
}

/** The states only the server sets; `web` are read by this app, the rest by the API. */
export interface SiteWebStates {
  noindex: boolean;
  contact: boolean;
}

export interface ServerRow {
  title: Words;
  what: Words;
  /** Null when it could not be read. */
  state: Words | null;
  /** Not how a site open to everybody is set. */
  unusual: boolean;
}

const OPEN: Words = { fa: 'باز', en: 'Open' };
const CLOSED: Words = { fa: 'بسته', en: 'Closed' };
export const STATE_WORDS = {
  open: OPEN,
  closed: CLOSED,
  paused: { fa: 'متوقف', en: 'Paused' },
  offered: { fa: 'عرضه می‌شود', en: 'Offered' },
  held: { fa: 'کنار گذاشته شده', en: 'Set aside' },
} as const satisfies Record<string, Words>;

export function serverRows(server: ConsoleSiteResponse['server'], web: SiteWebStates): ServerRow[] {
  const onOff = (value: 'on' | 'off' | undefined): Words | null =>
    value === undefined
      ? null
      : value === 'on'
        ? { fa: 'روشن', en: 'On' }
        : { fa: 'خاموش', en: 'Off' };
  return [
    {
      title: { fa: 'موتورهای جست‌وجو', en: 'Search engines' },
      what: {
        fa: 'آیا گوگل و دیگران اجازه دارند صفحه‌های سایت را نشان بدهند.',
        en: 'Whether Google and others may show the site’s pages.',
      },
      state: web.noindex ? CLOSED : OPEN,
      unusual: web.noindex,
    },
    {
      title: { fa: 'صندوق تماس', en: 'Contact mailbox' },
      what: {
        fa: 'نشانی‌ای که خواننده‌ها و عضوهای تعلیق‌شده به آن می‌نویسند.',
        en: 'The address readers and suspended members write to.',
      },
      state: web.contact ? { fa: 'تنظیم شده', en: 'Set' } : { fa: 'تنظیم نشده', en: 'Not set' },
      unusual: !web.contact,
    },
    {
      title: { fa: 'فرستادن ایمیل', en: 'Sending e-mail' },
      what: {
        fa: 'نامه‌ی تأیید حساب، بازیابی رمز و خبرنامه‌ی عضوها.',
        en: 'The mails that verify an account or reset a password, and the members’ newsletter.',
      },
      state: onOff(server?.email),
      unusual: server?.email === 'off',
    },
    {
      title: { fa: 'اعلان مرورگر', en: 'Browser notifications' },
      what: {
        fa: 'خبر گل و شروع بازی برای کسی که خواسته است.',
        en: 'Goals and kick-offs, for whoever asked for them.',
      },
      state: onOff(server?.push),
      unusual: server?.push === 'off',
    },
    {
      title: { fa: 'پست روزانه‌ی تلگرام', en: 'Daily Telegram post' },
      what: {
        fa: 'خلاصه‌ی روز که سایت خودش در کانال می‌گذارد.',
        en: 'The day’s summary the site puts in the channel by itself.',
      },
      state: onOff(server?.channel_post),
      unusual: false,
    },
    {
      title: { fa: 'نوشته‌های خودکار', en: 'Written by a model' },
      what: {
        fa: 'خلاصه‌ی بازی و پاسخ‌هایی که یک مدل زبانی می‌نویسد.',
        en: 'The match summaries and answers a language model writes.',
      },
      state: onOff(server?.written_text),
      unusual: false,
    },
  ];
}

/** Where the rest is set; a path of the console, or of the site's own admin. */
export const ELSEWHERE: readonly {
  title: Words;
  what: Words;
  console?: string;
  site?: string;
}[] = [
  {
    title: { fa: 'شبکه‌های اجتماعی', en: 'Social media' },
    what: {
      fa: 'توقف انتشار، تعداد پست در روز، سطح خودکارسازی.',
      en: 'Stopping publication, posts a day, how much is automatic.',
    },
    console: '/social',
  },
  {
    title: { fa: 'کاربران سایت', en: 'Site members' },
    what: {
      fa: 'تعلیق، پایان ورودها، ایمیل تأیید.',
      en: 'Suspending, ending sign-ins, the verification e-mail.',
    },
    console: '/members',
  },
  {
    title: { fa: 'منبع‌های خبر', en: 'News sources' },
    what: {
      fa: 'افزودن، ویرایش یا کنار گذاشتن یک ناشر.',
      en: 'Adding, editing or dropping a publisher.',
    },
    site: '/admin/news-sources',
  },
  {
    title: { fa: 'وضعیت پوشش', en: 'Coverage' },
    what: {
      fa: 'سایت درباره‌ی هر فصل چه چیزی را کامل، محدود یا نداشته می‌گوید.',
      en: 'What the site says it has, has in part or does not have for each season.',
    },
    site: '/admin',
  },
  {
    title: { fa: 'آستانه‌های امتیاز', en: 'Rating thresholds' },
    what: {
      fa: 'از چند پیش‌بینی به بعد امتیاز یک عضو قطعی است.',
      en: 'After how many predictions a member’s rating is settled.',
    },
    site: '/admin/rating-thresholds',
  },
  {
    title: { fa: 'پخش بازی‌ها', en: 'Where to watch' },
    what: {
      fa: 'کدام شبکه کدام رقابت را در کدام کشور نشان می‌دهد.',
      en: 'Which channel shows which competition in which country.',
    },
    site: '/admin/viewing',
  },
  {
    title: { fa: 'پیام به عضوها', en: 'Messages to members' },
    what: { fa: 'نوشتن و فرستادن پیام گروهی.', en: 'Writing and sending a group message.' },
    site: '/admin/campaigns',
  },
];

/** A match as its two teams, home first: «پرسپولیس – استقلال». */
export const matchName = (match: Pick<ConsoleSiteMatch, 'home' | 'away'>, t: ConsoleT): string =>
  [match.home, match.away].map((team) => team?.name ?? t(UNKNOWN_WORDS)).join(' – ');

const named = (entities: readonly ConsoleSiteNamed[]): string | null =>
  entities.length === 0 ? null : entities.map((one) => one.name).join(' – ');

/** The site as one language's readers have it: «سایت انگلیسی». */
const siteIn = (locale: string): Words => {
  const { fa, en } = nameOf(locale);
  return { fa: `سایت ${fa}`, en: `${en} site` };
};

/** Which of the two orders: the default, or one language's own. */
export const orderName = (locale: string | null, t: ConsoleT): string =>
  locale === null
    ? t('ترتیب رقابت‌ها، پیش‌فرض', 'Competition order, default')
    : t(`ترتیب رقابت‌ها، ${siteIn(locale).fa}`, `Competition order, ${siteIn(locale).en}`);

/** An order somebody changed under a draft: from the API's answer, or once the page was read again. */
export const ORDER_CHANGED: Words = {
  fa: 'ترتیب در این فاصله عوض شده است و چیزی ذخیره نشد. پیش‌نویس شما مانده و جابه‌جایی‌ها از روی ترتیب تازه حساب شده است؛ دوباره مرور کنید.',
  en: 'The order changed in the meantime and nothing was saved. Your draft is kept, and its moves are counted from the new order; review it again.',
};

/** What saving an order will do, and to whom, before it is saved (T-2307). */
export function orderReaders(
  order: Pick<ConsoleSiteOrderResponse, 'locale' | 'own'>,
  count: number,
  t: ConsoleT,
): string {
  const where = t(
    'تا یک دقیقه‌ی دیگر رقابت‌ها در صفحه‌ی بازی‌ها، صفحه‌ی اول و فهرست‌ها به این ترتیب می‌آیند',
    'Within a minute the competitions come in this order on the matches page, the home page and the lists',
  );
  // `BIG_COMPETITIONS` of the site's own home page (D-154, D-263).
  const big = {
    fa: 'شش رقابت اول، بازی بزرگ صفحه‌ی اول را هم تعیین می‌کنند.',
    en: 'The first six also decide the home page’s big match.',
  };
  if (order.locale === null)
    return t(
      `${where}؛ برای خواننده‌های فارسی و هر زبانی که ترتیب خودش را ندارد. ${big.fa} پست روزانه‌ی تلگرام هم به همین ترتیب است.`,
      `${where}, for Persian readers and every language that has no order of its own. ${big.en} The daily Telegram post follows this order too.`,
    );
  const site = siteIn(order.locale);
  if (count === 0)
    return t(
      `خواننده‌های ${site.fa} دوباره همان ترتیب پیش‌فرض را می‌بینند.`,
      `Readers of the ${site.en} see the default order again.`,
    );
  const only = t(
    `${where}؛ فقط برای خواننده‌های ${site.fa}. ${big.fa}`,
    `${where}, for readers of the ${site.en} only. ${big.en}`,
  );
  return order.own
    ? only
    : t(
        `${only} از این پس این زبان پیرو ترتیب پیش‌فرض نیست: هر رقابتی که اینجا جا ندارد بعد از این‌ها می‌آید.`,
        `${only} From then on this language does not follow the default order: a competition with no place here comes after these.`,
      );
}

/**
 * One line of the history: what was done, and to what. What the data names (a
 * headline, a match, a competition) is apart, since it keeps its own direction.
 */
export function changeWords(
  change: ConsoleSiteChange,
  t: ConsoleT,
): { words: string; about: string | null } {
  const about = named(change.entities);
  switch (change.action) {
    case 'incident.pause':
    case 'incident.resume': {
      const title = SWITCH_WORDS[change.about as IncidentSwitchName]?.title ?? { fa: '', en: '' };
      const words =
        change.action === 'incident.pause'
          ? t(`توقف ${title.fa}`, `${title.en} paused`)
          : t(`باز شدن ${title.fa}`, `${title.en} opened again`);
      return { words: words.trim(), about: null };
    }
    case 'signups.close':
      return { words: t('بسته شدن ثبت‌نام', 'Sign-ups closed'), about: null };
    case 'signups.open':
      return { words: t('باز شدن ثبت‌نام', 'Sign-ups opened again'), about: null };
    case 'locale.hold':
    case 'locale.release': {
      const { fa, en } = nameOf(change.about ?? '');
      return {
        words:
          change.action === 'locale.hold'
            ? t(`کنار گذاشتن ${fa}`, `${en} set aside`)
            : t(`عرضه‌ی دوباره‌ی ${fa}`, `${en} offered again`),
        about: null,
      };
    }
    case 'catalog.competition_order_set': {
      const site = change.locale === null ? null : siteIn(change.locale);
      const words = t(
        `ترتیب رقابت‌ها${site === null ? '' : ` (${site.fa})`}`,
        `Competition order${site === null ? '' : ` (${site.en})`}`,
      );
      return change.count > 1
        ? {
            words: t(
              `${words}: ${t.n(change.count)} رقابت جابه‌جا شد`,
              `${words}: ${plural(change.count, 'competition')} moved`,
            ),
            about: null,
          }
        : { words, about: about ?? t('یک رقابت', 'one competition') };
    }
    case 'story.hide':
      return { words: t('پنهان شدن خبر', 'Story hidden'), about: change.about };
    case 'story.unhide':
      return { words: t('نشان دادن دوباره‌ی خبر', 'Story shown again'), about: change.about };
    case 'homepage_feature.feature':
      return { words: t('ویژه شدن بازی', 'Match featured'), about };
    case 'homepage_feature.clear':
      return { words: t('برداشتن بازی ویژه', 'Featured match taken off'), about };
    default:
      return { words: change.action satisfies never, about: null };
  }
}

/** What is not as it usually is, first on the page: each with the row it is about. */
export function siteNotices(
  data: ConsoleSiteResponse,
  t: ConsoleT,
): { key: string; href: string; words: string }[] {
  const notices: { key: string; href: string; words: string }[] = [];
  for (const one of data.switches ?? [])
    if (one.paused) {
      const { fa, en } = SWITCH_WORDS[one.name].title;
      notices.push({
        key: one.name,
        href: `#setting-${one.name}`,
        words: t(`${fa} متوقف است`, `${en}: paused`),
      });
    }
  if (data.signups !== null && data.signups.state !== 'open')
    notices.push({
      key: 'signups',
      href: '#setting-signups',
      words: t('ثبت‌نام بسته است', 'Sign-ups are closed'),
    });
  const hidden = data.hidden_stories?.length ?? 0;
  if (hidden > 0)
    notices.push({
      key: 'stories',
      href: '#setting-stories',
      words: t(`${t.n(hidden)} خبر پنهان است`, `${plural(hidden, 'story', 'stories')} hidden`),
    });
  for (const one of data.languages ?? [])
    if (one.held !== null) {
      const { fa, en } = nameOf(one.locale);
      notices.push({
        key: one.locale,
        href: `#setting-language-${one.locale}`,
        words: t(`${fa} کنار گذاشته شده است`, `${en} is set aside`),
      });
    }
  return notices;
}
