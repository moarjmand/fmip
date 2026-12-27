import type {
  ConsoleCommand,
  ConsoleDecision,
  ConsoleDesk,
  ConsoleDeskMove,
  ConsoleDeskTopic,
  ConsoleFinding,
  ConsoleMe,
  ConsoleSnapshot,
} from '@fmip/contracts';
import {
  CONSOLE_DESK_OF_TOPIC,
  CONSOLE_DESK_TOPICS,
  isDeskTopic,
  topicOfDecision,
  topicOfFinding,
} from '@fmip/contracts/console';
import { CONSOLE_T, type ConsoleT, type Words } from '@/lib/console-lang';
import { matchesSearch, triageGroup } from './triage';

/**
 * The two decision desks (T-2230, D-542), the pure part: «منتظر تصمیم مصطفی»
 * and «منتظر تصمیم محمد», what each holds, and the address of a filtered
 * view. Whose desk an item is on is the API's word (`desk`, `topic`,
 * `moved`); an answer from an API that does not say so yet falls back on the
 * same contract rule. No React, so the pages and the specs share it.
 */

export const DESK_PERSON: Record<ConsoleDesk, Words> = {
  mostafa: { fa: 'مصطفی', en: 'Mostafa' },
  mohammad: { fa: 'محمد', en: 'Mohammad' },
};
export const DESK_TITLE: Record<ConsoleDesk, Words> = {
  mostafa: { fa: 'منتظر تصمیم مصطفی', en: 'Waiting for Mostafa' },
  mohammad: { fa: 'منتظر تصمیم محمد', en: 'Waiting for Mohammad' },
};
export const otherDesk = (desk: ConsoleDesk): ConsoleDesk =>
  desk === 'mostafa' ? 'mohammad' : 'mostafa';

export const TOPIC_WORDS: Record<ConsoleDeskTopic, Words> = {
  web: { fa: 'توسعه و خطای سایت', en: 'Site work and bugs' },
  feature: { fa: 'ویژگی و طراحی', en: 'Features and design' },
  server: { fa: 'امنیت و سرور', en: 'Security and server' },
  search: { fa: 'گوگل و سئو', en: 'Google and SEO' },
  matches: { fa: 'بازی‌ها و بازیکنان', en: 'Matches and players' },
  names: { fa: 'نام فارسی و رنگ باشگاه‌ها', en: 'Persian names and club colours' },
  news: { fa: 'خبر', en: 'News' },
  social: { fa: 'شبکه‌های اجتماعی', en: 'Social media' },
  marketing: { fa: 'بازاریابی و رشد', en: 'Marketing and growth' },
  members: { fa: 'اعضا و انجمن', en: 'Members and community' },
  model: { fa: 'مدل پیش‌بینی', en: 'Forecast model' },
  costs: { fa: 'هزینه و قرارداد', en: 'Costs and contracts' },
  legal: { fa: 'حقوقی و حریم خصوصی', en: 'Legal and privacy' },
  licences: { fa: 'مجوز داده و عکس', en: 'Data and photo licences' },
};

/** The topics that come to a desk by themselves, in the contract's order. */
export const topicsOf = (desk: ConsoleDesk): ConsoleDeskTopic[] =>
  CONSOLE_DESK_TOPICS.filter((topic) => CONSOLE_DESK_OF_TOPIC[topic] === desk);

/** A console person's name where they are one of the two; any other username as it is. */
export const personWords = (username: string, t: ConsoleT = CONSOLE_T.fa): string =>
  username === 'mostafa' || username === 'mohammad' ? t(DESK_PERSON[username]) : username;

/** The desk of the person who is signed in; the owner's for an account that is neither. */
export const deskOfPerson = (me: Pick<ConsoleMe, 'username'> | null): ConsoleDesk =>
  me?.username === 'mohammad' ? 'mohammad' : 'mostafa';

