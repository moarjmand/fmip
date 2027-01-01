import type { WatchdogCondition, WatchdogEventKind, WatchdogLevel } from '@fmip/contracts';
import { plural, type ConsoleT, type Words } from '@/lib/console-lang';

/** The words of the server page (T-2274, D-566): words for every key the watchdog writes. */

const JOBS: Record<string, Words> = {
  live: { fa: 'بازی‌های زنده', en: 'Live matches' },
  lineups: { fa: 'ترکیب‌ها', en: 'Line-ups' },
  post_match: { fa: 'جزئیات پس از بازی', en: 'Details after the match' },
  fixtures: { fa: 'برنامه‌ی بازی‌ها', en: 'Fixtures' },
  standings: { fa: 'جدول‌ها', en: 'Tables' },
  squads: { fa: 'فهرست بازیکنان', en: 'Squads' },
  people_names: { fa: 'نام بازیکنان', en: 'Player names' },
  kit_colours: { fa: 'رنگ پیراهن‌ها', en: 'Shirt colours' },
  player_seasons: { fa: 'آمار فصل بازیکنان', en: 'Player season figures' },
  team_seasons: { fa: 'آمار فصل تیم‌ها', en: 'Team season figures' },
  coaches: { fa: 'مربیان', en: 'Coaches' },
  transfers: { fa: 'نقل‌وانتقالات', en: 'Transfers' },
};

const QUEUES: Record<string, Words> = {
  ingestion: { fa: 'دریافت داده', en: 'Data ingestion' },
  'ingestion-live': { fa: 'داده‌ی زنده', en: 'Live data' },
  news: { fa: 'خبرها', en: 'News' },
  'channel-post': { fa: 'پست کانال', en: 'Channel post' },
  'data-quality': { fa: 'کیفیت داده', en: 'Data quality' },
  'match-alerts': { fa: 'خبرکردن از بازی', en: 'Match alerts' },
  'highlight-feed': { fa: 'ویدیوی گل‌ها', en: 'Goal videos' },
  'box-score-feed': { fa: 'آمار بازی', en: 'Match statistics' },
  'highlight-link-check': { fa: 'پیوند ویدیوها', en: 'Video links' },
  'viewing-defaults': { fa: 'پخش تلویزیونی', en: 'TV listings' },
  settlement: { fa: 'امتیاز پیش‌بینی‌ها', en: 'Prediction scoring' },
  'contributor-flags': { fa: 'نشان مشارکت', en: 'Contributor badge' },
  media: { fa: 'عکس‌ها', en: 'Photos' },
  retention: { fa: 'پاک‌سازی دوره‌ای', en: 'Regular clean-up' },
  'social-publishing': { fa: 'شبکه‌های اجتماعی', en: 'Social media' },
  'social-insights': { fa: 'آمار پست‌های شبکه‌های اجتماعی', en: 'Social posts’ figures' },
  practice: { fa: 'تمرین مدل پیش‌بینی', en: 'Forecast practice' },
  'console-reminders': { fa: 'یادآورهای کنسول', en: 'Console reminders' },
  watchdog: { fa: 'خود نگهبان', en: 'The watchdog itself' },
};

