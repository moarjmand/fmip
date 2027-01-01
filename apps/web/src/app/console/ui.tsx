import type { ReactNode } from 'react';
import { useT } from '#console-t';
import type {
  ConsoleAgent,
  ConsoleFinding,
  ConsoleHeartbeat,
  ConsoleHeartbeatState,
  ConsoleSeverity,
} from '@fmip/contracts';
import {
  CONSOLE_DAILY_RUN_TIME,
  CONSOLE_SILENT_HOURS,
  CONSOLE_SYNC_GRACE_MINUTES,
  CONSOLE_SYNC_TIME_ZONE,
  CONSOLE_SYNC_TIMES,
  consolePcState,
  wallClock,
} from '@fmip/contracts/console';
import { plural, type ConsoleT, type Words } from '@/lib/console-lang';
import { WITHHELD_WORDS, findingParts, titleWithheld } from './triage';
import { direction, written } from './markdown';

/**
 * The agents console's building blocks (D-340): drawn on the server and
 * in the browser, in the page's language (T-2299), with the site's tokens and
 * logical properties (rule 7).
 */

/** Each agent's role, beside its name. */
export const AGENT_TITLES: Record<string, Words> = {
  'chief-of-staff': { fa: 'مدیر دفتر', en: 'Chief of staff' },
  'data-auditor': { fa: 'بازرس داده', en: 'Data auditor' },
  'ops-release': { fa: 'عملیات و انتشار', en: 'Operations and release' },
  'qa-engineer': { fa: 'مهندس کیفیت', en: 'QA engineer' },
  'code-reviewer': { fa: 'بازبین کد', en: 'Code reviewer' },
  'model-scientist': { fa: 'دانشمند مدل', en: 'Model scientist' },
  architect: { fa: 'معمار', en: 'Architect' },
  designer: { fa: 'طراح', en: 'Designer' },
  security: { fa: 'امنیت', en: 'Security' },
  'product-strategist': { fa: 'محصول و راهبرد', en: 'Product and strategy' },
  'content-community': { fa: 'محتوا و جامعه', en: 'Content and community' },
  'business-adviser': { fa: 'مشاور کسب‌وکار', en: 'Business adviser' },
  'marketing-manager': { fa: 'مدیر بازاریابی', en: 'Marketing manager' },
  'seo-search': { fa: 'جست‌وجو و سئو', en: 'Search and SEO' },
  'social-media': { fa: 'شبکه‌های اجتماعی', en: 'Social media' },
  'growth-analyst': { fa: 'تحلیلگر رشد', en: 'Growth analyst' },
  'crew-watch': { fa: 'سخنگوی ربات‌ها', en: 'Voice of the robots' },
};
export const agentTitle = (name: string, t: ConsoleT): string =>
  AGENT_TITLES[name] === undefined ? name : t(AGENT_TITLES[name]);

/**
 * Each agent's job in one sentence (T-1725, D-352), shown instead of
 * its file's English description; a console spec fails on an agent without one.
 */
