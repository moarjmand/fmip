import type {
  ConsoleChecklistAssignee,
  ConsoleChecklistAuthorKind,
  ConsoleChecklistEvent,
  ConsoleChecklistItem,
  ConsoleChecklistList,
  ConsoleChecklistPerson,
  ConsoleChecklistStatus,
} from '@fmip/contracts';
import { CONSOLE_T, type ConsoleT, type Words } from '@/lib/console-lang';

/**
 * The pre-launch checklist's words and arithmetic (T-1840, D-428), shared by
 * the server-drawn page and its one client part: the lists' and statuses'
 * words, the tones that make a status readable at a glance, who an
 * assignee is, what a history row says, and progress. No React, no server.
 */

export const LIST_WORDS: Record<ConsoleChecklistList, { title: Words; short: Words }> = {
  friends: {
    title: {
      fa: 'فهرست بررسی پیش از راه‌اندازی برای خانواده و دوستان',
      en: 'Checklist before launch to family and friends',
    },
    short: { fa: 'خانواده و دوستان', en: 'Family and friends' },
  },
  public: {
    title: {
      fa: 'فهرست نهایی بررسی پیش از راه‌اندازی عمومی',
      en: 'Final checklist before the public launch',
    },
    short: { fa: 'راه‌اندازی عمومی', en: 'Public launch' },
  },
  // T-1994 (D-475): the agents' team's own review, written from the server's command line.
  readiness: {
    title: { fa: 'بازبینی تیم پیش از راه‌اندازی', en: 'The team’s review before launch' },
    short: { fa: 'بازبینی تیم', en: 'Team review' },
  },
};

export const STATUS_WORDS: Record<ConsoleChecklistStatus, Words> = {
  not_started: { fa: 'شروع نشده', en: 'Not started' },
  in_progress: { fa: 'در حال انجام', en: 'In progress' },
  blocked: { fa: 'مسدود', en: 'Blocked' },
  done: { fa: 'انجام شد', en: 'Done' },
  not_needed: { fa: 'لازم نیست', en: 'Not needed' },
};

/** A status's tone: the select's border and text, and the dot and bar beside it. */
export const STATUS_TONE: Record<
  ConsoleChecklistStatus,
  { control: string; dot: string; bar: string }
> = {
  not_started: { control: 'border-strong text-muted', dot: 'bg-caption', bar: 'bg-caption' },
  in_progress: { control: 'border-accent text-fg', dot: 'bg-accent', bar: 'bg-accent' },
  blocked: { control: 'border-danger text-danger', dot: 'bg-danger', bar: 'bg-danger' },
  // The theme's `success` is ink; the teal of a good rating reads as done in both themes.
  done: { control: 'border-rating-good text-fg', dot: 'bg-rating-good', bar: 'bg-rating-good' },
  not_needed: {
    control: 'border-default text-caption',
    dot: 'border border-strong bg-surface',
    bar: 'bg-surface-raised',
  },
};

export const AGENTS_WORDS: Words = { fa: 'تیم عامل‌ها (Claude)', en: 'Agent team (Claude)' };
export const NOBODY_WORDS: Words = { fa: 'بدون مسئول', en: 'No one assigned' };

/** Who wrote a note or made a change (D-475): the account's name, or the agents' team in words. */
export function byWords(
  kind: ConsoleChecklistAuthorKind,
  name: string,
  t: ConsoleT = CONSOLE_T.fa,
): string {
  return kind === 'agents' ? t(AGENTS_WORDS) : name;
}

/** Who an assignee is, in words; an account no longer on the list keeps a plain word. */
export function assigneeWords(
  assignee: ConsoleChecklistAssignee,
  people: readonly ConsoleChecklistPerson[],
  t: ConsoleT = CONSOLE_T.fa,
): string {
  if (assignee === null) return t(NOBODY_WORDS);
  if (assignee === 'agents') return t(AGENTS_WORDS);
  return (
    people.find((p) => p.id === assignee)?.display_name ?? t('حساب حذف‌شده', 'Deleted account')
  );
}

/** The `?who=` of an assignee: a username, `agents` or `none`. */
export function whoKey(
  assignee: ConsoleChecklistAssignee,
  people: readonly ConsoleChecklistPerson[],
): string {
  if (assignee === null) return 'none';
  if (assignee === 'agents') return 'agents';
  return people.find((p) => p.id === assignee)?.username ?? 'none';
}

/** One history row in a sentence: who did it is shown beside it. */
export function historyWords(
  event: ConsoleChecklistEvent,
  people: readonly ConsoleChecklistPerson[],
  sectionTitle: (id: string) => string,
  t: ConsoleT = CONSOLE_T.fa,
): string {
  const status = (value: string | null) =>
    value !== null && value in STATUS_WORDS
      ? t(STATUS_WORDS[value as ConsoleChecklistStatus])
      : '—';
  const digits = (value: string | null): string => (value === null ? '—' : t.n(Number(value)));
  switch (event.kind) {
    case 'created':
      return t('مورد را اضافه کرد', 'added the item');
    case 'retitled':
      return t(
        `متن را از «${event.previous ?? ''}» به «${event.next ?? ''}» تغییر داد`,
        `changed the text from “${event.previous ?? ''}” to “${event.next ?? ''}”`,
      );
    case 'sectioned':
      return t(
        `از بخش «${sectionTitle(event.previous ?? '')}» به «${sectionTitle(event.next ?? '')}» برد`,
        `moved it from “${sectionTitle(event.previous ?? '')}” to “${sectionTitle(event.next ?? '')}”`,
      );
    case 'status':
      return t(
        `وضعیت را از «${status(event.previous)}» به «${status(event.next)}» تغییر داد`,
        `changed the status from “${status(event.previous)}” to “${status(event.next)}”`,
      );
    case 'assigned':
      return t(
        `مسئول را از «${assigneeWords(event.previous, people, t)}» به «${assigneeWords(event.next, people, t)}» تغییر داد`,
        `changed the assignee from “${assigneeWords(event.previous, people, t)}” to “${assigneeWords(event.next, people, t)}”`,
      );
    case 'moved':
      return t(
        `جای مورد را در بخش از ${digits(event.previous)} به ${digits(event.next)} برد`,
        `moved the item in its section from ${digits(event.previous)} to ${digits(event.next)}`,
      );
    case 'removed':
      return t(
        `مورد را حذف کرد؛ دلیل: ${event.next ?? ''}`,
        `removed the item; reason: ${event.next ?? ''}`,
      );
  }
}

export interface Progress {
  /** Items counted: all but «لازم نیست». */
  counted: number;
  done: number;
  /** Whole percent of the counted items done; 0 when nothing is counted. */
  percent: number;
  by: Record<ConsoleChecklistStatus, number>;
}

/** Done of the items that count; «لازم نیست» leaves the count, so it never holds a list back. */
export function progressOf(items: readonly Pick<ConsoleChecklistItem, 'status'>[]): Progress {
  const by: Record<ConsoleChecklistStatus, number> = {
    not_started: 0,
    in_progress: 0,
    blocked: 0,
    done: 0,
    not_needed: 0,
  };
  for (const item of items) by[item.status] += 1;
  const counted = items.length - by.not_needed;
  return {
    counted,
    done: by.done,
    percent: counted === 0 ? 0 : Math.floor((by.done * 100) / counted),
    by,
  };
}
