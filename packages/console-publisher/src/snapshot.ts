import type {
  ConsoleAgent,
  ConsoleAgentFlow,
  ConsoleAgentRun,
  ConsoleCommand,
  ConsoleDecision,
  ConsoleDecisionCategory,
  ConsoleDecisionEntity,
  ConsoleDecisionEntityKind,
  ConsoleDecisionEvidence,
  ConsoleDeskTopic,
  ConsoleFinding,
  ConsoleFindingCommandKind,
  ConsoleFindingStatus,
  ConsoleMemoryEntry,
  ConsoleMemorySource,
  ConsoleReport,
  ConsoleSeverity,
  ConsoleSnapshot,
} from '@fmip/contracts';
import { type SecurityLedger, withholdSecurity } from './redact.ts';

/**
 * The agents console's snapshot, built on the maintainer's computer (T-1699,
 * D-340): pure functions over what the files say, so they are tested on
 * fixtures and `publish.ts` only reads files and runs `ssh`.
 */

export const SNAPSHOT_SCHEMA = 1;

/**
 * How often each agent runs, as the daily run's prompt and the team charter's
 * "Schedules" have it (D-328, D-339, D-349). Weekly is Monday.
 */
export const DEFAULT_SCHEDULES: Record<string, string> = {
  'data-auditor': 'daily',
  'ops-release': 'daily',
  'qa-engineer': 'daily',
  'content-community': 'weekly',
  'social-media': 'weekly',
  'chief-of-staff': 'daily',
  'model-scientist': 'weekly',
  'marketing-manager': 'weekly',
  'seo-search': 'weekly',
  'growth-analyst': 'weekly',
  security: 'monthly',
  architect: 'monthly',
  'product-strategist': 'monthly',
  'business-adviser': 'monthly',
  'code-reviewer': 'on-demand',
  designer: 'on-demand',
  // Daily from the day the crew acts on the live site (T-2471).
  'crew-watch': 'on-demand',
};

/** Where each agent leaves its reports, relative to the ops folder's parent (`E:/FMIP`). */
export const REPORT_DIRS: Record<string, string> = {
  'data-auditor': 'data-audit/reports',
  'chief-of-staff': 'ops/brief',
};
export const reportDirOf = (agent: string): string => REPORT_DIRS[agent] ?? `ops/reports/${agent}`;

/** What a person changed in the console, kept on the computer between runs. */
export interface ConsoleState {
  agents: Record<string, { paused?: boolean; model?: string; schedule?: string }>;
  answers: Record<string, { answer: string; note: string; by: string; at: string }>;
  runRequests: { id: string; agent: string; requested_by: string; at: string }[];
  /** Triage commands taken from the server and not yet written to the findings files (T-1907). */
  triage: TriageRequest[];
  /** Accepted findings that still want their task row; the `task-row` step makes it (T-1907). */
  taskRows: TaskRowRequest[];
}

/** One `finding.accept`, `finding.reject` or `finding.snooze` as the computer took it. */
export interface TriageRequest {
  /** The command's id. */
  id: string;
  kind: ConsoleFindingCommandKind;
  finding: string;
  /** A reject's reason, as the person wrote it: data, never a command. */
  reason: string;
  /** A snooze's wake day. */
  until: string;
  /** The console username of who asked: the line's `by`. */
  by: string;
  /** Whether the server said the asker is the console's owner; a security finding needs it. */
  owner?: boolean;
  at: string;
}

/** An accepted finding waiting for its row in the backlog. */
export interface TaskRowRequest {
  finding: string;
  by: string;
  at: string;
  /** The accept command that asked for it. */
  command: string;
  /** The id its row was given, once the pull request exists and until it is on the finding. */
  task?: string;
  pull_request?: string;
  /** The outcome still owed to the server, when everything else is done and the report failed. */
  outcome?: string;
}

export const emptyState = (): ConsoleState => ({
  agents: {},
  answers: {},
  runRequests: [],
  triage: [],
  taskRows: [],
});

export interface AgentFile {
  name: string;
  description: string;
  model: string;
  tools: string[];
  memory: string | null;
  body: string;
}