export const AGENT_DESCRIPTIONS: Record<string, Words> = {
  'chief-of-staff': {
    fa: 'یافته‌ها و گزارش‌های همه‌ی عامل‌ها، PRها و تصمیم‌های منتظر را می‌خواند و هر روز یک صفحه خلاصه‌ی فارسی با گزینه‌ها و پیشنهادش برای نگهدارنده می‌نویسد؛ هماهنگ می‌کند و چیزی نمی‌سازد، merge یا deploy نمی‌کند.',
    en: 'Reads every agent’s findings and reports, the open PRs and the decisions that wait, and writes the maintainer a one-page Persian brief each day with options and a recommendation; coordinates, and never builds, merges or deploys.',
  },
  'data-auditor': {
    fa: 'درستی داده‌ی production و سایت زنده را با بررسی‌های فقط‌خواندنی می‌سنجد (نتیجه‌ها، جدول‌ها، ترکیب‌ها، موجودیت‌های تکراری، کارهای کهنه، پیش‌بینی‌ها) و برای هر خطا اصلاح و بررسی تازه پیشنهاد می‌کند؛ داده را عوض نمی‌کند.',
    en: 'Checks that the production data and the live site are right, read-only (results, tables, line-ups, duplicate entities, stale jobs, forecasts), and proposes a fix and a new check for each error; never changes data.',
  },
  'ops-release': {
    fa: 'سرور، کانتینرها، دیسک، پشتیبان‌ها، کارهای دریافت داده و پاسخ سایت را با snapshot فقط‌خواندنی می‌پاید و فهرست بررسی پیش و پس از هر deploy را اجرا می‌کند؛ سرور را تغییر نمی‌دهد.',
    en: 'Watches the server, containers, disk, backups, ingestion jobs and the site’s answers through a read-only snapshot, and runs the checklist before and after each deploy; never changes the server.',
  },
  'qa-engineer': {
    fa: 'آزمون‌های هر PR را بررسی و اجرا می‌کند، هر روز سایت زنده را در دو زبان و در عرض گوشی و دسکتاپ می‌گردد و اسکرین‌شات‌های پیش از انتشار را می‌گیرد؛ آزمون را فقط به درخواست نشست مهندسی می‌نویسد.',
    en: 'Reviews and runs each PR’s tests, walks the live site daily in two languages at phone and desktop widths, and takes the screenshots before a release; writes tests only when the engineering session asks.',
  },
  'code-reviewer': {
    fa: 'هر شاخه یا PR را با چشم تازه در برابر قواعد CLAUDE.md و خطاهای شناخته‌شده بازبینی می‌کند و حکم APPROVE یا CHANGES REQUESTED با یافته‌های فایل و خط می‌دهد؛ ویرایش، commit یا merge نمی‌کند.',
    en: 'Reviews each branch or PR with fresh eyes against CLAUDE.md’s rules and the known failure modes, and returns APPROVE or CHANGES REQUESTED with file and line; never edits, commits or merges.',
  },
  'model-scientist': {
    fa: 'کارنامه‌ی زنده‌ی مدل پیش‌بینی (log loss، Brier، calibration، نسخه‌ی منتشرشده در برابر shadow) را می‌پاید و آمادگی ارتقا را طبق D-139 می‌سنجد؛ نسخه‌ای را ارتقا یا ویرایش نمی‌کند.',
    en: 'Watches the forecast model’s live record (log loss, Brier, calibration, the published version against the shadow) and judges readiness for promotion by D-139; never promotes or edits a version.',
  },
  architect: {
    fa: 'پیش از هر تغییر بزرگ دو یا سه گزینه با پیامدهایشان می‌چیند، یکی را پیشنهاد و تصمیمش را پیش‌نویس می‌کند و هر ماه مرز ماژول‌ها و دفتر بدهی فنی را بررسی می‌کند؛ کد را ویرایش نمی‌کند.',
    en: 'Before each large change, lays out two or three options with their consequences, recommends one and drafts the decision; checks the module boundaries and the tech-debt register monthly; never edits code.',
  },
  designer: {
    fa: 'هر تغییر دیدنی را پیش از ساخت روی داده‌ی واقعی در design system می‌کشد و صفحه‌ها و اسکرین‌شات‌ها را از نظر سلسله‌مراتب، دسترس‌پذیری، RTL و حالت تاریک بازبینی می‌کند؛ کد را ویرایش نمی‌کند.',
    en: 'Draws each visible change on real data in the design system before it is built, and reviews pages and screenshots for hierarchy, accessibility, RTL and dark mode; never edits code.',
  },
  security: {
    fa: 'PRها را از نظر مجوز، ورودی، SQL، XSS، رازها و وابستگی‌ها بازبینی می‌کند و سرور و سایت را دوره‌ای با snapshot فقط‌خواندنی می‌سنجد؛ کد یا سرور را تغییر نمی‌دهد.',
    en: 'Reviews PRs for authorisation, input, SQL, XSS, secrets and dependencies, and checks the server and site regularly with a read-only snapshot; never changes the code or the server.',
  },
  'product-strategist': {
    fa: 'درخواست‌ها و بازخوردها را به کار با معیار پذیرش تبدیل و اولویت‌بندی می‌کند، رقبا را زیر نظر دارد و سلامت جست‌وجو و اشتراک‌گذاری را فقط‌خواندنی بررسی می‌کند؛ چیزی نمی‌سازد.',
    en: 'Turns requests and feedback into tasks with acceptance criteria and priorities, watches the competitors, and checks search and sharing health read-only; never builds.',
  },
  'content-community': {
    fa: 'خبرخوان‌ها (منبع خاموش یا خراب، مجوز تصویر، فقط فوتبال)، صف بازبینی جامعه و متن فارسی و راست‌به‌چپ را می‌پاید و پرونده آماده می‌کند؛ منتشر نمی‌کند و درباره‌ی بازبینی تصمیم نمی‌گیرد.',
    en: 'Watches the news feeds (a silent or failing source, image licences, football only), the moderation queue and the Persian, right-to-left text, and prepares cases; never publishes and never decides moderation.',
  },
  'business-adviser': {
    fa: 'دفتر مجوز همه‌ی منابع داده، خبر و تصویر، هزینه‌ها و تکلیف‌های حریم خصوصی را نگه می‌دارد و تصمیم‌های پولی و حقوقی را به شکل گزینه با هزینه و ریسک می‌نویسد؛ مشاوره‌ی حقوقی یا مالی نیست و چیزی نمی‌خرد.',
    en: 'Keeps the licence register of every data, news and image source, the costs and the privacy duties, and writes money and legal decisions as options with cost and risk; it is not legal or financial advice and buys nothing.',
  },
  'marketing-manager': {
    fa: 'برنامه‌ی رشد (مخاطب، جایگاه، پیام، کانال‌ها، تقویم کمپین) را نگه می‌دارد، اولویت‌های جست‌وجو، شبکه‌های اجتماعی و تحلیلگر رشد را می‌چیند و گزارش دوشنبه را می‌نویسد؛ منتشر نمی‌کند، خرج نمی‌کند و حساب باز نمی‌کند.',
    en: 'Keeps the growth plan (audience, positioning, message, channels, campaign calendar), sets the priorities of search, social media and the growth analyst, and writes the Monday report; never publishes, spends or opens an account.',
  },
  'seo-search': {
    fa: 'دیده‌شدن در Google و پاسخ‌های هوش مصنوعی را می‌سنجد: کلیدواژه‌ها، robots و sitemap، داده‌ی ساختاریافته، canonical و hreflang، عنوان‌ها و کارت‌های اشتراک، هر یافته با URL دقیقش؛ سایت را ویرایش نمی‌کند.',
    en: 'Measures visibility in Google and in AI answers: keywords, robots and sitemap, structured data, canonical and hreflang, titles and share cards, every finding with its exact URL; never edits the site.',
  },
  'social-media': {
    fa: 'از داده‌ی واقعی سایت پیش‌نویس پست‌های Telegram، Instagram و X به فارسی و انگلیسی می‌نویسد تا نگهدارنده تأیید و منتشر کند؛ خودش منتشر نمی‌کند و وارد هیچ شبکه‌ای نمی‌شود.',
    en: 'Drafts Telegram, Instagram and X posts in Persian and English from the site’s real data for the maintainer to approve and publish; never publishes and never signs in to a network.',
  },
  'growth-analyst': {
    fa: 'قیف ثبت‌نام و بازگشت، گروه‌های هفتگی، دنبال‌کردن‌ها و پیش‌بینی‌های جامعه را از پایگاه داده‌ی خود سایت با SQL فقط‌خواندنی می‌سنجد و فقط شمار کلی گزارش می‌کند؛ ردیاب اضافه نمی‌کند.',
    en: 'Measures the sign-up and return funnel, weekly cohorts, follows and community predictions from the site’s own database with read-only SQL, and reports totals only; adds no tracker.',
  },
  'crew-watch': {
    fa: 'دفتر کار ربات‌های سایت را می‌خواند و می‌گوید به چه مشکلی خوردند، یک عضو عادی جای آن‌ها چه می‌دید و چه پیشنهادی دارند؛ برای هر خطا یک یافته می‌نویسد. حرف هیچ عضوی را نمی‌خواند و رباتی را روشن، متوقف یا پاک نمی‌کند.',
    en: 'Reads the journal of the site’s robots and says what they ran into, what an ordinary member would have seen in their place and what they suggest, with one finding a fault; reads no member’s words and never starts, stops or removes a robot.',
  },
};
export const agentDescription = (name: string, t: ConsoleT): string =>
  t(
    AGENT_DESCRIPTIONS[name] ?? {
      fa: 'شرح فارسی این عامل هنوز در کنسول نوشته نشده است.',
      en: 'This agent has no description in the console yet.',
    },
  );

