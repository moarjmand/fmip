import type { WatchdogCondition, WatchdogEventKind, WatchdogLevel } from '@fmip/contracts';
import { fa } from './ui';

/** The words of the server page (T-2274, D-566): Persian for every key the watchdog writes. */

const JOBS: Record<string, string> = {
  live: 'بازی‌های زنده',
  lineups: 'ترکیب‌ها',
  post_match: 'جزئیات پس از بازی',
  fixtures: 'برنامه‌ی بازی‌ها',
  standings: 'جدول‌ها',
  squads: 'فهرست بازیکنان',
  people_names: 'نام بازیکنان',
  kit_colours: 'رنگ پیراهن‌ها',
  player_seasons: 'آمار فصل بازیکنان',
  team_seasons: 'آمار فصل تیم‌ها',
  coaches: 'مربیان',
  transfers: 'نقل‌وانتقالات',
};

const QUEUES: Record<string, string> = {
  ingestion: 'دریافت داده',
  'ingestion-live': 'داده‌ی زنده',
  news: 'خبرها',
  'channel-post': 'پست کانال',
  'data-quality': 'کیفیت داده',
  'match-alerts': 'خبرکردن از بازی',
  'highlight-feed': 'ویدیوی گل‌ها',
  'box-score-feed': 'آمار بازی',
  'highlight-link-check': 'پیوند ویدیوها',
  'viewing-defaults': 'پخش تلویزیونی',
  settlement: 'امتیاز پیش‌بینی‌ها',
  'contributor-flags': 'نشان مشارکت',
  media: 'عکس‌ها',
  retention: 'پاک‌سازی دوره‌ای',
  'social-publishing': 'شبکه‌های اجتماعی',
  'social-insights': 'آمار پست‌های شبکه‌های اجتماعی',
  'console-reminders': 'یادآورهای کنسول',
  watchdog: 'خود نگهبان',
};

const NAMES: Record<string, string> = {
  server_cpu: 'پردازنده (ماندگار، ده دقیقه)',
  server_memory: 'حافظه (ماندگار، ده دقیقه)',
  server_disk: 'دیسک',
  live_feed: 'تازه‌ماندن بازی‌های زنده',
  request_budget: 'سهم روزانه‌ی درخواست به تأمین‌کننده',
  api_football_refused: 'پاسخ‌دادن API-Football',
  highlightly_budget: 'سهم روزانه‌ی Highlightly',
  highlightly_refused: 'پاسخ‌دادن Highlightly',
  http_5xx: 'خطای پاسخ‌های سایت (پنج دقیقه)',
  db_pool_wait: 'کارهایی که پشت پایگاه داده ماندند',
  model_service: 'سرویس مدل پیش‌بینی',
  elo_source: 'امتیازهای Club Elo',
  forecast_gap: 'بازی‌های ۴۸ ساعت آینده بدون پیش‌بینی',
  data_quality: 'تناقض در داده‌ی بازی‌های زنده',
  moderation_waiting: 'گزارش‌های منتظر ناظر',
  backup: 'پشتیبان روزانه',
  backup_size: 'فضای پشتیبان بیرون از سرور',
  restore_drill: 'تمرین بازگرداندن پشتیبان',
  person_adoption: 'تطبیق روزانه‌ی اشخاص',
  training_aliases: 'بررسی هفتگی نام‌های آموزش مدل',
  cloudflare_ranges: 'نشانی‌های Cloudflare',
};

export function conditionWords(key: string): string {
  const cut = key.indexOf(':');
  const kind = cut === -1 ? key : key.slice(0, cut);
  const target = cut === -1 ? '' : key.slice(cut + 1);
  switch (kind) {
    case 'ingest':
      return `دریافت: ${JOBS[target] ?? target}`;
    case 'jobs':
      return `کارهای ناموفق: ${QUEUES[target] ?? target}`;
    case 'backlog':
      return `صف انتظار: ${QUEUES[target] ?? target}`;
    case 'delivery':
      return target === 'email' ? 'فرستادن ایمیل' : 'فرستادن اعلان';
    case 'candidate':
      return `نسخه‌ی آزمایشی مدل ${target.split('@')[1] ?? target}`;
    default:
      return NAMES[key] ?? key;
  }
}

export type ConditionGroup = 'server' | 'site' | 'data' | 'jobs' | 'backup';

export const GROUP_WORDS: Record<ConditionGroup, string> = {
  server: 'سرور',
  site: 'سایت و سرویس‌ها',
  data: 'دریافت داده',
  jobs: 'کارهای پشت صحنه',
  backup: 'پشتیبان و نگهداری',
};

const BACKUP = new Set([
  'backup',
  'backup_size',
  'restore_drill',
  'person_adoption',
  'training_aliases',
  'cloudflare_ranges',
]);
const DATA = new Set([
  'live_feed',
  'request_budget',
  'api_football_refused',
  'highlightly_budget',
  'highlightly_refused',
  'data_quality',
]);

export function groupOf(key: string): ConditionGroup {
  if (key.startsWith('server_')) return 'server';
  if (BACKUP.has(key)) return 'backup';
  if (key.startsWith('ingest:') || DATA.has(key)) return 'data';
  if (key.startsWith('jobs:') || key.startsWith('backlog:') || key === 'db_pool_wait')
    return 'jobs';
  return 'site';
}

export const LEVEL_WORDS: Record<WatchdogLevel, string> = {
  ok: 'سالم',
  degraded: 'هشدار',
  failing: 'خراب',
  unknown: 'نامعلوم',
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

export const EVENT_WORDS: Record<WatchdogEventKind, string> = {
  raised: 'هشدار شروع شد',
  escalated: 'بدتر شد',
  eased: 'سبک‌تر شد',
  recovered: 'برطرف شد',
  unobservable: 'دیگر سنجیدنی نبود',
  observable: 'دوباره سنجیده شد',
};

/** Seconds as «۳ روز و ۴ ساعت»: the two largest units that are not zero. */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${fa(s)} ثانیه`;
  const minutes = Math.floor(s / 60);
  if (minutes < 60) return `${fa(minutes)} دقیقه`;
  const hours = Math.floor(minutes / 60);
  const two = (a: string, rest: number, unit: string) =>
    rest === 0 ? a : `${a} و ${fa(rest)} ${unit}`;
  if (hours < 24) return two(`${fa(hours)} ساعت`, minutes % 60, 'دقیقه');
  return two(`${fa(Math.floor(hours / 24))} روز`, hours % 24, 'ساعت');
}

/** Bytes in the binary units the server's own tools use. */
export function bytes(value: number): string {
  const units = ['بایت', 'کیلوبایت', 'مگابایت', 'گیگابایت'] as const;
  let n = value;
  let i = 0;
  while (Math.abs(n) >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${fa(i === 3 ? Math.round(n * 10) / 10 : Math.round(n))} ${units[i] ?? ''}`;
}

export const percentWords = (value: number): string => `${fa(Math.round(value * 10) / 10)}٪`;

export function observedWords(condition: WatchdogCondition): string {
  if (condition.observed === null) return '—';
  if (condition.threshold.unit === 'seconds') return duration(condition.observed);
  if (condition.threshold.unit === 'percent') return percentWords(condition.observed);
  return fa(condition.observed);
}
