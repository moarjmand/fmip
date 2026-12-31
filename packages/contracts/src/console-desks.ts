/**
 * The two decision desks of the agents console (T-2229, D-542): every open
 * question and every finding nobody has decided on waits on one person's
 * page, «منتظر تصمیم مصطفی» or «منتظر تصمیم محمد». The topic says whose it
 * is, by the maintainer's answers of 2026-12-24, one topic at a time; a
 * person's move to the other desk always wins over the topic.
 *
 * The rule is here once. The API applies it when it answers, so a snapshot
 * from before T-2229 is sorted too, and the web never sorts by itself.
 * Runtime values are on `@fmip/contracts/console`; the barrel has the types.
 */

export const CONSOLE_DESKS = ['mostafa', 'mohammad'] as const;
/** A desk's key, which is also its person's console username. */
export type ConsoleDesk = (typeof CONSOLE_DESKS)[number];

/** Each topic and whose desk it goes to. */
export const CONSOLE_DESK_OF_TOPIC = {
  web: 'mostafa',
  feature: 'mostafa',
  server: 'mostafa',
  search: 'mostafa',
  matches: 'mohammad',
  names: 'mohammad',
  news: 'mohammad',
  social: 'mohammad',
  marketing: 'mohammad',
  members: 'mohammad',
  model: 'mohammad',
  costs: 'mohammad',
  legal: 'mohammad',
  licences: 'mohammad',
} as const satisfies Record<string, ConsoleDesk>;
export type ConsoleDeskTopic = keyof typeof CONSOLE_DESK_OF_TOPIC;
export const CONSOLE_DESK_TOPICS = Object.keys(CONSOLE_DESK_OF_TOPIC) as ConsoleDeskTopic[];

export const isDeskTopic = (value: unknown): value is ConsoleDeskTopic =>
  typeof value === 'string' && Object.hasOwn(CONSOLE_DESK_OF_TOPIC, value);
export const isDesk = (value: unknown): value is ConsoleDesk =>
  (CONSOLE_DESKS as readonly unknown[]).includes(value);

/** The topic of what an agent raises when it names none itself. */
const TOPIC_OF_AGENT: ReadonlyMap<string, ConsoleDeskTopic> = new Map([
  ['architect', 'web'],
  ['business-adviser', 'legal'],
  ['chief-of-staff', 'web'],
  ['code-reviewer', 'web'],
  ['content-community', 'news'],
  ['crew-watch', 'web'],
  ['data-auditor', 'matches'],
  ['designer', 'feature'],
  ['growth-analyst', 'marketing'],
  ['marketing-manager', 'marketing'],
  ['model-scientist', 'model'],
  ['ops-release', 'server'],
  ['product-strategist', 'feature'],
  ['qa-engineer', 'web'],
  ['security', 'server'],
  ['seo-search', 'search'],
  ['social-media', 'social'],
]);

const FOOTBALL_SUBJECTS: readonly unknown[] = ['match', 'team', 'player', 'competition'];

/** A decision's topic: its own, else football data when it is about a match, a team, a player or a competition, else its asker's. */
export function topicOfDecision(decision: {
  topic?: unknown;
  subject?: unknown;
  from?: string | null;
}): ConsoleDeskTopic {
  if (isDeskTopic(decision.topic)) return decision.topic;
  if (FOOTBALL_SUBJECTS.includes(decision.subject)) return 'matches';
  return TOPIC_OF_AGENT.get(decision.from ?? '') ?? 'web';
}

/** A finding's topic: its own, else its agent's. */
export function topicOfFinding(finding: { topic?: unknown; agent: string }): ConsoleDeskTopic {
  if (isDeskTopic(finding.topic)) return finding.topic;
  return TOPIC_OF_AGENT.get(finding.agent) ?? 'web';
}

export const CONSOLE_DESK_ITEM_KINDS = ['decision', 'finding'] as const;
export type ConsoleDeskItemKind = (typeof CONSOLE_DESK_ITEM_KINDS)[number];

/** The newest move of an item to the desk it is on now. */
export interface ConsoleDeskMove {
  from: ConsoleDesk;
  to: ConsoleDesk;
  /** The console username of who moved it. */
  by: string;
  at: string;
  /** What they wrote for the other person, or null. */
  note: string | null;
}

/** `POST /console/desk-moves`: an open item handed to the other desk. */
export interface ConsoleDeskMoveRequest {
  kind: ConsoleDeskItemKind;
  target: string;
  to: ConsoleDesk;
  note?: string;
}

/** The longest note a move carries. */
export const CONSOLE_DESK_NOTE_MAX = 500;