export const decisionTopic = (d: ConsoleDecision): ConsoleDeskTopic => topicOfDecision(d);
export const decisionDesk = (d: ConsoleDecision): ConsoleDesk =>
  d.desk ?? CONSOLE_DESK_OF_TOPIC[topicOfDecision(d)];
export const findingTopic = (f: ConsoleFinding): ConsoleDeskTopic => topicOfFinding(f);
export const findingDesk = (f: ConsoleFinding): ConsoleDesk =>
  f.desk ?? CONSOLE_DESK_OF_TOPIC[topicOfFinding(f)];

/** Whether a move is still news: an item handed back to its own desk without a note is not. */
export const moveToSay = (
  moved: ConsoleDeskMove | null | undefined,
  topic: ConsoleDeskTopic,
): ConsoleDeskMove | null =>
  moved != null && (moved.note !== null || moved.to !== CONSOLE_DESK_OF_TOPIC[topic])
    ? moved
    : null;

/**
 * Whose history a decided question is in: the person who decided it when the
 * record names one of the two, else the desk its topic gives.
 */
export function historyDesk(decision: ConsoleDecision): ConsoleDesk {
  const by = decision.decided_by ?? '';
  if (/^(teammate\b|mohammad$|محمد$|هم‌تیمی$)/i.test(by)) return 'mohammad';
  if (/^(maintainer\b|mostafa$|مصطفی$)/i.test(by)) return 'mostafa';
  return decisionDesk(decision);
}

/** The answer a person gave that the computer has not applied yet (queued or taken), if any. */
export function pendingAnswer(
  decision: ConsoleDecision,
  commands: readonly ConsoleCommand[],
): ConsoleCommand | null {
  return (
    commands.find(
      (c) =>
        c.kind === 'decision.answer' &&
        c.target === decision.id &&
        (c.status === 'queued' || c.status === 'taken'),
    ) ?? null
  );
}

export interface DeskFilter {
  topic: ConsoleDeskTopic | 'all';
  q: string;
}

export interface DeskView {
  /** Open questions with no answer yet, the longest waiting first. */
  questions: ConsoleDecision[];
  /** Undecided findings that are critical or major, the most severe and newest first. */
  important: ConsoleFinding[];
  /** The other undecided findings, in the same order. */
  minor: ConsoleFinding[];
  /** Answered or triaged already, waiting for the computer. */
  answered: { questions: ConsoleDecision[]; findings: ConsoleFinding[] };
}

const RANK = { critical: 0, major: 1, minor: 2, info: 3 } as const;

const questionMatches = (d: ConsoleDecision, q: string): boolean => {
  const text = `${d.id} ${d.title} ${d.summary}`.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
};

/** What waits on a desk, through the filter. */
export function deskView(
  snapshot: Pick<ConsoleSnapshot, 'decisions' | 'findings'>,
  commands: readonly ConsoleCommand[],
  desk: ConsoleDesk,
  filter: DeskFilter = { topic: 'all', q: '' },
): DeskView {
  const inTopic = (topic: ConsoleDeskTopic) => filter.topic === 'all' || filter.topic === topic;
  const questions = snapshot.decisions
    .filter(
      (d) =>
        d.status === 'open' &&
        decisionDesk(d) === desk &&
        inTopic(decisionTopic(d)) &&
        questionMatches(d, filter.q),
    )
    .sort((a, b) => (a.raised ?? '9999').localeCompare(b.raised ?? '9999'));
  const findings = snapshot.findings
    .filter(
      (f) =>
        triageGroup(f) === 'needs' &&
        findingDesk(f) === desk &&
        inTopic(findingTopic(f)) &&
        matchesSearch(f, filter.q),
    )
    .sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.opened_at.localeCompare(a.opened_at));
  const free = findings.filter((f) => f.pending == null);
  return {
    questions: questions.filter((d) => pendingAnswer(d, commands) === null),
    important: free.filter((f) => RANK[f.severity] <= 1),
    minor: free.filter((f) => RANK[f.severity] > 1),
    answered: {
      questions: questions.filter((d) => pendingAnswer(d, commands) !== null),
      findings: findings.filter((f) => f.pending != null),
    },
  };
}