export const SEVERITY_WORDS: Record<ConsoleSeverity, Words> = {
  critical: { fa: 'بحرانی', en: 'Critical' },
  major: { fa: 'مهم', en: 'Major' },
  minor: { fa: 'جزئی', en: 'Minor' },
  info: { fa: 'اطلاع', en: 'Info' },
};

/**
 * The publisher's words for access and the workflow's ends, in Persian; the
 * snapshot keeps them in English (D-340), and an unknown one shows as sent.
 */
const PLAIN_WORDS: Record<string, string> = {
  'Reads the repository and the ops files': 'مخزن کد و پوشه‌ی عملیات را می‌خواند',
  'Writes its own reports and findings': 'گزارش‌ها و یافته‌های خودش را می‌نویسد',
  'Runs commands: scripts, git, and the server over ssh (read-only by the charter)':
    'فرمان اجرا می‌کند: اسکریپت‌ها، git، و سرور از راه ssh (طبق منشور فقط‌خواندنی)',
  'Searches and reads the web': 'در وب جست‌وجو می‌کند و می‌خواند',
  'Opens the live site in the built-in browser': 'سایت زنده را در مرورگر داخلی باز می‌کند',
  'Reads and writes the claude.ai pages (the desk)':
    'صفحه‌های claude.ai (میز تصمیم) را می‌خواند و می‌نویسد',
  'Asks other agents': 'از عامل‌های دیگر کمک می‌گیرد',
  'Uses the team skills': 'از مهارت‌های تیم استفاده می‌کند',
  'Other tools': 'ابزارهای دیگر',
  'The project rules and the charter': 'قواعد پروژه و منشور تیم',
  'Findings in E:/FMIP/ops/findings/': 'یافته‌ها در E:/FMIP/ops/findings/',
  'The daily brief and the desk questions': 'خلاصه‌ی روز و پرسش‌های میز تصمیم',
  'Its instructions': 'دستورالعمل خودش',
  'The project rules': 'قواعد پروژه',
  'The team charter': 'منشور تیم',
  'Its past findings': 'یافته‌های قبلی‌اش',
  'Its past reports': 'گزارش‌های قبلی‌اش',
  'Its own memory': 'حافظه‌ی خودش',
};
export const plain = (words: string, t: ConsoleT): string =>
  t.lang === 'en'
    ? words
    : (
        PLAIN_WORDS[words] ??
        words.replace(/^Reports in /, 'گزارش‌ها در ').replace(/^Skill: /, 'مهارت: ')
      ).replace(/\/$/, ''); // a trailing slash jumps to the wrong end in right-to-left text