const NAMES: Record<string, Words> = {
  server_cpu: { fa: 'پردازنده (ماندگار، ده دقیقه)', en: 'Processor (sustained, ten minutes)' },
  server_memory: { fa: 'حافظه (ماندگار، ده دقیقه)', en: 'Memory (sustained, ten minutes)' },
  server_disk: { fa: 'دیسک', en: 'Disk' },
  live_feed: { fa: 'تازه‌ماندن بازی‌های زنده', en: 'Live matches staying fresh' },
  request_budget: {
    fa: 'سهم روزانه‌ی درخواست به تأمین‌کننده',
    en: 'Daily share of requests to the provider',
  },
  api_football_refused: { fa: 'پاسخ‌دادن API-Football', en: 'API-Football answering' },
  highlightly_budget: { fa: 'سهم روزانه‌ی Highlightly', en: 'Highlightly daily share' },
  highlightly_refused: { fa: 'پاسخ‌دادن Highlightly', en: 'Highlightly answering' },
  http_5xx: {
    fa: 'خطای پاسخ‌های سایت (پنج دقیقه)',
    en: 'Errors in the site’s answers (five minutes)',
  },
  db_pool_wait: { fa: 'کارهایی که پشت پایگاه داده ماندند', en: 'Work held up behind the database' },
  model_service: { fa: 'سرویس مدل پیش‌بینی', en: 'Forecast model service' },
  elo_source: { fa: 'امتیازهای Club Elo', en: 'Club Elo ratings' },
  forecast_gap: {
    fa: 'بازی‌های ۴۸ ساعت آینده بدون پیش‌بینی',
    en: 'Matches of the next 48 hours without a forecast',
  },
  data_quality: { fa: 'تناقض در داده‌ی بازی‌های زنده', en: 'Contradictions in live match data' },
  ingest_errors: {
    fa: 'خطای تکراری و تازه در دریافت داده',
    en: 'A new error repeating in the ingestion',
  },
  table_behind: { fa: 'جدول‌های عقب‌مانده از منبع', en: 'Tables behind the source' },
  stage_gap: {
    fa: 'مرحله‌ی ثبت‌نشده‌ی جام‌ها (هفت روز آینده)',
    en: 'Cup rounds with no stage (next seven days)',
  },
  moderation_waiting: { fa: 'گزارش‌های منتظر ناظر', en: 'Reports waiting for a moderator' },
  backup: { fa: 'پشتیبان روزانه', en: 'Daily backup' },
  backup_size: { fa: 'فضای پشتیبان بیرون از سرور', en: 'Off-server backup space' },
  restore_drill: { fa: 'تمرین بازگرداندن پشتیبان', en: 'Backup restore drill' },
  person_adoption: { fa: 'تطبیق روزانه‌ی اشخاص', en: 'Daily matching of people' },
  training_aliases: {
    fa: 'بررسی هفتگی نام‌های آموزش مدل',
    en: 'Weekly check of the model’s training names',
  },
  practice: {
    fa: 'تمرین مدل: داده‌ی بازی‌های آینده',
    en: 'Forecast practice: data of matches to come',
  },
  cloudflare_ranges: { fa: 'نشانی‌های Cloudflare', en: 'Cloudflare addresses' },
};

/** A key the console has no words for, as the watchdog wrote it. */
const asIs = (key: string): Words => ({ fa: key, en: key });

export function conditionWords(key: string, t: ConsoleT): string {
  const cut = key.indexOf(':');
  const kind = cut === -1 ? key : key.slice(0, cut);
  const target = cut === -1 ? '' : key.slice(cut + 1);
  switch (kind) {
    case 'ingest':
      return t(
        `دریافت: ${t(JOBS[target] ?? asIs(target))}`,
        `Ingestion: ${t(JOBS[target] ?? asIs(target))}`,
      );
    case 'jobs':
      return t(
        `کارهای ناموفق: ${t(QUEUES[target] ?? asIs(target))}`,
        `Failed jobs: ${t(QUEUES[target] ?? asIs(target))}`,
      );
    case 'backlog':
      return t(
        `صف انتظار: ${t(QUEUES[target] ?? asIs(target))}`,
        `Waiting queue: ${t(QUEUES[target] ?? asIs(target))}`,
      );
    case 'delivery':
      return target === 'email'
        ? t('فرستادن ایمیل', 'Sending e-mail')
        : t('فرستادن اعلان', 'Sending notifications');
    case 'candidate':
      return t(
        `نسخه‌ی آزمایشی مدل ${target.split('@')[1] ?? target}`,
        `Trial model version ${target.split('@')[1] ?? target}`,
      );
    default:
      return t(NAMES[key] ?? asIs(key));
  }
}

export type ConditionGroup = 'server' | 'site' | 'data' | 'jobs' | 'backup';

export const GROUP_WORDS: Record<ConditionGroup, Words> = {
  server: { fa: 'سرور', en: 'Server' },
  site: { fa: 'سایت و سرویس‌ها', en: 'Site and services' },
  data: { fa: 'دریافت داده', en: 'Data ingestion' },
  jobs: { fa: 'کارهای پشت صحنه', en: 'Background jobs' },
  backup: { fa: 'پشتیبان و نگهداری', en: 'Backup and upkeep' },
};