/** The menu's count: the questions and the important findings (the API counts the same). */
export const deskWaiting = (view: DeskView): number =>
  view.questions.length + view.important.length;

/** The badge of a count that was not read: the same sign in both languages, so the menu knows it. */
export const UNREAD_BADGE = '؟';

/** A count beside a menu link: none at zero, and «؟» where it could not be read, never none (rule 3). */
export const menuBadge = (
  count: number | null | undefined,
  label: string,
  t: ConsoleT = CONSOLE_T.fa,
): { badge: string | null; badgeLabel: string } =>
  count == null
    ? {
        badge: UNREAD_BADGE,
        badgeLabel: t(`تعداد ${label} خوانده نشد`, `the number of ${label} could not be read`),
      }
    : { badge: count > 0 ? t.n(count) : null, badgeLabel: label };

/**
 * Each topic with something on the desk, most first. The counts are of what
 * `deskWaiting` counts, so the topics add up to the number beside the desk's
 * name; a topic with minor findings alone is listed at 0.
 */
export function topicCounts(view: DeskView): { topic: ConsoleDeskTopic; count: number }[] {
  const counts = new Map<ConsoleDeskTopic, number>();
  const add = (topic: ConsoleDeskTopic, by: number) =>
    counts.set(topic, (counts.get(topic) ?? 0) + by);
  view.questions.forEach((d) => add(decisionTopic(d), 1));
  view.important.forEach((f) => add(findingTopic(f), 1));
  view.minor.forEach((f) => add(findingTopic(f), 0));
  return [...counts].map(([topic, count]) => ({ topic, count })).sort((a, b) => b.count - a.count);
}

/** A desk's decided questions, newest first as the snapshot has them. */
export const deskHistory = (
  decisions: readonly ConsoleDecision[],
  desk: ConsoleDesk,
  filter: DeskFilter,
): ConsoleDecision[] =>
  decisions.filter(
    (d) =>
      d.status === 'decided' &&
      historyDesk(d) === desk &&
      (filter.topic === 'all' || filter.topic === decisionTopic(d)) &&
      questionMatches(d, filter.q),
  );

export interface DeskQuery extends DeskFilter {
  show: 'open' | 'decided';
  /** The page of the important findings, of the minor ones, and of the history; empty is the first. */
  important: string;
  minor: string;
  page: string;
}

const one = (value: string | string[] | undefined): string =>
  typeof value === 'string' ? value : '';

export function deskQueryOf(query: Record<string, string | string[] | undefined>): DeskQuery {
  const topic = one(query.topic);
  return {
    show: one(query.show) === 'decided' ? 'decided' : 'open',
    topic: isDeskTopic(topic) ? topic : 'all',
    q: one(query.q).trim().slice(0, 100),
    important: one(query.important),
    minor: one(query.minor),
    page: one(query.page),
  };
}

/** The console path of a desk's view, with only what differs from the default. */
export function deskHref(desk: ConsoleDesk, query: Partial<DeskQuery> = {}): string {
  const params = new URLSearchParams();
  if (query.show === 'decided') params.set('show', 'decided');
  if (query.topic !== undefined && query.topic !== 'all') params.set('topic', query.topic);
  if (query.q) params.set('q', query.q);
  for (const key of ['important', 'minor', 'page'] as const) {
    const page = query[key];
    // The minor findings are folded until a page of theirs is asked for, the first included.
    if (page !== undefined && page !== '' && (page !== '1' || key === 'minor'))
      params.set(key, page);
  }
  const text = params.toString();
  return text === '' ? `/desk/${desk}` : `/desk/${desk}?${text}`;
}