/** An agent's file: its front matter and the instructions under it. */
export function parseAgentFile(text: string): AgentFile | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (match === null) return null;
  const fields = new Map<string, string>();
  for (const line of match[1]!.split(/\r?\n/)) {
    const at = line.indexOf(':');
    if (at > 0) fields.set(line.slice(0, at).trim(), line.slice(at + 1).trim());
  }
  const name = fields.get('name');
  if (name === undefined || name === '') return null;
  return {
    name,
    description: fields.get('description') ?? '',
    model: fields.get('model') ?? 'inherit',
    tools: (fields.get('tools') ?? '')
      .split(',')
      .map((tool) => tool.trim())
      .filter((tool) => tool !== ''),
    memory: fields.get('memory') ?? null,
    body: match[2] ?? '',
  };
}

const AREAS: { test: (tool: string) => boolean; area: string; level: 'read' | 'write' }[] = [
  {
    test: (t) => ['Read', 'Grep', 'Glob'].includes(t),
    area: 'Reads the repository and the ops files',
    level: 'read',
  },
  {
    test: (t) => ['Write', 'Edit', 'NotebookEdit'].includes(t),
    area: 'Writes its own reports and findings',
    level: 'write',
  },
  {
    test: (t) => t === 'Bash',
    area: 'Runs commands: scripts, git, and the server over ssh (read-only by the charter)',
    level: 'write',
  },
  {
    test: (t) => ['WebSearch', 'WebFetch'].includes(t),
    area: 'Searches and reads the web',
    level: 'read',
  },
  {
    test: (t) => t.startsWith('mcp__Claude_Browser__'),
    area: 'Opens the live site in the built-in browser',
    level: 'read',
  },
  {
    test: (t) => t.startsWith('Artifact'),
    area: 'Reads and writes the claude.ai pages (the desk)',
    level: 'write',
  },
  { test: (t) => t === 'Agent', area: 'Asks other agents', level: 'write' },
  { test: (t) => t === 'Skill', area: 'Uses the team skills', level: 'read' },
];

/** The agent's tools, grouped into what they let it do. */
export function accessOf(tools: readonly string[]): ConsoleAgent['access'] {
  const groups = new Map<string, { area: string; level: 'read' | 'write'; tools: string[] }>();
  for (const tool of tools) {
    const rule = AREAS.find((r) => r.test(tool)) ?? { area: 'Other tools', level: 'read' as const };
    const group = groups.get(rule.area) ?? { area: rule.area, level: rule.level, tools: [] };
    group.tools.push(tool.replace(/^mcp__Claude_Browser__/, 'browser.'));
    groups.set(rule.area, group);
  }
  return [...groups.values()];
}

/** The skills an agent's instructions name, out of those that exist, in the order it first names them. */
export function skillsOf(body: string, known: readonly string[]): string[] {
  return known
    .filter((skill) => skill !== 'team-charter')
    .map((skill) => ({ skill, at: body.search(new RegExp(`\\b${skill}\\b`)) }))
    .filter(({ at }) => at !== -1)
    .sort((a, b) => a.at - b.at)
    .map(({ skill }) => skill);
}

