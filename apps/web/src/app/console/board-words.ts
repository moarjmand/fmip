import type { ConsoleBoardCard, ConsoleBoardColumn } from '@fmip/contracts';

/** The project board's words and order (T-2277): pure, so its rules are tested once. */

export const COLUMN_WORDS: Record<ConsoleBoardColumn, string> = {
  backlog: 'ایده‌ها',
  next: 'برای انجام',
  doing: 'در دست انجام',
  review: 'منتظر',
  done: 'انجام شد',
};

/** The open columns in the order they need a person: what is in hand comes first. */
export const OPEN_COLUMNS = ['doing', 'review', 'next', 'backlog'] as const;

export const COLUMN_HINTS: Record<(typeof OPEN_COLUMNS)[number], string> = {
  doing: 'کاری در دست انجام نیست.',
  review: 'چیزی منتظر نیست.',
  next: 'کاری در نوبت نیست.',
  backlog: 'ایده‌ای ثبت نشده است.',
};

/** One tap to where a card usually goes next; anywhere else is in its editor. */
export const NEXT_STEP: Record<
  (typeof OPEN_COLUMNS)[number],
  { column: ConsoleBoardColumn; words: string }
> = {
  backlog: { column: 'next', words: 'بگذار در نوبت' },
  next: { column: 'doing', words: 'شروع شد' },
  doing: { column: 'done', words: 'انجام شد' },
  review: { column: 'done', words: 'انجام شد' },
};

/** The English label keys the board was moved in with (T-1700), in words; any other is shown as written. */
const LABELS: Record<string, string> = {
  owner: 'با خودمان',
  business: 'کسب‌وکار',
  brand: 'برند',
  dev: 'فنی',
  model: 'مدل',
  data: 'داده',
  licensing: 'مجوز',
  provider: 'تأمین‌کننده',
  redesign: 'طراحی',
  content: 'محتوا',
  legal: 'حقوقی',
  news: 'خبر',
  security: 'امنیت',
};

const PRIORITIES = { high: 'مهم', medium: 'معمولی', low: 'کم‌اهمیت' } as const;
export type Priority = keyof typeof PRIORITIES;
const isPriority = (label: string): label is Priority => Object.hasOwn(PRIORITIES, label);

export const priorityOf = (labels: string[]): Priority | null => labels.find(isPriority) ?? null;
export const priorityWords = (priority: Priority): string => PRIORITIES[priority];
export const topicsOf = (labels: string[]): string[] => labels.filter((l) => !isPriority(l));
export const labelWords = (label: string): string =>
  isPriority(label) ? PRIORITIES[label] : (LABELS[label] ?? label);

/** What a person typed in the labels field, back to the stored keys. */
export function labelsFromWords(text: string): string[] {
  const keys = new Map(
    [...Object.entries(PRIORITIES), ...Object.entries(LABELS)].map(([key, words]) => [words, key]),
  );
  return [
    ...new Set(
      text
        .split(/[,،]/)
        .map((label) => label.trim())
        .filter((label) => label !== '')
        .map((label) => keys.get(label) ?? label),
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

export function matches(card: ConsoleBoardCard, filter: BoardFilter): boolean {
  if (filter.label !== '' && !card.labels.includes(filter.label)) return false;
  if (filter.who !== '' && (card.assignee ?? '') !== filter.who) return false;
  if (filter.q === '') return true;
  const text = plain([card.title, card.body, ...card.labels.map(labelWords)].join(' '));
  return plain(filter.q)
    .split(' ')
    .every((word) => text.includes(word));
}