const BACKUP = new Set([
  'backup',
  'backup_size',
  'restore_drill',
  'person_adoption',
  'training_aliases',
  'practice',
  'cloudflare_ranges',
]);
const DATA = new Set([
  'live_feed',
  'request_budget',
  'api_football_refused',
  'highlightly_budget',
  'highlightly_refused',
  'data_quality',
  'ingest_errors',
  'table_behind',
  'stage_gap',
]);

export function groupOf(key: string): ConditionGroup {
  if (key.startsWith('server_')) return 'server';
  if (BACKUP.has(key)) return 'backup';
  if (key.startsWith('ingest:') || DATA.has(key)) return 'data';
  if (key.startsWith('jobs:') || key.startsWith('backlog:') || key === 'db_pool_wait')
    return 'jobs';
  return 'site';
}

export const LEVEL_WORDS: Record<WatchdogLevel, Words> = {
  ok: { fa: 'سالم', en: 'Healthy' },
  degraded: { fa: 'هشدار', en: 'Warning' },
  failing: { fa: 'خراب', en: 'Failing' },
  unknown: { fa: 'نامعلوم', en: 'Unknown' },
};

/**
 * A healthy state is quiet, so what needs a person stands out; `unknown` is
 * dashed: not knowing is neither good nor bad (rule 3).
 */
export const LEVEL_TONE: Record<WatchdogLevel, string> = {
  ok: 'border-default text-muted',
  degraded: 'border-warning text-warning',
  failing: 'border-danger text-danger',
  unknown: 'border-dashed border-strong text-muted',
};

export const EVENT_WORDS: Record<WatchdogEventKind, Words> = {
  raised: { fa: 'هشدار شروع شد', en: 'Warning started' },
  escalated: { fa: 'بدتر شد', en: 'Got worse' },
  eased: { fa: 'سبک‌تر شد', en: 'Eased' },
  recovered: { fa: 'برطرف شد', en: 'Recovered' },
  unobservable: { fa: 'دیگر سنجیدنی نبود', en: 'No longer measurable' },
  observable: { fa: 'دوباره سنجیده شد', en: 'Measured again' },
};

/** Seconds as «۳ روز و ۴ ساعت»: the two largest units that are not zero. */
export function duration(seconds: number, t: ConsoleT): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return t(`${t.n(s)} ثانیه`, plural(s, 'second'));
  const minutes = Math.floor(s / 60);
  if (minutes < 60) return t(`${t.n(minutes)} دقیقه`, plural(minutes, 'minute'));
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const and = (a: string, rest: number, b: string) =>
    rest === 0 ? a : t(`${a} و ${b}`, `${a} and ${b}`);
  const minuteWords = t(`${t.n(minutes % 60)} دقیقه`, plural(minutes % 60, 'minute'));
  if (hours < 24)
    return and(t(`${t.n(hours)} ساعت`, plural(hours, 'hour')), minutes % 60, minuteWords);
  return and(
    t(`${t.n(days)} روز`, plural(days, 'day')),
    hours % 24,
    t(`${t.n(hours % 24)} ساعت`, plural(hours % 24, 'hour')),
  );
}

/** Bytes in the binary units the server's own tools use. */
export function bytes(value: number, t: ConsoleT): string {
  const units = [
    t('بایت', 'bytes'),
    t('کیلوبایت', 'KB'),
    t('مگابایت', 'MB'),
    t('گیگابایت', 'GB'),
  ] as const;
  let n = value;
  let i = 0;
  while (Math.abs(n) >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${t.n(i === 3 ? Math.round(n * 10) / 10 : Math.round(n))} ${units[i] ?? ''}`;
}

export const percentWords = (value: number, t: ConsoleT): string =>
  t.percent(Math.round(value * 10) / 10);

export function observedWords(condition: WatchdogCondition, t: ConsoleT): string {
  if (condition.observed === null) return '—';
  if (condition.threshold.unit === 'seconds') return duration(condition.observed, t);
  if (condition.threshold.unit === 'percent') return percentWords(condition.observed, t);
  return t.n(condition.observed);
}