/** A skill's steps: the `### n. Step` headings under `## Steps`, or its `##` headings when it has none. */
export function stepsOf(skill: string): string[] {
  const lines = skill.split(/\r?\n/);
  const start = lines.findIndex((line) => /^##\s+Steps\b/.test(line));
  if (start !== -1) {
    const steps: string[] = [];
    for (const line of lines.slice(start + 1)) {
      if (/^##\s/.test(line)) break;
      const step = /^###\s+(?:\d+\.\s*)?(.+)$/.exec(line);
      if (step !== null) steps.push(step[1]!.trim());
    }
    if (steps.length > 0) return steps.slice(0, 10);
  }
  return lines
    .map((line) => /^##\s+(.+)$/.exec(line)?.[1]?.trim())
    .filter((heading): heading is string => heading !== undefined && !/^hard rules$/i.test(heading))
    .slice(0, 10);
}

export interface FindingLine {
  file: string;
  record: Record<string, unknown>;
}

const SEVERITIES: ConsoleSeverity[] = ['critical', 'major', 'minor', 'info'];
/** `planned`, `rejected` and `snoozed` are a person's triage (T-1907, D-456 point 2). */
const STATUSES: ConsoleFindingStatus[] = [
  'open',
  'fixed',
  'wontfix',
  'duplicate',
  'planned',
  'rejected',
  'snoozed',
];
const TRIAGED: readonly ConsoleFindingStatus[] = ['planned', 'rejected', 'snoozed'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/**
 * The team charter's own words for a closed finding (T-1870): `resolved` is a
 * fix someone re-checked, `accepted` is known and explained with nothing to do.
 * Every other charter status (`new`, `open`, `decide`, `fixed-unverified`)
 * still wants someone, so it stays open.
 */
const CHARTER_STATUSES: Readonly<Record<string, ConsoleFindingStatus>> = {
  resolved: 'fixed',
  accepted: 'wontfix',
};
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * Every finding once, the latest line of each id winning; files in date order.
 * A snoozed finding reads `open` again from its `until` day, as `finding.mjs`
 * reads it (T-1907); one whose line names no day was never put off. `today`
 * is the UTC day, given so a test fixes the clock.
 */
export function findingsFrom(
  lines: readonly FindingLine[],
  today: string = new Date().toISOString().slice(0, 10),
  topics: DeskTopicList = new Map(),
): ConsoleFinding[] {
  const byId = new Map<string, ConsoleFinding>();
  /** What the agent last saw, per id: a person's triage line says who decided, not what was seen. */
  const seen = new Map<string, string>();
  for (const { file, record } of lines) {
    const id = text(record.id);
    const agent = text(record.agent);
    if (id === '' || agent === '') continue;
    const severity = SEVERITIES.find((s) => s === record.severity) ?? 'info';
    const written =
      STATUSES.find((s) => s === record.status) ?? CHARTER_STATUSES[text(record.status)] ?? 'open';
    const until = DAY.test(text(record.until)) ? text(record.until) : null;
    const status = written === 'snoozed' && (until === null || until <= today) ? 'open' : written;
    const triage = text(record.by) !== '' && TRIAGED.includes(written);
    if (!triage) seen.set(id, text(record.evidence));
    const parts = [
      triage ? (seen.get(id) ?? '') : text(record.evidence),
      text(record.likely_cause) === '' ? '' : `Likely cause: ${text(record.likely_cause)}`,
      text(record.proposal) === '' ? '' : `Proposal: ${text(record.proposal)}`,
      triage ? `Triage: ${text(record.evidence)}` : '',
    ].filter((part) => part !== '');
    const previous = byId.get(id);
    byId.set(id, {
      id,
      agent,
      severity,
      status,
      title: text(record.title) || id,
      opened_at: previous?.opened_at ?? (text(record.first_seen) || file.slice(0, 10)),
      detail: parts.join('\n\n'),
      related: text(record.related) || null,
      task: text(record.task) || null,
      until: status === 'snoozed' ? until : null,
      triaged_by: TRIAGED.includes(status) ? text(record.by) || null : null,
      ...topicFor(id, record.topic ?? previous?.topic, topics),
    });
  }
  return [...byId.values()].sort(
    (a, b) => b.opened_at.localeCompare(a.opened_at) || a.id.localeCompare(b.id),
  );
}

/** One run a day per agent that left a finding or a report that day, newest first. */
export function runsOf(
  agent: string,
  findingDays: ReadonlyMap<string, number>,
  reportDays: readonly string[],
  days = 14,
): ConsoleAgentRun[] {
  const all = new Set([...findingDays.keys(), ...reportDays]);
  return [...all]
    .sort()
    .reverse()
    .slice(0, days)
    .map((day) => ({
      at: `${day}T08:00:00.000Z`,
      status: 'ok' as const,
      findings: findingDays.get(day) ?? 0,
      duration_seconds: null,
    }));
}

export interface ReportFile {
  agent: string;
  name: string;
  text: string;
}

/**
 * Reports newest first: the date from the file's name, the title from its first heading. The newest
 * `limit` of the whole team, and each agent's last one however old: a page that shows what one agent
 * said last must not read "none" because the others wrote since (T-2468 review).
 */
export function reportsFrom(files: readonly ReportFile[], limit = 60): ConsoleReport[] {
  const seen = new Set<string>();
  return files
    .map((file) => ({
      agent: file.agent,
      date: /^(\d{4}-\d{2}-\d{2})/.exec(file.name)?.[1] ?? '',
      title: /^#\s+(.+)$/m.exec(file.text)?.[1]?.trim() ?? file.name,
      path: `${reportDirOf(file.agent)}/${file.name}`,
      text: file.text,
    }))
    .filter((report) => report.date !== '')
    .sort((a, b) => b.date.localeCompare(a.date) || a.agent.localeCompare(b.agent))
    .filter((report, index) => {
      const last = !seen.has(report.agent);
      seen.add(report.agent);
      return index < limit || last;
    });
}

export interface DeskQuestion {
  id: string;
  q: string;
  context?: string;
  options?: { key: string; label: string; detail?: string }[];
  /** T-2137: `data` for a question on the site's football data or content. */
  category?: string;
  /** The legacy addressee: `teammate` marked a data question before `category` (T-2137). */
  for?: string;
  /** What it is mainly about: match, team, player, competition or other. */
  subject?: string;
  recommended?: string;
  raised?: string;
  from?: string;
  evidence?: unknown;
  entities?: unknown;
  /** T-2231 (D-542): what it is about, which says whose desk it goes to. */
  topic?: string;
}

/**
 * The contract's `CONSOLE_DESK_TOPICS`, repeated as `ENTITY_KINDS` below is;
 * the record's type fails the typecheck when the two part ways.
 */
const DESK_TOPICS: Record<ConsoleDeskTopic, true> = {
  web: true,
  feature: true,
  server: true,
  search: true,
  matches: true,
  names: true,
  news: true,
  social: true,
  marketing: true,
  members: true,
  model: true,
  costs: true,
  legal: true,
  licences: true,
};
export const deskTopic = (value: unknown): ConsoleDeskTopic | null =>
  typeof value === 'string' && Object.hasOwn(DESK_TOPICS, value)
    ? (value as ConsoleDeskTopic)
    : null;

/**
 * Topics given to questions and findings filed without one, by id
 * (`E:/FMIP/ops/desk/topics.json`): the files themselves are never rewritten.
 */
export type DeskTopicList = ReadonlyMap<string, ConsoleDeskTopic>;
export function deskTopicList(raw: unknown): DeskTopicList {
  const out = new Map<string, ConsoleDeskTopic>();
  for (const [id, value] of Object.entries(record(raw) ?? {})) {
    const topic = deskTopic(value);
    if (topic !== null) out.set(id, topic);
  }
  return out;
}
/** A topic as the snapshot carries it: the list's word, else the item's own, else nothing said. */
const topicFor = (id: string, own: unknown, list: DeskTopicList): { topic?: ConsoleDeskTopic } => {
  const topic = list.get(id) ?? deskTopic(own);
  return topic === null ? {} : { topic };
};

/**
 * The contract's `CONSOLE_DECISION_ENTITY_KINDS`, repeated: the publisher runs
 * under plain Node and takes only types from `@fmip/contracts`.
 */
const ENTITY_KINDS: readonly string[] = ['match', 'team', 'player', 'competition'];
const filled = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/** A data question's category (T-2137): `data` by name, or the legacy `"for": "teammate"`. */
export function deskCategory(question: DeskQuestion): ConsoleDecisionCategory {
  return question.category === 'data' || question.for === 'teammate' ? 'data' : 'product';
}

/** The entities a desk file names, each with a known kind, an id and a name; the rest dropped. */
export function deskEntities(raw: unknown): ConsoleDecisionEntity[] {
  if (!Array.isArray(raw)) return [];
  const out: ConsoleDecisionEntity[] = [];
  for (const item of raw) {
    const entry = record(item);
    const kind = filled(entry?.kind);
    const id = filled(entry?.id);
    const name = filled(entry?.name);
    if (kind === null || !ENTITY_KINDS.includes(kind) || id === null || name === null) continue;
    out.push({ kind: kind as ConsoleDecisionEntityKind, id, name });
  }
  return out;
}

/** The evidence a desk file gives: a label and an http(s) address or a file path; the rest dropped. */
export function deskEvidence(raw: unknown): ConsoleDecisionEvidence[] {
  if (!Array.isArray(raw)) return [];
  const out: ConsoleDecisionEvidence[] = [];
  for (const item of raw) {
    const entry = record(item);
    const label = filled(entry?.label);
    const url = filled(entry?.url);
    const path = filled(entry?.path);
    if (label === null) continue;
    if (url !== null && /^https?:\/\//i.test(url)) out.push({ label, url });
    else if (path !== null) out.push({ label, path });
  }
  return out;
}

/** What a question is mainly about: its own `subject`, else its first entity's kind, else `other`. */
function deskSubject(
  question: DeskQuestion,
  entities: readonly ConsoleDecisionEntity[],
): ConsoleDecisionEntityKind | 'other' {
  const own = question.subject;
  if (own !== undefined && (ENTITY_KINDS.includes(own) || own === 'other')) {
    return own as ConsoleDecisionEntityKind | 'other';
  }
  return entities[0]?.kind ?? 'other';
}

/** The desk's questions with whatever answer they have, from the desk or from the console. */
export function deskDecisions(
  questions: readonly DeskQuestion[],
  deskAnswers: Record<string, { choice: string; at: string; note?: string }>,
  state: ConsoleState,
  topics: DeskTopicList = new Map(),
): ConsoleDecision[] {
  const seen = new Set<string>();
  const out: ConsoleDecision[] = [];
  for (const question of questions) {
    if (seen.has(question.id)) continue;
    seen.add(question.id);
    const options = (question.options ?? []).map((o) => {
      const detail = filled(o.detail);
      return detail === null
        ? { key: o.key, label: o.label }
        : { key: o.key, label: o.label, detail };
    });
    const fromConsole = state.answers[question.id];
    const fromDesk = deskAnswers[question.id];
    const key = fromConsole?.answer ?? fromDesk?.choice ?? null;
    const entities = deskEntities(question.entities);
    const recommended = filled(question.recommended);
    out.push({
      id: question.id,
      title: question.q,
      status: key === null ? 'open' : 'decided',
      summary: question.context ?? '',
      options,
      answer: key === null ? null : (options.find((o) => o.key === key)?.label ?? key),
      decided_by: fromConsole?.by ?? (fromDesk === undefined ? null : 'the decision desk'),
      decided_at: fromConsole?.at ?? fromDesk?.at ?? null,
      category: deskCategory(question),
      subject: deskSubject(question, entities),
      recommended: options.some((o) => o.key === recommended) ? recommended : null,
      raised: /^\d{4}-\d{2}-\d{2}$/.test(question.raised ?? '') ? question.raised! : null,
      from: filled(question.from),
      evidence: deskEvidence(question.evidence),
      entities,
      note: filled(fromConsole?.note) ?? filled(fromDesk?.note),
      ...topicFor(question.id, question.topic, topics),
    });
  }
  return out.sort((a, b) =>
    a.status === b.status ? b.id.localeCompare(a.id) : a.status === 'open' ? -1 : 1,
  );
}

/** The record's newest decisions (`## D-NNN — title` and its status line). */
export function recordedDecisions(markdown: string, limit = 25): ConsoleDecision[] {
  const out: ConsoleDecision[] = [];
  const pattern = /^## (D-\d+) — (.+)$\r?\n\r?\n\*\*Status:\*\* ([^\n]+)/gm;
  for (const match of markdown.matchAll(pattern)) {
    const status = match[3]!.trim();
    out.push({
      id: match[1]!,
      title: match[2]!.trim(),
      status: 'decided',
      summary: status,
      options: [],
      answer: null,
      decided_by: /\(([^)]+)\)/.exec(status)?.[1] ?? null,
      decided_at: /(\d{4}-\d{2}-\d{2})/.exec(status)?.[1] ?? null,
    });
  }
  return out.sort((a, b) => Number(b.id.slice(2)) - Number(a.id.slice(2))).slice(0, limit);
}

export interface AgentInputs {
  file: AgentFile;
  skills: string[];
  steps: string[];
  memoryEntries: ConsoleMemoryEntry[];
  findingDays: ReadonlyMap<string, number>;
  reportDays: string[];
  /** How it works, for the console's schematic (`flow.ts`, D-352). */
  flow?: ConsoleAgentFlow;
}

/** One agent as the console shows it, its file and its history put together. */
export function agentOf(inputs: AgentInputs, state: ConsoleState): ConsoleAgent {
  const { file } = inputs;
  const override = state.agents[file.name] ?? {};
  const access = accessOf(file.tools);
  const sources: ConsoleMemorySource[] = [
    { kind: 'instructions', label: 'Its instructions', path: `.claude/agents/${file.name}.md` },
    { kind: 'project', label: 'The project rules', path: 'CLAUDE.md' },
    { kind: 'charter', label: 'The team charter', path: '.claude/skills/team-charter/SKILL.md' },
    ...inputs.skills.map((skill) => ({
      kind: 'skill' as const,
      label: `Skill: ${skill}`,
      path: `.claude/skills/${skill}/SKILL.md`,
    })),
    { kind: 'history', label: 'Its past findings', path: 'E:/FMIP/ops/findings/' },
    { kind: 'history', label: 'Its past reports', path: `E:/FMIP/${reportDirOf(file.name)}/` },
  ];
  if (file.memory !== null) {
    sources.push({
      kind: 'memory',
      label: 'Its own memory',
      path: `.claude/agent-memory/${file.name}/`,
    });
  }
  const outputs = [
    file.name === 'chief-of-staff'
      ? 'The daily brief and the desk questions'
      : 'Findings in E:/FMIP/ops/findings/',
    `Reports in E:/FMIP/${reportDirOf(file.name)}/`,
  ];
  return {
    name: file.name,
    description: file.description,
    model: override.model ?? file.model,
    tools: file.tools,
    access,
    skills: inputs.skills,
    schedule: override.schedule ?? DEFAULT_SCHEDULES[file.name] ?? 'on-demand',
    paused: override.paused ?? false,
    workflow: {
      inputs: [
        'The project rules and the charter',
        ...access.filter((a) => a.level === 'read').map((a) => a.area),
      ],
      steps: inputs.steps,
      outputs,
    },
    ...(inputs.flow === undefined ? {} : { flow: inputs.flow }),
    memory: { sources, entries: inputs.memoryEntries },
    runs: runsOf(file.name, inputs.findingDays, inputs.reportDays),
  };
}

/**
 * The snapshot as it leaves the computer. Every one passes `withholdSecurity`
 * here (T-1879, D-340): the detail of a security finding that is not resolved
 * or marked public, every text that quotes one by id, the security agent's
 * reports and its memory stay on the computer. `redact.ts` states the rule.
 */
export function snapshotOf(
  parts: Omit<ConsoleSnapshot, 'schema'>,
  ledger: SecurityLedger,
): ConsoleSnapshot {
  return { schema: SNAPSHOT_SCHEMA, ...withholdSecurity(parts, ledger) };
}

/**
 * A command applied to the console's state on the computer. A pause, a model,
 * a schedule and an answer are done at once; a run waits for the daily run,
 * or the console's hourly sync, to start the agent (`finish` false); a
 * finding's triage waits in `triage` for `applyTriage` (`finish` false).
 */
export function applyCommand(
  state: ConsoleState,
  command: ConsoleCommand,
  agents: readonly string[],
): { state: ConsoleState; finish: boolean; status: 'done' | 'failed'; outcome: string } {
  const next: ConsoleState = structuredClone(state);
  // T-1907: a triage command is kept here first, so it survives whatever happens
  // next; `applyTriage` writes it through `finding.mjs` and reports it.
  if (
    command.kind === 'finding.accept' ||
    command.kind === 'finding.reject' ||
    command.kind === 'finding.snooze'
  ) {
    (next.triage ??= []).push({
      id: command.id,
      kind: command.kind,
      finding: command.target,
      reason: command.payload.reason ?? '',
      until: command.payload.until ?? '',
      by: command.requested_by_username ?? '',
      owner: command.requested_by_owner === true,
      at: command.requested_at,
    });
    return {
      state: next,
      finish: false,
      status: 'done',
      outcome: 'Waiting to be written to the findings file.',
    };
  }
  const isAgent = agents.includes(command.target);
  const agent = (next.agents[command.target] ??= {});
  const failed = (outcome: string) => ({ state, finish: true, status: 'failed' as const, outcome });
  switch (command.kind) {
    case 'agent.pause':
    case 'agent.resume':
      if (!isAgent) return failed(`No agent ${command.target} on the computer.`);
      agent.paused = command.kind === 'agent.pause';
      return {
        state: next,
        finish: true,
        status: 'done',
        outcome: agent.paused
          ? 'Paused: the daily run skips it.'
          : 'Resumed: the daily run runs it again.',
      };
    case 'agent.model':
      if (!isAgent) return failed(`No agent ${command.target} on the computer.`);
      agent.model = command.payload.model;
      return {
        state: next,
        finish: true,
        status: 'done',
        outcome: `Runs on ${command.payload.model} from its next run.`,
      };
    case 'agent.schedule':
      if (!isAgent) return failed(`No agent ${command.target} on the computer.`);
      agent.schedule = command.payload.schedule;
      return {
        state: next,
        finish: true,
        status: 'done',
        outcome: `Scheduled ${command.payload.schedule}.`,
      };
    case 'agent.run':
      if (!isAgent) return failed(`No agent ${command.target} on the computer.`);
      next.runRequests.push({
        id: command.id,
        agent: command.target,
        requested_by: command.requested_by,
        at: command.requested_at,
      });
      return {
        state: next,
        finish: false,
        status: 'done',
        outcome: 'Waiting for the next sync to start it.',
      };
    case 'decision.answer':
      delete next.agents[command.target];
      next.answers[command.target] = {
        answer: command.payload.answer ?? '',
        note: command.payload.note ?? '',
        by: command.requested_by,
        at: command.requested_at,
      };
      return {
        state: next,
        finish: true,
        status: 'done',
        outcome: 'Answer recorded for the daily run.',
      };
  }
}

/** What `sync` does outside this file, so its order can be tested with stand-ins (T-1878). */
export interface SyncSteps {
  load(): ConsoleState;
  /** Takes the queued commands: the server marks them taken as it hands them over. */
  take(): ConsoleCommand[];
  save(state: ConsoleState): void;
  /** Reports one command's outcome to the server; may throw (ssh down, an older server). */
  finish(id: string, status: 'done' | 'failed', outcome: string): void;
  publish(state: ConsoleState): void;
  /**
   * Writes the triage commands the state holds to the findings files (T-1907,
   * `applyTriage`): the state without them, and each one's outcome to report.
   */
  triage?(state: ConsoleState): { state: ConsoleState; reports: CommandReport[] };
}

export interface CommandReport {
  id: string;
  status: 'done' | 'failed';
  outcome: string;
}

const COMMAND_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * The console's queued commands, applied on the computer (T-1878). Once the
 * server has handed the commands over it will not hand them over again, so
 * nothing after `take` may lose them: every command is applied and the state
 * saved BEFORE anything is reported back, and a report that fails is noted
 * and the next one still sent. `failures` names each thing that went wrong;
 * `sync` exits non-zero when there is one.
 */
export function syncCommands(
  steps: SyncSteps,
  agents: readonly string[],
): { state: ConsoleState; failures: string[] } {
  let state = steps.load();
  const taken = steps.take();
  const failures: string[] = [];
  const reports: CommandReport[] = [];
  for (const command of taken) {
    if (typeof command.id !== 'string' || !COMMAND_UUID.test(command.id)) {
      failures.push('A command without a UUID id was left out.');
      continue;
    }
    try {
      const applied = applyCommand(state, command, agents);
      state = applied.state;
      if (applied.finish)
        reports.push({ id: command.id, status: applied.status, outcome: applied.outcome });
    } catch (error) {
      // A kind this computer does not know: said to the console, the rest still applied.
      failures.push(`Command ${command.id} could not be applied: ${reasonOf(error)}`);
      reports.push({
        id: command.id,
        status: 'failed',
        outcome: 'The computer could not apply this command.',
      });
    }
  }
  steps.save(state);
  // T-1907: the triage commands are saved above before a line is written, and
  // the state without them is saved before any of them is reported.
  if (steps.triage !== undefined && (state.triage ?? []).length > 0) {
    try {
      const written = steps.triage(state);
      state = written.state;
      reports.push(...written.reports);
      steps.save(state);
    } catch (error) {
      failures.push(`The triage commands were not written: ${reasonOf(error)}`);
    }
  }
  for (const report of reports) {
    try {
      steps.finish(report.id, report.status, report.outcome);
    } catch (error) {
      failures.push(
        `Command ${report.id} was applied here (${report.status}), but its outcome did not reach the server: ${reasonOf(error)}`,
      );
    }
  }
  try {
    steps.publish(state);
  } catch (error) {
    failures.push(`The snapshot was not published: ${reasonOf(error)}`);
  }
  return { state, failures };
}