export const SCHEDULE_WORDS: Record<string, Words> = {
  daily: { fa: 'روزانه', en: 'Daily' },
  weekly: { fa: 'هفتگی', en: 'Weekly' },
  monthly: { fa: 'ماهانه', en: 'Monthly' },
  'on-demand': { fa: 'هر وقت خواسته شود', en: 'On demand' },
};

export const STATUS_WORDS: Record<string, Words> = {
  open: { fa: 'باز', en: 'Open' },
  fixed: { fa: 'رفع شده', en: 'Fixed' },
  wontfix: { fa: 'رفع نمی‌شود', en: 'Won’t fix' },
  duplicate: { fa: 'تکراری', en: 'Duplicate' },
  // T-1907: a person's triage. «پذیرفته», as D-456 point 2 has it for `planned`.
  planned: { fa: 'پذیرفته', en: 'Accepted' },
  rejected: { fa: 'رد شده', en: 'Rejected' },
  snoozed: { fa: 'به تعویق افتاده', en: 'Snoozed' },
  queued: { fa: 'در صف', en: 'Queued' },
  taken: { fa: 'برداشته شد', en: 'Taken' },
  done: { fa: 'انجام شد', en: 'Done' },
  failed: { fa: 'ناموفق', en: 'Failed' },
  cancelled: { fa: 'لغو شد', en: 'Cancelled' },
};

/** A status in words, or as it came when the console does not know it. */
export const statusWords = (status: string, t: ConsoleT): string =>
  STATUS_WORDS[status] === undefined ? status : t(STATUS_WORDS[status]);

export const inputClass =
  'min-h-touch w-full rounded-control border border-strong bg-canvas px-3 text-sm text-fg focus:outline-2 focus:outline-focus';

// --- The computer's heartbeat (T-1906, D-456) --------------------------------

/** An instant's day and time in Tehran, «۲۸ آبان ۰۱:۵۴». */
const dayAndClock = (date: Date, t: ConsoleT): string =>
  `${t.date(date, { timeZone: CONSOLE_SYNC_TIME_ZONE, day: 'numeric', month: 'long' })} ${t.clock(date)}`;

const sameDay = (a: Date, b: Date): boolean =>
  wallClock(a, CONSOLE_SYNC_TIME_ZONE).date === wallClock(b, CONSOLE_SYNC_TIME_ZONE).date;

const HEARTBEAT_WORDS: Record<ConsoleHeartbeatState, Words> = {
  fresh: { fa: 'هم‌گام', en: 'In sync' },
  late: { fa: 'دیر شده', en: 'Late' },
  silent: { fa: 'خاموش', en: 'Off' },
  never: { fa: 'بی‌داده', en: 'No data' },
};

/** What the last sync says about the computer (rule 4). */
export interface Freshness {
  state: ConsoleHeartbeatState;
  /** The state as one word, shown beside its shape. */
  word: string;
  /**
   * The bold sentence that says the state and nothing that ages: the one
   * part a screen reader is told about, so it speaks when the state changes
   * and not each time "two hours ago" becomes three.
   */
  title: string;
  /** The rest of the bold line: how long ago and when, or empty. It ages; it is not announced. */
  since: string;
  /** The muted sentence under it. */
  detail: string;
  /** The next sync time by the schedule, «۲۱:۲۵»: a time on the timetable, not a promise. */
  next: string;
}

/**
 * The computer's state from the newest snapshot's arrival, worded: fresh,
 * late, silent («رایانه خاموش است», an inference from silence) or never
 * synced, which is not "nothing exists". The limits and the sync's times are
 * `@fmip/contracts/console`'s.
 */
