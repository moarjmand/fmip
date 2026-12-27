import type { ConsoleBoardCard, ConsoleBoardColumn } from '@fmip/contracts';
import { CONSOLE_T, type ConsoleT, type Words } from '@/lib/console-lang';

/** The project board's words and order (T-2277): pure, so its rules are tested once. */

export const COLUMN_WORDS: Record<ConsoleBoardColumn, Words> = {
  backlog: { fa: 'ایده‌ها', en: 'Ideas' },
  next: { fa: 'برای انجام', en: 'To do' },
  doing: { fa: 'در دست انجام', en: 'In progress' },
  review: { fa: 'منتظر', en: 'Waiting' },
  done: { fa: 'انجام شد', en: 'Done' },
};

/** The open columns in the order they need a person: what is in hand comes first. */
export const OPEN_COLUMNS = ['doing', 'review', 'next', 'backlog'] as const;

export const COLUMN_HINTS: Record<(typeof OPEN_COLUMNS)[number], Words> = {
  doing: { fa: 'کاری در دست انجام نیست.', en: 'Nothing is in progress.' },
  review: { fa: 'چیزی منتظر نیست.', en: 'Nothing is waiting.' },
  next: { fa: 'کاری در نوبت نیست.', en: 'Nothing is queued.' },
  backlog: { fa: 'ایده‌ای ثبت نشده است.', en: 'No ideas recorded.' },
};

/** One tap to where a card usually goes next; anywhere else is in its editor. */
export const NEXT_STEP: Record<
  (typeof OPEN_COLUMNS)[number],
  { column: ConsoleBoardColumn; words: Words }
> = {
  backlog: { column: 'next', words: { fa: 'بگذار در نوبت', en: 'Queue it' } },
  next: { column: 'doing', words: { fa: 'شروع شد', en: 'Mark started' } },
  doing: { column: 'done', words: { fa: 'انجام شد', en: 'Mark done' } },
  review: { column: 'done', words: { fa: 'انجام شد', en: 'Mark done' } },
};

/** The English label keys the board was moved in with (T-1700), in words; any other is shown as written. */
const LABELS: Record<string, Words> = {
  owner: { fa: 'با خودمان', en: 'Ours' },
  business: { fa: 'کسب‌وکار', en: 'Business' },
  brand: { fa: 'برند', en: 'Brand' },
  dev: { fa: 'فنی', en: 'Technical' },
  model: { fa: 'مدل', en: 'Model' },
  data: { fa: 'داده', en: 'Data' },
  licensing: { fa: 'مجوز', en: 'Licensing' },
  provider: { fa: 'تأمین‌کننده', en: 'Provider' },
  redesign: { fa: 'طراحی', en: 'Design' },
  content: { fa: 'محتوا', en: 'Content' },
  legal: { fa: 'حقوقی', en: 'Legal' },
  news: { fa: 'خبر', en: 'News' },
  security: { fa: 'امنیت', en: 'Security' },
};

const PRIORITIES = {
  high: { fa: 'مهم', en: 'High' },
  medium: { fa: 'معمولی', en: 'Normal' },
  low: { fa: 'کم‌اهمیت', en: 'Low' },
} as const;
export type Priority = keyof typeof PRIORITIES;
const isPriority = (label: string): label is Priority => Object.hasOwn(PRIORITIES, label);

export const priorityOf = (labels: string[]): Priority | null => labels.find(isPriority) ?? null;
export const priorityWords = (priority: Priority, t: ConsoleT): string => t(PRIORITIES[priority]);
export const topicsOf = (labels: string[]): string[] => labels.filter((l) => !isPriority(l));
export const labelWords = (label: string, t: ConsoleT): string =>
  isPriority(label) ? t(PRIORITIES[label]) : t.or(LABELS[label], label);

/** The words a label is known by: Persian everywhere, and English on the English console alone. */
const languagesOf = (t: ConsoleT): readonly ConsoleT[] =>
  t.lang === 'fa' ? [CONSOLE_T.fa] : [CONSOLE_T.fa, CONSOLE_T.en];

/** What a person typed in the labels field, back to the stored keys. */
export function labelsFromWords(text: string, t: ConsoleT): string[] {
  const keys = new Map(
    [...Object.entries(PRIORITIES), ...Object.entries(LABELS)].flatMap(([key, words]) =>
      languagesOf(t).map((l) => [l(words).toLowerCase(), key] as const),
    ),
  );
  return [
    ...new Set(
      text
        .split(/[,،]/)
        .map((label) => label.trim())
        .filter((label) => label !== '')
        .map((label) => keys.get(label.toLowerCase()) ?? label),
    ),
  ];
}

const DAY_MS = 86_400_000;
/** A card in an open column nobody touched for this long is said to be so. */
export const QUIET_DAYS = 30;

/** Whole days since the card last changed, when that is long enough to say. */
export function quietDays(card: ConsoleBoardCard, now: number): number | null {
  if (card.column === 'done' || card.column === 'backlog') return null;
  const days = Math.floor((now - Date.parse(card.updated_at)) / DAY_MS);
  return days >= QUIET_DAYS ? days : null;
}

/** `today` is the reader's day, `YYYY-MM-DD`; a card due today is not late yet. */
export const isLate = (card: ConsoleBoardCard, today: string): boolean =>
  card.column !== 'done' && card.due_on !== null && card.due_on < today;

const RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

/** Within a column: late, then the nearest date, then priority, then its own place. */
export function byUrgency(today: string) {
  const rank = (card: ConsoleBoardCard) => RANK[priorityOf(card.labels) ?? 'medium'];
  return (x: ConsoleBoardCard, y: ConsoleBoardCard): number =>
    Number(isLate(y, today)) - Number(isLate(x, today)) ||
    (x.due_on ?? '9').localeCompare(y.due_on ?? '9') ||
    rank(x) - rank(y) ||
    x.position - y.position;
}

/** Persian text as people type it: Arabic letters, the half space and case do not matter. */
const plain = (text: string): string =>
  text
    .toLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200c\u200f\u200e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export interface BoardFilter {
  q: string;
  label: string;
  who: string;
}

export function matches(card: ConsoleBoardCard, filter: BoardFilter, t: ConsoleT): boolean {
  if (filter.label !== '' && !card.labels.includes(filter.label)) return false;
  if (filter.who !== '' && (card.assignee ?? '') !== filter.who) return false;
  if (filter.q === '') return true;
  const labels = card.labels.flatMap((l) => languagesOf(t).map((lang) => labelWords(l, lang)));
  const text = plain([card.title, card.body, ...labels].join(' '));
  return plain(filter.q)
    .split(' ')
    .every((word) => text.includes(word));
}