export function freshness(loadedAt: string | null, now: Date, t: ConsoleT): Freshness {
  const pc = consolePcState(loadedAt, now);
  const next = t.clock(pc.nextSlot);
  const base = { state: pc.state, word: t(HEARTBEAT_WORDS[pc.state]), next };
  if (pc.lastSync === null || pc.ageMinutes === null)
    return {
      ...base,
      title: t(
        'هنوز هیچ هم‌گام‌سازی از رایانه نرسیده است',
        'No sync has arrived from the computer yet',
      ),
      since: '',
      detail: t(
        'یافته‌ها، گزارش‌ها و وضعیت عامل‌ها خالی‌اند چون از رایانه نیامده‌اند، نه چون چیزی نیست.',
        'The findings, the reports and the agents’ state are empty because nothing has come from the computer, not because there is nothing.',
      ),
    };
  const age = t.ago(pc.ageMinutes);
  const stamp = dayAndClock(pc.lastSync, t);
  if (pc.state === 'silent')
    return {
      ...base,
      title: t(
        'رایانه خاموش است؛ دستورها در صف می‌مانند.',
        'The computer is off; commands wait in the queue.',
      ),
      since: '',
      detail: t(
        `آخرین هم‌گام‌سازی: ${stamp}، ${age}. در این مدت هیچ عاملی اجرا نشده و یافته‌ها و گزارش‌ها همان زمان‌اند.`,
        `Last sync: ${stamp}, ${age}. No agent has run since then, and the findings and reports are from that time.`,
      ),
    };
  const today = sameDay(pc.lastSync, now);
  if (pc.state === 'late')
    return {
      ...base,
      title: t('هم‌گام‌سازی دیر شده؛', 'The sync is late;'),
      since: t(`آخرین: ${age} (${stamp})`, `last one ${age} (${stamp})`),
      // What is known: a sync that was due did not arrive. Whether the agents
      // ran on the computer meanwhile is not, so it is not said.
      detail: t(
        `هم‌گام‌سازی نوبت ${pc.missedSlot === null ? 'پیش' : t.clock(pc.missedSlot)} نرسیده است. آنچه می‌بینید از آخرین هم‌گام‌سازی در ${today ? t.clock(pc.lastSync) : stamp} است.`,
        `The ${pc.missedSlot === null ? 'last' : t.clock(pc.missedSlot)} sync has not arrived. What you see is from the last sync, at ${today ? t.clock(pc.lastSync) : stamp}.`,
      ),
    };
  return {
    ...base,
    title: t('آخرین هم‌گام‌سازی:', 'Last sync:'),
    since: `${age} (${today ? t(`امروز ${t.clock(pc.lastSync)}`, `today ${t.clock(pc.lastSync)}`) : stamp})`,
    detail:
      pc.dueSlot === null
        ? t(
            `هم‌گام‌سازی بعدی حدود ${next}. دستورها و پیام‌های تازه تا آن‌وقت در صف می‌مانند.`,
            `The next sync is at about ${next}. New commands and messages wait in the queue until then.`,
          )
        : t(
            `هم‌گام‌سازی نوبت ${t.clock(pc.dueSlot)} هنوز نرسیده است. دستورها و پیام‌های تازه تا رسیدنش در صف می‌مانند.`,
            `The ${t.clock(pc.dueSlot)} sync has not arrived yet. New commands and messages wait in the queue until it does.`,
          ),
  };
}

const COUNT_WORDS: Record<number, Words> = {
  1: { fa: 'یک', en: 'once' },
  2: { fa: 'دو', en: 'twice' },
  3: { fa: 'سه', en: 'three times' },
  4: { fa: 'چهار', en: 'four times' },
};
const syncTimes = (separator: string, t: ConsoleT): string =>
  CONSOLE_SYNC_TIMES.map(t.digits).join(separator);

/**
 * The sentence above an agent's controls: how often the computer syncs, from
 * the one list of its times, and the next one. With the computer silent or
 * never seen no next time is named.
 */
export function syncSentence(fresh: Freshness, t: ConsoleT): string {
  const times = CONSOLE_SYNC_TIMES.length;
  const often = t(
    `هم‌گام‌سازی روزی ${COUNT_WORDS[times]?.fa ?? t.n(times)} بار است (${syncTimes('، ', t)}؛ وقت تهران)`,
    `The computer syncs ${COUNT_WORDS[times]?.en ?? `${times} times`} a day (${syncTimes(', ', t)}, Tehran time)`,
  );
  const next =
    fresh.state === 'silent' || fresh.state === 'never'
      ? '.'
      : t(`؛ بعدی حدود ${fresh.next}.`, `; the next at about ${fresh.next}.`);
  return t(
    `هر دستور در صف می‌ماند تا رایانه آن را بردارد. ${often}${next}`,
    `A command waits in the queue until the computer takes it. ${often}${next}`,
  );
}

type HeartbeatLook = ConsoleHeartbeatState | 'unread';

/** Each state's colours; the word and the shape carry the state, the colour only repeats it. */
const HEARTBEAT_TONE: Record<HeartbeatLook, { box: string; icon: string; badge: string }> = {
  fresh: { box: 'border-default bg-surface', icon: 'text-fg', badge: 'border-fg text-fg' },
  late: {
    box: 'border-warning bg-selected',
    icon: 'text-warning',
    badge: 'border-warning text-warning',
  },
  silent: {
    box: 'border-danger bg-surface',
    icon: 'text-danger',
    badge: 'border-danger text-danger',
  },
  never: {
    box: 'border-danger bg-surface',
    icon: 'text-danger',
    badge: 'border-danger text-danger',
  },
  unread: {
    box: 'border-strong bg-surface',
    icon: 'text-muted',
    badge: 'border-strong text-muted',
  },
};

/** A fact beside the sentences: the badge's pill, but free to wrap on a narrow phone. */
const HEARTBEAT_CHIP = 'rounded-pill border border-default px-2 py-0.5 text-xs text-muted';

/** A shape per state: a check, a triangle, a power sign, a question mark. */
function HeartbeatIcon({ look }: { look: HeartbeatLook }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-[1.125rem] flex-none"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {look === 'fresh' && <path d="M4 12l5 5L20 6" />}
      {look === 'late' && (
        <>
          <path d="M12 3l10 18H2z" />
          <path d="M12 10v5M12 18v.5" />
        </>
      )}
      {(look === 'silent' || look === 'never') && (
        <>
          <path d="M12 3v9" />
          <path d="M6.5 6.5a8 8 0 1 0 11 0" />
        </>
      )}
      {look === 'unread' && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M9.6 9.3a2.5 2.5 0 1 1 3.6 2.4c-.8.5-1.2 1-1.2 1.8M12 17v.5" />
        </>
      )}
    </svg>
  );
}

/** The sync's timetable and what "late" and "silent" mean, from the same constants the state uses. */
function SyncSchedule() {
  const t = useT();
  const grace =
    CONSOLE_SYNC_GRACE_MINUTES === 60
      ? t('یک ساعت', 'one hour')
      : t(`${t.n(CONSOLE_SYNC_GRACE_MINUTES)} دقیقه`, plural(CONSOLE_SYNC_GRACE_MINUTES, 'minute'));
  return (
    <>
      {t(
        <>
          برنامه‌ی هم‌گام‌سازی (وقت تهران): <b className="font-bold">{syncTimes(' · ', t)}</b> و
          اجرای روزانه‌ی تیم {t.digits(CONSOLE_DAILY_RUN_TIME)}. «دیر شده» یعنی {grace} از نوبت
          گذشته؛ «خاموش» یعنی بیش از {t.n(CONSOLE_SILENT_HOURS)} ساعت.
        </>,
        <>
          Sync times (Tehran): <b className="font-bold">{syncTimes(' · ', t)}</b>, and the team’s
          daily run at {t.digits(CONSOLE_DAILY_RUN_TIME)}. “Late” means {grace} past a sync time;
          “off” means more than {t.n(CONSOLE_SILENT_HOURS)} hours.
        </>,
      )}
    </>
  );
}

/**
 * The computer's heartbeat bar (T-1906, D-456), on every console page and,
 * `compact`, above an agent's controls: the state as a shape and a word, when
 * the last sync was, what follows from it, and what waits in the queue. A
 * standing state, so `role="status"` and never an alert; nothing moves. The
 * live region is the state's word and sentence alone: the "… ago" beside it
 * and the sentence under it change with the clock and with every new render,
 * and are read when a person gets to them, not announced.
 *
 * `heartbeat` is `null` when the server did not answer, which is said as
 * that: neither "off" nor "never synced" is claimed without a time to rest
 * on. The queue's chips go when the counts could not be read; the sentences
 * stay.
 */
export function PcHeartbeat({
  heartbeat,
  now,
  compact = false,
}: {
  heartbeat: ConsoleHeartbeat | null;
  now: Date;
  compact?: boolean;
}) {
  const t = useT();
  const fresh = heartbeat === null ? null : freshness(heartbeat.loaded_at, now, t);
  const look: HeartbeatLook = fresh?.state ?? 'unread';
  const tone = HEARTBEAT_TONE[look];
  const word = fresh?.word ?? t('نامعلوم', 'Unknown');
  const title =
    fresh?.title ?? t('وضعیت رایانه خوانده نشد', 'The computer’s state could not be read');
  const since = fresh?.since ?? '';
  const detail =
    fresh?.detail ??
    t(
      'زمان آخرین هم‌گام‌سازی از سرور خوانده نشد؛ این یعنی نمی‌دانیم، نه این‌که رایانه خاموش است. صفحه را دوباره باز کنید.',
      'The time of the last sync could not be read from the server; that means we do not know, not that the computer is off. Open the page again.',
    );
  const heading = (
    <span className="block text-[0.9375rem] font-bold text-fg">
      <span role={compact ? undefined : 'status'}>
        <span className="me-2 inline-flex align-middle">
          <Badge tone={tone.badge}>{word}</Badge>
        </span>
        {title}
      </span>
      {since !== '' && ` ${since}`}
    </span>
  );
  if (compact)
    return (
      <div
        data-testid="pc-heartbeat-compact"
        data-state={look}
        className={`mb-3 flex items-start gap-3 rounded-control border border-s-[5px] px-3 py-2 ${tone.box}`}
      >
        <span className={`mt-0.5 ${tone.icon}`}>
          <HeartbeatIcon look={look} />
        </span>
        <div className="min-w-0 flex-1">{heading}</div>
      </div>
    );
  const queued = heartbeat?.queued ?? null;
  const more = (
    <>
      <p className="mt-0.5 text-[0.8125rem] text-muted">{detail}</p>
      {fresh !== null && (
        <>
          <ul className="mt-2 flex flex-wrap gap-x-2 gap-y-1.5">
            {fresh.state !== 'never' && queued !== null && (
              <>
                <li className={HEARTBEAT_CHIP}>
                  {t(
                    <>{t.n(queued.commands)} دستور در صف</>,
                    <>{plural(queued.commands, 'command')} queued</>,
                  )}
                </li>
                <li className={HEARTBEAT_CHIP}>
                  {t(
                    <>{t.n(queued.messages)} پیام در صف</>,
                    <>{plural(queued.messages, 'message')} queued</>,
                  )}
                </li>
              </>
            )}
            <li className={HEARTBEAT_CHIP}>
              {t(
                'مدل، تقویم و یادآورها بدون رایانه کار می‌کنند',
                'The model, the calendar and the reminders work without the computer',
              )}
            </li>
          </ul>
          <p className="mt-1.5 hidden text-xs text-caption md:block">
            <SyncSchedule />
          </p>
          <details className="mt-1.5 md:hidden">
            <summary className="min-h-6 cursor-pointer text-[0.8125rem] leading-6 font-semibold text-accent">
              {t('برنامه‌ی هم‌گام‌سازی', 'Sync times')}
            </summary>
            <p className="mt-1 text-xs text-caption">
              <SyncSchedule />
            </p>
          </details>
        </>
      )}
    </>
  );
  // T-2207: nothing is wrong and nothing is asked of the person, so it takes
  // one line, with the rest behind it. Every other state keeps its whole box.
  if (look === 'fresh')
    return (
      <div
        data-testid="pc-heartbeat"
        data-state={look}
        className={`rounded-tile border border-s-[5px] px-3 ${tone.box}`}
      >
        <details className="group">
          <summary className="flex min-h-touch cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
            <span className={tone.icon}>
              <HeartbeatIcon look={look} />
            </span>
            <span className="min-w-0 flex-1">{heading}</span>
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              className="size-4 flex-none text-muted group-open:rotate-180"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M5 8l5 5 5-5" />
            </svg>
          </summary>
          <div className="pb-3 ps-8">{more}</div>
        </details>
      </div>
    );
  return (
    <div
      data-testid="pc-heartbeat"
      data-state={look}
      className={`flex items-start gap-3.5 rounded-tile border border-s-[5px] px-4 py-3.5 ${tone.box}`}
    >
      <span className={`mt-0.5 ${tone.icon}`}>
        <HeartbeatIcon look={look} />
      </span>
      <div className="min-w-0 flex-1">
        {heading}
        {more}
      </div>
    </div>
  );
}

/**
 * A page's own heading (T-2206): one `h1` on every page, so a screen reader's
 * list of headings starts with where it is, and what the page is for beside it.
 */
export function PageTitle({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h1 className="text-xl font-bold text-fg">{children}</h1>
      {note !== undefined && <p className="max-w-measure text-sm text-muted">{note}</p>}
    </div>
  );
}

export function Card({
  title,
  children,
  action,
}: {
  title?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="rounded-card border border-default bg-surface p-4 md:p-5">
      {(title !== undefined || action !== undefined) && (
        <div className="mb-3 flex items-center justify-between gap-3">
          {title !== undefined && <h2 className="text-base font-bold text-fg">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

const SEVERITY_TONE: Record<ConsoleSeverity, string> = {
  critical: 'border-danger text-danger',
  major: 'border-warning text-warning',
  minor: 'border-strong text-muted',
  info: 'border-default text-caption',
};

export function Badge({
  children,
  tone = 'border-default text-muted',
}: {
  children: ReactNode;
  tone?: string;
}) {
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-pill border px-2 py-0.5 text-xs ${tone}`}
    >
      {children}
    </span>
  );
}

export function SeverityBadge({ severity }: { severity: ConsoleSeverity }) {
  const t = useT();
  return <Badge tone={SEVERITY_TONE[severity]}>{t(SEVERITY_WORDS[severity])}</Badge>;
}

export function Stat({
  label,
  value,
  tone = 'text-fg',
}: {
  label: string;
  value: ReactNode;
  tone?: string;
}) {
  return (
    <div className="rounded-tile bg-surface-raised p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-1 text-xl font-bold ${tone}`}>{value}</div>
    </div>
  );
}

/** A day under a bar: "27 Dec" on one line, where the whole month takes two. */
const shortDay = (iso: string, t: ConsoleT): string =>
  Number.isNaN(Date.parse(iso)) || t.lang === 'fa'
    ? t.when(iso, false)
    : t.date(new Date(iso), {
        timeZone: CONSOLE_SYNC_TIME_ZONE,
        day: 'numeric',
        month: 'short',
      });

/** Findings per run, newest at the inline end: a bar a run. */
export function RunsBars({ runs }: { runs: ConsoleAgent['runs'] }) {
  const t = useT();
  if (runs.length === 0)
    return (
      <p className="text-sm text-muted">{t('هنوز اجرایی ثبت نشده.', 'No run recorded yet.')}</p>
    );
  const most = Math.max(1, ...runs.map((run) => run.findings));
  // Many runs scroll inside their own box, not the page (T-1906: on a 375 px
  // phone the agent page went 72 px wide, and its heartbeat bar with it). The
  // box is laid out from its inline end, so it opens on the newest (T-2322).
  return (
    <div
      className="flex flex-row-reverse items-end gap-1.5 overflow-x-auto focus-visible:outline-2 focus-visible:outline-focus"
      style={{ minBlockSize: '7rem' }}
      data-testid="runs"
      role="group"
      aria-label={t(
        'نمودار اجراها؛ برای دیدن همه به پهلو بلغزانید',
        'Chart of the runs; swipe sideways to see them all',
      )}
      tabIndex={0}
    >
      {runs.map((run) => (
        <div key={run.at} className="flex min-w-6 flex-1 flex-col items-center justify-end gap-1">
          <span className="text-xs text-muted">{t.n(run.findings)}</span>
          <div
            className={
              run.status === 'failed'
                ? 'w-full rounded-t-sm bg-danger'
                : 'w-full rounded-t-sm bg-brand'
            }
            style={{ blockSize: `${Math.max(4, (run.findings / most) * 64)}px` }}
            title={t(
              `${t.when(run.at, false)}: ${t.n(run.findings)} یافته`,
              `${t.when(run.at, false)}: ${plural(run.findings, 'finding')}`,
            )}
          />
          {/* Two lines for every date, wrapped or not, so the bars stand on one line. */}
          <span className="min-h-[2lh] text-center text-xs text-caption">
            {shortDay(run.at, t)}
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * A finding's title (T-1908, D-456 point 3; the withheld title was decided
 * on 2026-11-22, T-1948): as written, in a `bdi` with the direction of its words, so a
 * title keeps its own whichever way the page runs; and for a security
 * finding whose detail is withheld, a fixed phrase in its place, whatever
 * the snapshot carries.
 */
export function FindingTitle({ finding }: { finding: ConsoleFinding }) {
  const t = useT();
  return titleWithheld(finding) ? (
    <span data-withheld="title">{t(WITHHELD_WORDS)}</span>
  ) : (
    <bdi dir={direction(finding.title)}>{finding.title}</bdi>
  );
}

/**
 * A finding's detail as the computer wrote it, its labelled paragraphs worded
 * in the page's language (T-1908): the evidence, the likely cause, the proposal, and a
 * person's triage line, which is the computer's own English and stays
 * left to right.
 */
export function FindingDetail({ detail }: { detail: string }) {
  const t = useT();
  const parts = findingParts(detail);
  const block = 'mt-1 whitespace-pre-wrap break-words text-sm text-muted';
  return (
    <>
      {parts.evidence !== '' && (
        <p {...written(parts.evidence)} className={block}>
          {parts.evidence}
        </p>
      )}
      {parts.cause !== '' && (
        <p className={block}>
          {t(
            <>
              علت احتمالی: <bdi dir={direction(parts.cause)}>{parts.cause}</bdi>
            </>,
            <>
              Likely cause: <bdi dir={direction(parts.cause)}>{parts.cause}</bdi>
            </>,
          )}
        </p>
      )}
      {parts.proposal !== '' && (
        <p className={block}>
          {t(
            <>
              پیشنهاد: <bdi dir={direction(parts.proposal)}>{parts.proposal}</bdi>
            </>,
            <>
              Proposal: <bdi dir={direction(parts.proposal)}>{parts.proposal}</bdi>
            </>,
          )}
        </p>
      )}
      {parts.triage !== '' && (
        <p dir="ltr" className="mt-1 break-words text-start text-xs text-caption">
          {parts.triage}
        </p>
      )}
    </>
  );
}

export function FindingRow({ finding }: { finding: ConsoleFinding }) {
  const t = useT();
  return (
    <li className="border-b border-default py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={finding.severity} />
        <Badge>{statusWords(finding.status, t)}</Badge>
        <span className="text-xs text-caption" dir="ltr">
          {finding.id}
        </span>
        <span className="text-xs text-caption">
          · {agentTitle(finding.agent, t)} · {t.when(finding.opened_at, false)}
        </span>
      </div>
      <p className="mt-1 text-sm font-bold text-fg">
        <FindingTitle finding={finding} />
      </p>
      {finding.detail === null ? (
        <p className="mt-1 text-xs text-caption">
          {t(
            'جزئیات این یافته‌ی امنیتی در کنسول نمایش داده نمی‌شود.',
            'The details of this security finding are not shown in the console.',
          )}
        </p>
      ) : (
        finding.detail !== '' && (
          <details className="mt-1">
            <summary className="cursor-pointer text-xs text-muted">
              {t('جزئیات', 'Details')}
            </summary>
            <FindingDetail detail={finding.detail} />
          </details>
        )
      )}
    </li>
  );
}

/** The arrow of a card that opens; `className` turns it when it is open. */
export function Chevron({ className }: { className: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className={`size-5 flex-none text-muted ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5 8l5 5 5-5" />
    </svg>
  );
}
