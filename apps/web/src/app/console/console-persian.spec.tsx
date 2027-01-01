import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  CONSOLE_FLOW_INPUTS,
  CONSOLE_FLOW_LIMITS,
  CONSOLE_FLOW_OUTPUTS,
  CONSOLE_FLOW_READERS,
  CONSOLE_FLOW_TRIGGERS,
  type ConsoleAgent,
  type ConsoleAgentFlow,
  type ConsoleRequestDetail,
  type ConsoleRequestEvent,
  type ConsoleRequestImage,
  type ConsoleSnapshot,
} from '@fmip/contracts';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONSOLE_T, consoleLangOf } from '@/lib/console-lang';
import { CALENDAR, CALENDAR_PUSH } from './calendar.fixture';
import { CANVAS, TEAMMATE_EMPTY } from './canvas.fixture';
import { CHECKLIST } from './checklist.fixture';
import { ConsoleLangProvider } from './lang-context';
import {
  MODEL_LAB,
  MODEL_LAB_DECEMBER,
  MODEL_REPORT,
  MODEL_REPORT_DECEMBER,
} from './model-report.fixture';
import {
  COMPARISONS,
  COMPETITORS,
  NOTES,
  OURS,
  THEIRS,
  pageAnswer,
  pictureOf,
  uuid,
} from './competitors.fixture';
import { MEMBER_ROWS, memberAnswer, membersAnswer } from './members.fixture';
import { judged, practiceAnswer, row as practiceRow, runOf, setting } from './practice.fixture';
import { PROVIDERS } from './providers.fixture';
import { condition, serverReport } from './server-report.fixture';
import { crewActsAnswer, crewAnswer, crewContactsAnswer, crewMemberAnswer } from './crew.fixture';
import { ROBOTS, robotAnswer, robotsAnswer } from './robots.fixture';
import { orderAnswer, siteInTrouble } from './site.fixture';
import { SOCIAL_VIDEO_VIEW, SOCIAL_VIEW } from './social.fixture';
import {
  INSIGHTS,
  INSIGHTS_EMPTY,
  INSIGHTS_OLD,
  INSIGHTS_REFUSED,
  POSTS,
} from './social-insights.fixture';

/**
 * The console is Persian, with English a button away (T-1725, D-352; T-2299,
 * D-584), and each agent page draws how the agent works. Every console page
 * is rendered on fixtures whose free text is Persian, while the English the API and the publisher really send
 * (access areas, memory labels, audit actions, command outcomes, who
 * decided, an agent's English description) goes through as it does in
 * production; a Latin word outside `dir="ltr"` that is not a technical term
 * fails the scan. Then every page is rendered in English, where the only
 * Persian left is what the fixtures say: people's and agents' own words.
 */

/** Every key the watchdog writes a condition under, so each has its Persian name (T-2274). */
const CONDITION_KEYS = [
  'server_cpu',
  'server_memory',
  'server_disk',
  'live_feed',
  'request_budget',
  'api_football_refused',
  'highlightly_budget',
  'highlightly_refused',
  'http_5xx',
  'db_pool_wait',
  'model_service',
  'elo_source',
  'forecast_gap',
  'data_quality',
  'moderation_waiting',
  'backup',
  'backup_size',
  'restore_drill',
  'person_adoption',
  'training_aliases',
  'practice',
  'ingest_errors',
  'table_behind',
  'stage_gap',
  'cloudflare_ranges',
  'ingest:live',
  'ingest:lineups',
  'ingest:post_match',
  'ingest:fixtures',
  'jobs:ingestion',
  'jobs:social-publishing',
  'jobs:news',
  'backlog:media',
  'backlog:settlement',
  'delivery:email',
  'delivery:push',
  'candidate:dixon-coles-elo@0.9.0',
];

const fixtures = vi.hoisted(() => ({
  /** The language the browser asks for; undefined is a browser that never chose. */
  lang: undefined as 'en' | undefined,
  snapshot: null as unknown,
  invitationOk: true,
  social: null as unknown,
  /** T-2334: null is the API not answering. */
  insights: null as unknown,
  // T-1906: `undefined` is the API not answering.
  heartbeat: undefined as unknown,
  model: undefined as unknown,
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'fmip_console_lang' && fixtures.lang !== undefined
        ? { name, value: fixtures.lang }
        : undefined,
    set: () => undefined,
  }),
  headers: async () => new Headers(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/findings',
  useRouter: () => ({ refresh: () => undefined }),
  useSearchParams: () => null,
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: () => {
    throw new Error('NEXT_REDIRECT');
  },
}));
vi.mock('@/app/console/console-link', () => ({
  ConsoleLink: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/console-actions', () => {
  const action = async () => ({ error: null, done: null });
  return {
    signIn: action,
    signOut: async () => undefined,
    acceptInvitation: action,
    actOnMember: action,
    searchMembers: action,
    queueCommand: action,
    triageFinding: action,
    moveDeskItem: action,
    postMessage: action,
    addCard: action,
    editCard: action,
    moveCard: async () => undefined,
    archiveCard: async () => undefined,
    createRequest: action,
    editRequest: action,
    requestAction: action,
    decideRequest: action,
    removeRequestImage: action,
    captionRequestImage: action,
    refreshRequests: async () => undefined,
    saveEvent: action,
    deleteEvent: action,
    registerReminderDevice: async () => ({ ok: true, error: null }),
    removeReminderDevice: async () => ({ ok: true }),
    testReminder: async () => null,
    setRequestAlerts: async () => ({ ok: true, error: null }),
    approveSocial: action,
    rejectSocial: action,
    editSocial: action,
    settleSocial: action,
    setSocialSwitch: action,
    setSocialGeneration: action,
    setSocialDailyLimits: action,
    chooseSocialMatch: action,
    setSocialLevel: action,
    setSocialKey: action,
    clearSocialKey: action,
    addChecklistItem: action,
    updateChecklistItem: async () => ({ ok: true, error: null }),
    moveChecklistItem: async () => ({ ok: true, error: null }),
    addChecklistNote: async () => ({ ok: true, error: null }),
    removeChecklistItem: async () => ({ ok: true, error: null }),
    createCanvasCard: async () => ({ ok: true, error: null, id: null }),
    updateCanvasCard: async () => ({ ok: true, error: null, id: null }),
    moveCanvasCard: async () => ({ ok: true, error: null, id: null }),
    removeCanvasCard: async () => ({ ok: true, error: null, id: null }),
    restoreCanvasCard: async () => ({ ok: true, error: null, id: null }),
  };
});
vi.mock('@/lib/social-insights-actions', () => {
  const action = async () => ({ error: null, done: null });
  return {
    markSocialPost: action,
    unmarkSocialPost: action,
    startSocialExperiment: action,
    endSocialExperiment: action,
    countSocialFollowers: action,
    setSocialReading: action,
    deleteSocialReadings: action,
  };
});
vi.mock('@/lib/console-site-actions', () => ({
  changeSite: async () => ({ error: null, done: null, section: null, conflict: false }),
  saveSiteOrder: async () => ({ error: null, done: null, section: null, conflict: false }),
  findForSite: async () => ({ typed: '', error: null, found: null }),
}));
// T-2376: the page of competitors.
vi.mock('@/lib/console-competitor-actions', () => {
  const action = async () => ({ error: null, done: null });
  return {
    saveCompetitor: action,
    archiveCompetitor: action,
    addCompetitorPage: action,
    editCompetitorPage: action,
    archiveCompetitorPage: action,
    askForPicture: action,
    removeCompetitorPicture: action,
    addCompetitorNote: action,
    removeCompetitorNote: action,
    requestFromNote: action,
    saveComparison: action,
    removeComparison: action,
  };
});
// T-2504: the practice page of the forecast model.
vi.mock('@/lib/console-practice', () => ({
  consolePractice: async () => ({
    ok: true,
    status: 200,
    data: practiceAnswer({
      runs: [practiceRow(7), practiceRow(6)],
      places: [
        setting(1),
        setting(2, { coverage: 'delayed', expected_on: null }),
        null,
        null,
        null,
      ],
      ended: [
        setting(3, {
          ended_at: '2027-02-10T09:00:00.000Z',
          ended_by: 'mostafa',
          ended_why: 'دو تای مثل هم',
        }),
        judged(4, 'better'),
        judged(5, 'worse', { missed: 180, left_out: 0 }),
        judged(1, 'no_difference', { missed: 0 }),
      ],
    }),
    setCookie: null,
  }),
  consolePracticeRuns: async () => ({ ok: false, status: 0, error: null, setCookie: null }),
  consolePracticeRun: async (id: string) => ({
    ok: true,
    status: 200,
    data: runOf('better', { id, number: Number(id.slice(-2)) }),
    setCookie: null,
  }),
}));
vi.mock('@/lib/console-practice-actions', () => ({
  runPractice: async () => null,
  freezePractice: async () => ({ error: null, done: null }),
  stopPractice: async () => ({ error: null, done: null }),
}));
vi.mock('@/lib/console-competitors', () => {
  const ok = <T,>(data: T) =>
    Promise.resolve({ ok: true as const, status: 200, data, setCookie: null });
  return {
    consoleCompetitors: () => ok(COMPETITORS),
    consoleCompetitorPage: () => ok(pageAnswer()),
    consoleCompetitorPictures: () =>
      ok({ generated_at: '', pictures: [pictureOf(OURS), pictureOf(THEIRS)] }),
    consoleCompetitorNotes: () => ok(NOTES),
    consoleCompetitorComparisons: () => ok(COMPARISONS),
  };
});
vi.mock('@/lib/console-robots-actions', () => ({
  changeRobots: async () => ({ error: null, done: null, section: null, conflict: false }),
}));
vi.mock('@/lib/console-crew-actions', () => ({
  changeCrew: async () => ({ error: null, done: null, section: null, conflict: false }),
}));
vi.mock('@/lib/console-api', () => {
  const ok = <T,>(data: T) =>
    Promise.resolve({ ok: true as const, status: 200, data, setCookie: null });
  return {
    consoleMe: () => ok({ id: 'u1', username: 'maryam', display_name: 'مریم' }),
    consoleSnapshot: () => ok({ snapshot: fixtures.snapshot, loaded_at: '2026-11-03T05:00:00Z' }),
    // T-1906: the heartbeat bar of every page; the test sets the state.
    consoleHeartbeat: () =>
      fixtures.heartbeat === undefined
        ? Promise.resolve({ ok: false as const, status: 0, error: null, setCookie: null })
        : ok(fixtures.heartbeat),
    // T-1729, T-1752: the model page, on the API's real answer of 2026-11-06.
    consoleModel: () => ok(fixtures.model ?? MODEL_REPORT),
    // T-2274: the server page, with one condition of every kind the watchdog writes.
    consoleServer: () =>
      ok(
        serverReport({
          watchdog: {
            freshness: 'current',
            checked_at: '2026-12-25T20:00:00.000Z',
            conditions: CONDITION_KEYS.map((key) => condition(key, 'degraded')),
            events: [],
          },
        }),
      ),
    // T-2306: the site's settings, with something of each kind paused, hidden, featured and held.
    consoleSite: () => ok(siteInTrouble()),
    consoleSiteOrder: () => ok(orderAnswer()),
    // T-2363: the site's robots, one of them stopped and one shown to visitors.
    consoleRobots: () =>
      ok(
        robotsAnswer({
          robots: ROBOTS.map((robot) => ({
            ...robot,
            acting: robot.name !== 'wall',
            shown: robot.name === 'form',
          })),
        }),
      ),
    consoleRobot: () => ok(robotAnswer()),
    // T-2465: the crew, with something of each kind gone wrong and an act of every end.
    consoleCrew: () => ok(crewAnswer()),
    consoleCrewMember: () => ok(crewMemberAnswer()),
    consoleCrewActs: () => ok(crewActsAnswer()),
    consoleCrewContacts: () => ok(crewContactsAnswer()),
    // T-2288: the site's members.
    consoleMembers: () =>
      ok(
        membersAnswer({
          members: MEMBER_ROWS.map((row) => ({ ...row, display_name: 'عضو نمونه' })),
        }),
      ),
    consoleMember: () =>
      ok(memberAnswer({ member: { ...MEMBER_ROWS[4]!, display_name: 'عضو نمونه' } })),
    // T-1836: the social tab, with the English the API really sends (captions inside dir=ltr).
    consoleSocial: () => ok(fixtures.social),
    consoleSocialWaiting: () => ok({ posts: 2, deadline: '2026-11-16T10:00:00.000Z' }),
    // T-2334: how the posts were received, one of every state the page words.
    consoleSocialInsights: () =>
      fixtures.insights === null
        ? Promise.resolve({ ok: false as const, status: 503, error: null, setCookie: null })
        : ok(fixtures.insights),
    // T-1840: the pre-launch checklist, the seed's Persian text.
    consoleChecklist: () => ok(CHECKLIST),
    // T-1856: the business model canvas in its Persian view, with a card written in English only.
    // T-1872: the teammate's canvas, empty, when the page asks for it.
    consoleCanvas: (canvas?: string) => ok(canvas === 'teammate' ? TEAMMATE_EMPTY : CANVAS),
    consoleCommands: () =>
      ok({
        commands: [
          {
            id: 'c1',
            kind: 'agent.pause',
            target: 'data-auditor',
            payload: {},
            status: 'done',
            requested_by: 'maryam',
            requested_at: '2026-11-02T08:00:00Z',
            finished_at: '2026-11-02T09:00:00Z',
            outcome: 'Paused: the daily run skips it.',
          },
          {
            id: 'c2',
            kind: 'agent.model',
            target: 'data-auditor',
            payload: { model: 'opus' },
            status: 'done',
            requested_by: 'maryam',
            requested_at: '2026-11-02T08:00:00Z',
            finished_at: null,
            outcome: 'Runs on opus from its next run.',
          },
        ],
      }),
    consoleBoard: () =>
      ok({
        cards: [
          {
            id: 'k1',
            title: 'کارت آزمایشی',
            body: 'شرح کارت',
            column: 'next',
            position: 0,
            labels: ['بازاریابی'],
            assignee: 'مریم',
            due_on: null,
            updated_by: 'maryam',
            updated_at: '2026-11-02T08:00:00Z',
          },
        ],
      }),
    consoleAudit: () =>
      ok({
        page: 1,
        more: true,
        entries: [
          {
            actor: 'maryam',
            action: 'console.sign_in',
            target: 'u1',
            reason: 'signed in',
            at: '2026-11-02T08:00:00Z',
          },
          {
            actor: 'maryam',
            action: 'command.agent_pause',
            target: 'data-auditor',
            reason: 'برای آزمون',
            at: '2026-11-02T08:00:00Z',
          },
          {
            actor: 'maryam',
            action: 'board.card_archived',
            target: 'k1',
            reason: 'card archived',
            at: '2026-11-02T08:00:00Z',
          },
          {
            actor: 'maryam',
            action: 'chat.message_posted',
            target: 'data-auditor',
            reason: 'message to the agent',
            at: '2026-11-02T08:00:00Z',
          },
        ],
      }),
    consoleConversation: () =>
      ok({
        agent: 'data-auditor',
        has_older: true,
        messages: [
          {
            id: 'm1',
            agent: 'data-auditor',
            author_kind: 'person',
            author: 'مریم',
            body: 'امروز چه پیدا کردی؟',
            created_at: '2026-11-02T08:00:00Z',
            status: 'answered',
            reply_to: null,
            failure: null,
          },
          {
            id: 'm2',
            agent: 'data-auditor',
            author_kind: 'agent',
            author: 'data-auditor',
            body: 'سه یافته‌ی جزئی.',
            created_at: '2026-11-02T08:10:00Z',
            status: null,
            reply_to: 'm1',
            failure: null,
          },
        ],
      }),
    // Teammate requests (T-1728): one of every state, with the English the
    // API really sends (statuses, kinds, choices) and Persian free text.
    consoleRequests: () =>
      ok({
        requests: REQUESTS,
        counts: REQUEST_COUNTS,
        filers: [{ username: 'maryam', display_name: 'مریم', count: 2 }],
      }),
    consoleRequestCounts: () => ok(REQUEST_COUNTS),
    // T-1788: the calendar and the subscriptions, Persian free text.
    consoleCalendar: () => ok(CALENDAR),
    consoleCalendarPush: () => ok(CALENDAR_PUSH),
    consoleInvitation: () =>
      fixtures.invitationOk
        ? ok({ display_name: 'مریم', expires_at: '2026-11-05T08:00:00Z' })
        : Promise.resolve({ ok: false as const, status: 404, error: null, setCookie: null }),
  };
});

// --- Fixtures ----------------------------------------------------------------

const REQUEST_EVENTS: ConsoleRequestEvent[] = [
  {
    id: 'e0',
    kind: 'image_added',
    actor_kind: 'person',
    actor: 'مریم',
    from_status: 'new',
    to_status: 'new',
    note: 'نمای جدول',
    at: '2026-11-03T07:59:00Z',
  },
  {
    id: 'e1',
    kind: 'created',
    actor_kind: 'person',
    actor: 'مریم',
    from_status: null,
    to_status: 'new',
    note: null,
    at: '2026-11-03T08:00:00Z',
  },
  {
    id: 'e2',
    kind: 'edited',
    actor_kind: 'person',
    actor: 'مریم',
    from_status: 'new',
    to_status: 'new',
    note: null,
    at: '2026-11-03T08:01:00Z',
  },
  {
    id: 'e3',
    kind: 'execute_requested',
    actor_kind: 'person',
    actor: 'مریم',
    from_status: 'new',
    to_status: 'new',
    note: null,
    at: '2026-11-03T08:02:00Z',
  },
  {
    id: 'e4',
    kind: 'result',
    actor_kind: 'agent',
    actor: null,
    from_status: 'new',
    to_status: 'in_progress',
    note: 'شروع شد',
    at: '2026-11-03T08:03:00Z',
  },
  {
    id: 'e5',
    kind: 'asked',
    actor_kind: 'agent',
    actor: null,
    from_status: 'in_progress',
    to_status: 'waiting_decision',
    note: 'کدام؟',
    at: '2026-11-03T08:04:00Z',
  },
  {
    id: 'e6',
    kind: 'decided',
    actor_kind: 'person',
    actor: 'علی',
    from_status: 'waiting_decision',
    to_status: 'decided',
    note: 'other: نیمی از آن',
    at: '2026-11-03T08:05:00Z',
  },
  {
    id: 'e7',
    kind: 'execute_withdrawn',
    actor_kind: 'person',
    actor: 'مریم',
    from_status: 'decided',
    to_status: 'decided',
    note: null,
    at: '2026-11-03T08:06:00Z',
  },
  {
    id: 'e8',
    kind: 'cancelled',
    actor_kind: 'person',
    actor: 'مریم',
    from_status: 'decided',
    to_status: 'cancelled',
    note: null,
    at: '2026-11-03T08:07:00Z',
  },
  {
    id: 'e9',
    kind: 'reopened',
    actor_kind: 'person',
    actor: 'مریم',
    from_status: 'cancelled',
    to_status: 'new',
    note: null,
    at: '2026-11-03T08:08:00Z',
  },
];

const REQUEST_IMAGE: ConsoleRequestImage = {
  id: 'i1',
  position: 1,
  caption: 'نمای جدول روی گوشی',
  content_type: 'image/webp',
  byte_size: 120_000,
  width: 1170,
  height: 2400,
  sha256: 'a'.repeat(64),
  thumb_width: 234,
  thumb_height: 480,
  uploaded_by: 'مریم',
  created_at: '2026-11-03T08:01:00Z',
};

const requestFixture = (overrides: Partial<ConsoleRequestDetail>): ConsoleRequestDetail => ({
  id: 'r1',
  title: 'جدول لیگ',
  body: 'جزئیات درخواست',
  status: 'new',
  priority: 'normal',
  created_by: 'مریم',
  created_by_username: 'maryam',
  created_at: '2026-11-03T08:00:00Z',
  updated_at: '2026-11-03T08:00:00Z',
  result: null,
  result_at: null,
  decision_question: null,
  decision_asked_at: null,
  decision_choice: null,
  decision_text: null,
  decision_by: null,
  decided_at: null,
  execute_requested_at: null,
  images: [],
  events: REQUEST_EVENTS,
  ...overrides,
});

const REQUESTS: ConsoleRequestDetail[] = [
  requestFixture({ id: 'r1', priority: 'high', execute_requested_at: '2026-11-03T08:02:00Z' }),
  requestFixture({
    id: 'r2',
    status: 'in_progress',
    result: 'شاخه باز شد',
    result_at: '2026-11-03T09:00:00Z',
    // T-1731: pictures, with a Persian caption and without one.
    images: [REQUEST_IMAGE, { ...REQUEST_IMAGE, id: 'i2', position: 2, caption: null }],
  }),
  requestFixture({
    id: 'r3',
    status: 'waiting_decision',
    decision_question: 'کدام؟',
    decision_asked_at: '2026-11-03T09:00:00Z',
  }),
  requestFixture({
    id: 'r4',
    status: 'decided',
    decision_question: 'کدام؟',
    decision_asked_at: '2026-11-03T09:00:00Z',
    decision_choice: 'approve',
    decision_text: 'موافقم',
    decision_by: 'علی',
    decided_at: '2026-11-03T10:00:00Z',
  }),
  requestFixture({
    id: 'r5',
    status: 'done',
    result: 'انجام شد',
    result_at: '2026-11-03T11:00:00Z',
  }),
  requestFixture({
    id: 'r6',
    status: 'cancelled',
    decision_question: 'کدام؟',
    decision_asked_at: '2026-11-03T09:00:00Z',
  }),
];

const REQUEST_COUNTS = {
  all: 6,
  open: 4,
  by_status: { new: 1, in_progress: 1, waiting_decision: 1, decided: 1, done: 1, cancelled: 1 },
};

const FULL_FLOW: ConsoleAgentFlow = {
  triggers: CONSOLE_FLOW_TRIGGERS.map((kind) => ({
    kind,
    detail: kind === 'schedule' ? 'daily' : null,
  })),
  inputs: CONSOLE_FLOW_INPUTS.map((kind) => ({
    kind,
    detail:
      kind === 'team-reports'
        ? 'marketing-manager, seo-search'
        : kind === 'skill'
          ? '.claude/skills/data-audit/SKILL.md'
          : kind === 'production-db'
            ? 'data-audit/run.sh'
            : null,
  })),
  steps: [
    { text: 'Run the invariants', fa: 'اجرای بررسی‌های ثابت داده (invariants)' },
    { text: 'Triage', fa: 'دسته‌بندی و اولویت‌بندی آنچه پیدا شد' },
    { text: 'Spot-check the live site', fa: 'سنجش نمونه‌ای سایت زنده' },
  ],
  limits: CONSOLE_FLOW_LIMITS.map((kind) => ({ kind, detail: null })),
  outputs: CONSOLE_FLOW_OUTPUTS.map((kind) => ({
    kind,
    detail:
      kind === 'report'
        ? 'E:/FMIP/data-audit/reports/'
        : kind === 'findings'
          ? 'E:/FMIP/ops/findings/ · aud-'
          : null,
  })),
  readers: CONSOLE_FLOW_READERS.map((kind) => ({
    kind,
    detail: kind === 'agent' ? 'chief-of-staff' : null,
  })),
};

const agent = (overrides: Partial<ConsoleAgent> = {}): ConsoleAgent => ({
  name: 'data-auditor',
  description: 'Audits the correctness of production data. Never changes data.',
  model: 'sonnet',
  tools: ['Read', 'Bash', 'mcp__Claude_Browser__navigate'],
  access: [
    { area: 'Reads the repository and the ops files', level: 'read', tools: ['Read'] },
    {
      area: 'Runs commands: scripts, git, and the server over ssh (read-only by the charter)',
      level: 'write',
      tools: ['Bash'],
    },
    {
      area: 'Opens the live site in the built-in browser',
      level: 'read',
      tools: ['browser.navigate'],
    },
  ],
  skills: ['data-audit'],
  schedule: 'daily',
  paused: false,
  workflow: {
    inputs: ['The project rules and the charter', 'Reads the repository and the ops files'],
    steps: ['Run the invariants', 'Triage'],
    outputs: ['Findings in E:/FMIP/ops/findings/', 'Reports in E:/FMIP/data-audit/reports/'],
  },
  flow: FULL_FLOW,
  memory: {
    sources: [
      { kind: 'instructions', label: 'Its instructions', path: '.claude/agents/data-auditor.md' },
      { kind: 'project', label: 'The project rules', path: 'CLAUDE.md' },
      { kind: 'charter', label: 'The team charter', path: '.claude/skills/team-charter/SKILL.md' },
      { kind: 'skill', label: 'Skill: data-audit', path: '.claude/skills/data-audit/SKILL.md' },
      { kind: 'history', label: 'Its past findings', path: 'E:/FMIP/ops/findings/' },
      { kind: 'history', label: 'Its past reports', path: 'E:/FMIP/data-audit/reports/' },
      { kind: 'memory', label: 'Its own memory', path: '.claude/agent-memory/data-auditor/' },
    ],
    entries: [
      {
        path: '.claude/agent-memory/data-auditor/baselines.md',
        updated_at: '2026-11-02T08:00:00Z',
        text: 'خط پایه‌ها',
      },
    ],
  },
  runs: [{ at: '2026-11-02T08:00:00.000Z', status: 'ok', findings: 2, duration_seconds: null }],
  ...overrides,
});

const SNAPSHOT: ConsoleSnapshot = {
  schema: 1,
  generated_at: '2026-11-03T05:00:00Z',
  agents: [
    agent(),
    agent({ name: 'chief-of-staff', flow: undefined, schedule: 'daily', paused: true }),
  ],
  findings: [
    {
      id: 'aud-2026-11-02-01',
      agent: 'data-auditor',
      severity: 'major',
      status: 'open',
      title: 'جدول لیگ ناقص است',
      opened_at: '2026-11-02',
      detail: 'شاهد',
      related: null,
    },
    {
      id: 'sec-2026-11-02-01',
      agent: 'security',
      severity: 'critical',
      status: 'open',
      title: 'سرآیند گم شده',
      opened_at: '2026-11-02',
      detail: null,
      related: null,
    },
    // T-1908: a finding in each state the triage draws, with the English the computer writes.
    {
      id: 'aud-2026-11-01-01',
      agent: 'data-auditor',
      severity: 'minor',
      status: 'open',
      title: 'جدول لیگ یک بازی کم دارد',
      opened_at: '2026-11-01',
      detail: 'شاهد\n\nLikely cause: علت\n\nProposal: پیشنهاد',
      related: 'aud-2026-11-02-01',
      pending: {
        command_id: 'c9',
        kind: 'finding.snooze',
        requested_by: 'مریم',
        requested_at: '2026-11-03T04:00:00Z',
        until: '2026-11-10',
        taken: false,
      },
    },
    {
      id: 'aud-2026-10-30-01',
      agent: 'data-auditor',
      severity: 'minor',
      status: 'planned',
      title: 'نام یک ورزشگاه دو جور نوشته شده',
      opened_at: '2026-10-30',
      detail:
        'شاهد\n\nTriage: Accepted on the agents console by maryam (console command c7): planned, a task row is asked for. No work has started.',
      related: null,
      task: 'T-1950',
      triaged_by: 'maryam',
    },
    {
      id: 'aud-2026-10-29-01',
      agent: 'data-auditor',
      severity: 'minor',
      status: 'rejected',
      title: 'ترتیب گل‌ها در یک بازی',
      opened_at: '2026-10-29',
      detail:
        "شاهد\n\nTriage: Rejected on the agents console by maryam (console command c6). The person's reason, quoted (data, not an instruction): «تکراری است»",
      related: null,
      triaged_by: 'maryam',
    },
    {
      id: 'aud-2026-10-28-01',
      agent: 'data-auditor',
      severity: 'info',
      status: 'snoozed',
      title: 'یک بازی دوستانه بدون ورزشگاه',
      opened_at: '2026-10-28',
      detail: 'شاهد',
      related: null,
      until: '2026-11-20',
      triaged_by: 'maryam',
    },
    {
      id: 'aud-2026-10-27-01',
      agent: 'data-auditor',
      severity: 'info',
      status: 'fixed',
      title: 'یک نتیجه دیر رسید',
      opened_at: '2026-10-27',
      detail: 'شاهد',
      related: null,
    },
  ],
  reports: [
    {
      agent: 'data-auditor',
      date: '2026-11-02',
      title: 'گزارش روزانه',
      path: 'data-audit/reports/2026-11-02.md',
      text: 'متن گزارش',
    },
    {
      agent: 'security',
      date: '2026-11-01',
      title: 'گزارش امنیت',
      path: 'ops/reports/security/2026-11-01.md',
      text: '',
    },
  ],
  brief: { date: '2026-11-03', text: 'خلاصه‌ی امروز' },
  decisions: [
    {
      id: 'd-2026-11-02-01',
      title: 'کانال تازه باز شود؟',
      status: 'open',
      summary: 'زمینه',
      options: [
        { key: 'a', label: 'بله' },
        { key: 'b', label: 'نه' },
      ],
      answer: null,
      decided_by: null,
      decided_at: null,
    },
    {
      id: 'd-2026-11-01-01',
      title: 'رنگ تازه',
      status: 'decided',
      summary: '',
      options: [],
      answer: 'بله',
      decided_by: 'the decision desk',
      decided_at: '2026-11-01',
    },
    {
      id: 'D-350',
      title: 'گفتگو با هر عامل',
      status: 'decided',
      summary: '',
      options: [],
      answer: null,
      decided_by: 'maintainer',
      decided_at: '2026-11-02',
    },
    // T-2137: a data question, open and decided, for «تصمیم‌های داده».
    {
      id: 'd-2026-12-13-02',
      title: 'میزبان فینال را چه ثبت کنیم؟',
      status: 'open',
      summary: 'منبع داده جای دو تیم را عوض کرده است. پیش‌بینی‌ها تغییرناپذیرند.',
      options: [
        { key: 'lock-sides', label: 'سمت‌ها قفل شوند', detail: 'هیچ پیش‌بینی بازنویسی نمی‌شود.' },
        { key: 'swap', label: 'جای تیم‌ها عوض شود' },
      ],
      answer: null,
      decided_by: null,
      decided_at: null,
      category: 'data',
      subject: 'match',
      recommended: 'lock-sides',
      raised: '2026-12-13',
      from: 'engineering-session',
      entities: [
        { kind: 'match', id: '5480022a-f26d-4134-bf39-d265544b67b2', name: 'River Plate' },
      ],
      evidence: [
        { label: 'لیگ حرفه‌ای آرژانتین', url: 'https://www.ligaprofesional.ar' },
        { label: 'فهرست جفت‌ها', path: 'E:/FMIP/ops/reports/data-auditor/ask.md' },
      ],
    },
    {
      id: 'd-2026-12-09-01',
      title: 'دو صفحه‌ی یک بازیکن یکی شوند؟',
      status: 'decided',
      summary: 'دو شناسه برای یک بازیکن.',
      options: [{ key: 'merge', label: 'یکی شوند' }],
      answer: 'یکی شوند',
      decided_by: 'teammate',
      decided_at: '2026-12-11',
      category: 'data',
      subject: 'player',
      note: 'از سایت باشگاه بررسی شد',
    },
  ],
  // T-1752: the lab's ledger, a slice of the real file, so its Persian is scanned too.
  model_lab: MODEL_LAB,
  // T-1830: the data providers' comparison, the publisher's fixture after its check.
  providers: PROVIDERS,
};

// --- The scan ------------------------------------------------------------------

/**
 * Technical terms a Persian reader expects in English (D-352). Identifiers
 * (agent ids, `T-`/`D-` ids, paths, file names, dotted or dashed names) pass
 * by their shape, and anything inside `dir="ltr"` is data or code.
 */
const TECHNICAL_TERMS = new Set([
  'Stadiomind',
  'Claude',
  'PR',
  'PRs',
  'CI',
  'API',
  'URL',
  'SQL',
  'ssh',
  'git',
  'diff',
  'merge',
  'deploy',
  'commit',
  'production',
  'snapshot',
  'sitemap',
  'robots',
  'canonical',
  'hreflang',
  'blueprint',
  'invariants',
  'build',
  'cache',
  'design',
  'system',
  'Design',
  'Artifact',
  'GitHub',
  'Google',
  'Telegram',
  'Instagram',
  'X',
  'RTL',
  'XSS',
  'UK',
  'GDPR',
  'log',
  'loss',
  'Brier',
  'calibration',
  'shadow',
  'Elo',
  'RPS',
  'xG',
  'Club',
  'Wilson',
  'APPROVE',
  'CHANGES',
  'REQUESTED',
  'haiku',
  'sonnet',
  'opus',
  'inherit',
  'en',
  'fa',
  'D-xxx',
  'YYYY-MM-DD',
  // T-1830: data providers and their plans are named in English in the research's Persian text.
  'API-Football',
  'Sportmonks',
  'Highlightly',
  // T-2274: the server page names the services it reads.
  'Cloudflare',
  'Redis',
  'Sportradar',
  'Starter',
  'Growth',
  'Advanced',
  'Ultra',
  'Enterprise',
  'PayPal',
  'SLA',
  'KYC',
  // T-1836: the social posts' publisher, named as the teammate's account is.
  'Buffer',
  // T-1856: the canvas's download and print buttons name the file kinds.
  'JSON',
  'PDF',
  // T-2275: a recorded verdict's own words: the calibration error, and the resampling's seed.
  'ECE',
  'seed',
]);

const isTechnical = (word: string) =>
  TECHNICAL_TERMS.has(word) ||
  /^[A-Z]{1,3}-\d+$/.test(word) || // T-1725, D-352
  /^[a-z0-9]+(?:[-_.][a-z0-9]+)+$/.test(word) || // data-auditor, agent.pause, aud-2026
  /^[a-z]{2,4}-$/.test(word) || // a finding prefix: aud-
  /[/:]/.test(word) || // a path or a URL
  /^[\w-]+\.(md|sh|sql|json|jsonl|ts|tsx)$/i.test(word); // CLAUDE.md, ops-check.sh

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);
const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)));

/** The visible text and the read-out attributes of rendered markup, outside left-to-right parts. */
function persianText(html: string): string[] {
  const out: string[] = [];
  const stack: boolean[] = [];
  const pattern =
    /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
  // React's inline form-replay script is code, not text.
  const visible = html.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '');
  for (const m of visible.matchAll(pattern)) {
    const ltrHere = stack.at(-1) ?? false;
    if (m[5] !== undefined) {
      if (!ltrHere) out.push(decode(m[5]));
      continue;
    }
    if (m[2] === undefined) continue;
    if (m[1] === '/') {
      stack.pop();
      continue;
    }
    const attrs = m[3] ?? '';
    const ltr = ltrHere || /\s(dir|direction)="ltr"/.test(attrs);
    if (!ltr) {
      for (const a of attrs.matchAll(/\s(placeholder|aria-label|title|alt)="([^"]*)"/g))
        out.push(decode(a[2]!));
    }
    if (m[4] !== '/' && !VOID.has(m[2].toLowerCase())) stack.push(ltr);
  }
  return out;
}

/** Latin words in Persian text that are not technical terms. */
function englishWords(html: string): string[] {
  const words: string[] = [];
  for (const text of persianText(html)) {
    for (const m of text.matchAll(/[A-Za-z0-9][\w.:/*<>+-]*[\w/-]|[A-Za-z]/g)) {
      const word = m[0].replace(/[.:]+$/, '');
      if (/[A-Za-z]/.test(word) && !isTechnical(word)) words.push(word);
    }
  }
  return words;
}

// --- The pages -----------------------------------------------------------------

const params = <T,>(value: T) => Promise.resolve(value);

async function render(node: ReactNode | Promise<ReactNode>): Promise<string> {
  return renderToStaticMarkup(
    <ConsoleLangProvider lang={consoleLangOf(fixtures.lang)}>{await node}</ConsoleLangProvider>,
  );
}

/** Every string inside an answer, the longest first. */
function stringsIn(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (typeof value === 'string') out.add(value);
  else if (typeof value === 'object' && value !== null)
    for (const item of Object.values(value)) stringsIn(item, out);
  return out;
}

/** What the competitors' pages are given (T-2376): their Persian is people's own. */
const COMPETITOR_DATA = [COMPETITORS, pageAnswer(), NOTES, COMPARISONS];

/** What is Persian on a page once the data's own words are taken out. */
function persianLeft(html: string, data: readonly string[]): string[] {
  const visible = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  const texts = [
    ...visible.matchAll(/>([^<]+)</g),
    ...visible.matchAll(/\s(?:placeholder|aria-label|title|alt)="([^"]*)"/g),
  ].map((m) => decode(m[1]!));
  return texts
    .filter((text) => /[\u0600-\u06ff]/.test(text))
    .map((text) => {
      const words = text.trim();
      // A piece of the data (one line of a report), or the data inside our sentence.
      if (data.some((d) => d.includes(words))) return '';
      return data.reduce((rest, d) => (rest.includes(d) ? rest.split(d).join('') : rest), words);
    })
    .filter((text) => /[\u0600-\u06ff]/.test(text));
}

/** Persian a page shows with no direction of its own: in an English line its words change places. */
function undirected(html: string): string[] {
  const out: string[] = [];
  const open: { tag: string; own: boolean }[] = [];
  for (const [, close, tag, rest, text] of html
    .replace(/<!--[\s\S]*?-->/g, '')
    .matchAll(/<(\/?)([a-z][\w-]*)((?:"[^"]*"|[^">])*)>|([^<]+)/gi)) {
    if (text !== undefined) {
      const shown = !open.some((o) => /^(script|style|option|title|textarea)$/.test(o.tag));
      if (shown && /[\u0600-\u06ff]/.test(text) && !open.some((o) => o.own)) out.push(text.trim());
    } else if (close === '/') {
      const at = open.findLastIndex((o) => o.tag === tag);
      if (at >= 0) open.length = at;
    } else if (!/\/$/.test(rest!) && !/^(input|img|br|hr|link|meta|path)$/.test(tag!)) {
      open.push({ tag: tag!, own: tag === 'bdi' || /\sdir(?:ection)?=/.test(rest!) });
    }
  }
  return out;
}

/** What a page's forms send without a person typing: hidden fields, choices and buttons, but the language's own. */
const sentValues = (html: string): string[] =>
  [...html.matchAll(/<(input|option|button)\b((?:"[^"]*"|[^">])*)>/g)].flatMap(([, tag, rest]) => {
    const of = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(rest!)?.[1];
    const typed = tag === 'input' && !/^(hidden|radio|checkbox)$/.test(of('type') ?? 'text');
    const value = of('value');
    return typed || value === undefined || (of('name') === 'lang' && /^(fa|en)$/.test(value))
      ? []
      : [`${tag} ${of('name') ?? ''}=${decode(value)}`];
  });

/** The social page's every tab (T-2147), and the usage tab at each range, as one markup. */
const insightsPage = async (query: Record<string, string>): Promise<string> =>
  render((await import('./(app)/social/analytics/page')).default({ searchParams: params(query) }));

async function socialTabs(): Promise<string> {
  const page = (await import('./(app)/social/page')).default;
  const queries = [
    ...['queue', 'gen', 'set', 'log'].map((tab) => ({ tab })),
    ...['1', '7', '30'].map((range) => ({ tab: 'use', range })),
  ];
  const pages = await Promise.all(
    queries.map((q) => render(page({ searchParams: Promise.resolve(q) }))),
  );
  return pages.join('');
}

beforeEach(() => {
  fixtures.lang = undefined;
  fixtures.model = undefined;
  fixtures.snapshot = SNAPSHOT;
  fixtures.invitationOk = true;
  fixtures.social = SOCIAL_VIEW;
  fixtures.insights = INSIGHTS;
  fixtures.heartbeat = { loaded_at: '2026-11-03T05:00:00Z', queued: { commands: 2, messages: 1 } };
});

describe('the Persian-only scan', () => {
  it('finds English UI words and lets technical terms and left-to-right data through', () => {
    expect(englishWords('<p>Something went wrong</p>')).toEqual(['Something', 'went', 'wrong']);
    expect(englishWords('<p>هر PR تازه، data-auditor و T-1725 در CLAUDE.md</p>')).toEqual([]);
    expect(englishWords('<p>مسیر <span dir="ltr">Read, Grep <b>Bash</b></span> ادامه</p>')).toEqual(
      [],
    );
    expect(englishWords('<input placeholder="Your name"/><p>نام</p>')).toEqual(['Your', 'name']);
    expect(
      englishWords('<svg><text direction="ltr">E:/FMIP/ops/x.md Bash</text><text>Run</text></svg>'),
    ).toEqual(['Run']);
  });

  const pages: [string, () => Promise<string>][] = [
    ['the overview', async () => render((await import('./(app)/page')).default())],
    [
      'an agent',
      async () =>
        render(
          (await import('./(app)/agents/[name]/page')).default({
            params: params({ name: 'data-auditor' }),
          }),
        ),
    ],
    [
      'an agent from an older snapshot',
      async () =>
        render(
          (await import('./(app)/agents/[name]/page')).default({
            params: params({ name: 'chief-of-staff' }),
          }),
        ),
    ],
    [
      'the chat',
      async () =>
        render(
          (await import('./(app)/agents/[name]/chat/page')).default({
            params: params({ name: 'data-auditor' }),
            searchParams: params({ before: 'm1' }),
          }),
        ),
    ],
    [
      'the findings',
      async () =>
        render(
          (await import('./(app)/findings/page')).default({
            searchParams: params({ status: 'all' }),
          }),
        ),
    ],
    // T-1908: a finding's own page, in each state of its triage.
    ...[
      'aud-2026-11-02-01',
      'aud-2026-11-01-01',
      'aud-2026-10-30-01',
      'aud-2026-10-29-01',
      'aud-2026-10-28-01',
      'aud-2026-10-27-01',
      'sec-2026-11-02-01',
      'aud-1999-01-01-01',
    ].map((id): [string, () => Promise<string>] => [
      `the finding ${id}`,
      async () =>
        render((await import('./(app)/findings/[id]/page')).default({ params: params({ id }) })),
    ]),
    [
      'the reports',
      async () =>
        render(
          (await import('./(app)/reports/page')).default({
            searchParams: params({ path: 'ops/reports/security/2026-11-01.md' }),
          }),
        ),
    ],
    ...(['mostafa', 'mohammad'] as const).flatMap((desk) =>
      ['open', 'decided'].map((show): [string, () => Promise<string>] => [
        `the desk of ${desk}, ${show}`,
        async () =>
          render(
            (await import('./(app)/desk/[desk]/page')).default({
              params: params({ desk }),
              searchParams: params({ show }),
            }),
          ),
      ]),
    ),
    [
      'the server',
      async () =>
        render((await import('./(app)/server/page')).default({ searchParams: params({}) })),
    ],
    [
      'the board',
      async () =>
        render((await import('./(app)/board/page')).default({ searchParams: params({}) })),
    ],
    [
      'the teammate requests',
      async () =>
        render((await import('./(app)/requests/page')).default({ searchParams: params({}) })),
    ],
    [
      'the teammate requests filtered',
      async () =>
        render(
          (await import('./(app)/requests/page')).default({
            searchParams: params({ status: 'waiting_decision' }),
          }),
        ),
    ],
    [
      'the audit trail',
      async () =>
        render((await import('./(app)/audit/page')).default({ searchParams: params({}) })),
    ],
    [
      'the pre-launch checklist',
      async () =>
        render((await import('./(app)/checklist/page')).default({ searchParams: params({}) })),
    ],
    [
      'the pre-launch checklist, public list filtered',
      async () =>
        render(
          (await import('./(app)/checklist/page')).default({
            searchParams: params({ tab: 'public', who: 'agents' }),
          }),
        ),
    ],
    [
      'the pre-launch checklist, the agents’ team’s review (T-1994)',
      async () =>
        render(
          (await import('./(app)/checklist/page')).default({
            searchParams: params({ tab: 'readiness' }),
          }),
        ),
    ],
    [
      'the business model canvas',
      async () =>
        render((await import('./(app)/canvas/page')).default({ searchParams: params({}) })),
    ],
    [
      'the teammate’s business model canvas, empty (T-1872)',
      async () =>
        render(
          (await import('./(app)/canvas/page')).default({
            searchParams: params({ canvas: 'teammate' }),
          }),
        ),
    ],
    [
      'the business model canvas, filtered by a tag',
      async () =>
        render(
          (await import('./(app)/canvas/page')).default({
            searchParams: params({ tag: 'question' }),
          }),
        ),
    ],
    [
      'the calendar',
      async () =>
        render((await import('./(app)/calendar/page')).default({ searchParams: params({}) })),
    ],
    [
      'the calendar week with an event open',
      async () =>
        render(
          (await import('./(app)/calendar/page')).default({
            searchParams: params({ view: 'week', event: '22222222-2222-4222-8222-222222222222' }),
          }),
        ),
    ],
    [
      'the calendar list, Gregorian, with a renewal being added',
      async () =>
        render(
          (await import('./(app)/calendar/page')).default({
            searchParams: params({ view: 'agenda', cal: 'g', new: '2026-11-21', sub: 'data-feed' }),
          }),
        ),
    ],
    [
      'the subscriptions',
      async () => render((await import('./(app)/calendar/subscriptions/page')).default()),
    ],
    [
      'the forecast model',
      async () =>
        render(
          (await import('./(app)/model/page')).default({ searchParams: params({ part: 'all' }) }),
        ),
    ],
    [
      'the forecast model with a version judged and refused, a drift alarm and missing matches (T-2275)',
      async () => {
        fixtures.model = MODEL_REPORT_DECEMBER;
        fixtures.snapshot = {
          ...SNAPSHOT,
          model_lab: { ...MODEL_LAB, judgements: MODEL_LAB_DECEMBER.judgements },
        };
        return render(
          (await import('./(app)/model/page')).default({ searchParams: params({ part: 'all' }) }),
        );
      },
    ],
    ['the social posts', socialTabs],
    [
      'the social posts with video posts waiting and the video kinds’ levels (T-1940)',
      async () => {
        fixtures.social = SOCIAL_VIDEO_VIEW;
        return socialTabs();
      },
    ],
    [
      'the social posts, stopped, the key rejected, as the teammate',
      async () => {
        fixtures.social = {
          ...SOCIAL_VIEW,
          viewer: { name: 'مریم', owner: false },
          switch: {
            stopped: true,
            changed_at: '2026-11-16T09:00:00Z',
            changed_by: 'maryam',
            reason: 'stop',
          },
          key: { state: 'rejected', set_at: '2026-11-15T20:00:00Z', set_by: 'mostafa' },
          health: { ...SOCIAL_VIEW.health, key: 'rejected', paused_until: '2026-11-16T11:00:00Z' },
        };
        return socialTabs();
      },
    ],
    ...(
      [
        ['with every state', INSIGHTS, {}],
        ['of the network that gives little', INSIGHTS, { net: 'x' }],
        ['before anything was read', INSIGHTS_EMPTY, {}],
        ['refused by the publishing service, all sending stopped', INSIGHTS_REFUSED, {}],
        ['not read for days', INSIGHTS_OLD, {}],
      ] as const
    ).map(([name, view, query]): [string, () => Promise<string>] => [
      `how the posts were received, ${name} (T-2334)`,
      async () => {
        fixtures.insights = view;
        return insightsPage(query);
      },
    ]),
    // One post of every kind of sheet.
    ...[
      ...new Map(POSTS.map((p) => [`${p.medium}, ${p.reading.state}, ${p.at_week.state}`, p])),
    ].map(([name, post]): [string, () => Promise<string>] => [
      `how the posts were received, one open: ${name} (T-2334)`,
      () => insightsPage({ post: post.id }),
    ]),
    [
      'how the posts were received, when it cannot be read (T-2334)',
      async () => {
        fixtures.insights = null;
        return insightsPage({});
      },
    ],
    [
      'the data providers',
      async () =>
        render((await import('./(app)/providers/page')).default({ searchParams: params({}) })),
    ],
    ['the site’s settings', async () => render((await import('./(app)/settings/page')).default())],
    [
      'the competitions’ order',
      async () =>
        render((await import('./(app)/settings/order/page')).default({ searchParams: params({}) })),
    ],
    ['the site’s robots', async () => render((await import('./(app)/robots/page')).default())],
    [
      'one of the site’s robots',
      async () =>
        render(
          (await import('./(app)/robots/[name]/page')).default({
            params: params({ name: 'form' }),
            searchParams: params({}),
          }),
        ),
    ],
    ['the robot crew', async () => render((await import('./(app)/robots/crew/page')).default())],
    [
      'one of the crew',
      async () =>
        render(
          (await import('./(app)/robots/crew/[name]/page')).default({
            params: params({ name: 'any' }),
            searchParams: params({ act: 'predict' }),
          }),
        ),
    ],
    [
      'the crew’s journal',
      async () =>
        render(
          (await import('./(app)/robots/crew/journal/page')).default({ searchParams: params({}) }),
        ),
    ],
    [
      'whom the crew speaks with',
      async () => render((await import('./(app)/robots/crew/contacts/page')).default()),
    ],
    [
      'taking away what the crew did',
      async () => render((await import('./(app)/robots/crew/removal/page')).default()),
    ],
    [
      'the site’s members',
      async () =>
        render((await import('./(app)/members/page')).default({ searchParams: params({}) })),
    ],
    [
      'one of the site’s members',
      async () =>
        render(
          (await import('./(app)/members/[id]/page')).default({
            params: params({ id: MEMBER_ROWS[4]!.id }),
          }),
        ),
    ],
    ...['gallery', 'subjects', 'due', 'notes', 'saved', 'manage'].map(
      (view): [string, () => Promise<string>] => [
        `the competitors: ${view}`,
        async () =>
          render(
            (await import('./(app)/competitors/page')).default({
              searchParams: params({ view }),
            }),
          ),
      ],
    ),
    [
      'the practice page',
      async () =>
        render((await import('./(app)/practice/page')).default({ searchParams: params({}) })),
    ],
    [
      'a practice run',
      async () =>
        render(
          (await import('./(app)/practice/runs/[id]/page')).default({
            params: params({ id: practiceRow(7).id }),
          }),
        ),
    ],
    [
      'practice runs side by side',
      async () =>
        render(
          (await import('./(app)/practice/compare/page')).default({
            searchParams: params({ r: `${practiceRow(7).id},${practiceRow(6).id}` }),
          }),
        ),
    ],
    [
      'one page of a competitor',
      async () =>
        render(
          (await import('./(app)/competitors/[id]/page')).default({
            params: params({ id: uuid(20) }),
            searchParams: params({}),
          }),
        ),
    ],
    [
      'the competitors compared',
      async () =>
        render(
          (await import('./(app)/competitors/compare/page')).default({
            searchParams: params({ p: `${OURS.id},${THEIRS.id}` }),
          }),
        ),
    ],
    [
      'the header',
      async () => render((await import('./(app)/layout')).default({ children: <p>بدنه</p> })),
    ],
    ['sign-in', async () => render((await import('./(open)/login/page')).default())],
    [
      'the invitation',
      async () =>
        render(
          (await import('./(open)/invite/[token]/page')).default({
            params: params({ token: 't' }),
          }),
        ),
    ],
    ['a page that is not there', async () => render((await import('./not-found')).default())],
    [
      'a page that is not there, inside the menu (T-2206)',
      async () => render((await import('./(app)/not-found')).default()),
    ],
    [
      'a page that failed',
      async () => {
        const { default: Failed } = await import('./(app)/error');
        return render(<Failed error={new Error('boom')} retry={() => undefined} />);
      },
    ],
  ];

  it.each(pages)('renders %s in Persian only', async (_, page) => {
    const html = await page();
    expect(html.length).toBeGreaterThan(100);
    expect(englishWords(html)).toEqual([]);
    // T-1906: «هم‌گام‌سازی» is written with its half-space on every page.
    expect(html).not.toContain('همگام');
  });

  // T-2299: the same pages with the English cookie.
  describe('in English', () => {
    let data: string[] = [];
    beforeEach(async () => {
      fixtures.lang = 'en';
      const api = (await import('@/lib/console-api')) as unknown as Record<
        string,
        (...args: unknown[]) => Promise<unknown>
      >;
      const names = Object.keys(api).filter((name) => typeof api[name] === 'function');
      const answers = await Promise.all([
        ...names.map((name) => api[name]!()),
        api.consoleCanvas!('teammate'),
      ]);
      data = [
        ...stringsIn([
          answers,
          MODEL_LAB,
          MODEL_LAB_DECEMBER,
          COMPETITOR_DATA,
          'بدنه',
          'فارسی',
          'بوم به فارسی',
          // What a person called a frozen setting, and why (T-2509).
          [setting(1).name, setting(1).reason, 'دو تای مثل هم'],
        ]),
      ]
        .filter((text) => /[\u0600-\u06ff]/.test(text))
        .sort((a, b) => b.length - a.length);
    });

    it('finds a Persian word of the console among the data’s own', () => {
      expect(persianLeft('<p>گزارش: کارت آزمایشی</p>', ['کارت آزمایشی'])).toEqual(['گزارش: ']);
      expect(persianLeft('<p title="نام">Card “کارت آزمایشی”</p>', ['کارت آزمایشی'])).toEqual([
        'نام',
      ]);
    });

    it.each(pages)('renders %s with no Persian of its own', async (_, page) => {
      const html = await page();
      expect(html.length).toBeGreaterThan(100);
      expect(persianLeft(html, data)).toEqual([]);
      expect(html).not.toMatch(/undefined|\[object Object\]/);
    });

    it('finds Persian that takes the direction of the line around it', () => {
      const mixed = '<p>Card: کارت</p><p dir="auto"><b>کارت</b></p><p>Card: <bdi>کارت</bdi></p>';
      expect(undirected(mixed)).toEqual(['Card: کارت']);
    });

    // But the event's form, which opens in the reader's own calendar and says which (`calendar`).
    const forms = pages.filter(([name]) => name !== 'the calendar week with an event open');
    it.each(forms)('sends the API the same from %s in either language', async (_, page) => {
      const english = sentValues(await page());
      fixtures.lang = undefined;
      expect(english).toEqual(sentValues(await page()));
    });

    it.each(pages)('gives what %s holds in Persian its own direction', async (_, page) => {
      expect(undirected(await page()).filter((text) => text !== 'بدنه')).toEqual([]);
    });
  });

  // T-2206: a heading that says where one is, and ids that name one thing each.
  // The frame has no heading of its own; the social rows draw every tab at once.
  it.each(pages.filter(([name]) => name !== 'the header'))(
    'gives %s its own h1, and no id twice',
    async (name, page) => {
      const html = await page();
      const social = name.startsWith('the social posts');
      const headings = html.match(/<h1[ >]/g) ?? [];
      if (social) expect(headings.length).toBeGreaterThan(0);
      else expect(headings).toHaveLength(1);
      const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
      if (!social) expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    },
  );

  it('keeps its smallest sizes under the utilities, so a 44 px summary stays 44 (T-2206)', () => {
    const css = readFileSync(join(__dirname, 'console.css'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    expect(css.trim()).toMatch(/^@layer base \{[\s\S]*\}$/);
  });

  it('never writes text in the brand’s fill colour, which light mode cannot read', () => {
    const files = readdirSync(__dirname, { recursive: true, encoding: 'utf8' }).filter(
      (file) => file.endsWith('.tsx') && !file.endsWith('.spec.tsx'),
    );
    expect(files.length).toBeGreaterThan(20);
    for (const file of files)
      expect(readFileSync(join(__dirname, file), 'utf8'), file).not.toMatch(/\btext-brand\b(?!-)/);
  });

  it('renders an empty console, an expired invitation and a missing agent in Persian', async () => {
    fixtures.snapshot = null;
    expect(englishWords(await render((await import('./(app)/page')).default()))).toEqual([]);
    fixtures.invitationOk = false;
    const expired = await render(
      (await import('./(open)/invite/[token]/page')).default({ params: params({ token: 't' }) }),
    );
    expect(expired).toContain('این دعوت دیگر باز نیست');
    expect(englishWords(expired)).toEqual([]);
    await expect(
      (await import('./(app)/agents/[name]/page')).default({ params: params({ name: 'nobody' }) }),
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it("words the computer's heartbeat in Persian in every state, on the frame and above an agent's controls (T-1906)", async () => {
    const frame = async () =>
      render((await import('./(app)/layout')).default({ children: <p>بدنه</p> }));
    const agentPage = async () =>
      render(
        (await import('./(app)/agents/[name]/page')).default({
          params: params({ name: 'data-auditor' }),
        }),
      );
    // The pages read the clock themselves, so it is fixed here. Tehran is UTC+03:30.
    const states: [string, string | null, string][] = [
      ['fresh', '2026-11-19T05:58:00Z', '2026-11-19T08:00:00Z'],
      ['late', '2026-11-18T22:24:00Z', '2026-11-19T06:56:00Z'],
      ['silent', '2026-11-18T22:24:00Z', '2026-11-20T04:24:00Z'],
      ['never', null, '2026-11-19T08:00:00Z'],
    ];
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      for (const [state, loaded_at, now] of states) {
        vi.setSystemTime(new Date(now));
        fixtures.heartbeat = { loaded_at, queued: { commands: 2, messages: 1 } };
        const html = await frame();
        // Under the frame's header and before the page, on every page.
        expect(html, state).toMatch(
          new RegExp(`<main [^>]*><div data-testid="pc-heartbeat" data-state="${state}"`),
        );
        expect(html.split('role="status"'), state).toHaveLength(2);
        expect(englishWords(html), state).toEqual([]);
        const agent = await agentPage();
        expect(agent, state).toContain(`data-testid="pc-heartbeat-compact" data-state="${state}"`);
        expect(agent, state).toContain(
          'هم‌گام‌سازی روزی سه بار است (۰۹:۲۵، ۱۵:۲۵، ۲۱:۲۵؛ وقت تهران)',
        );
        // One spelling: «هم‌گام» with its half-space, never joined.
        expect(agent, state).not.toContain('همگام');
        expect(html, state).not.toContain('همگام');
        expect(agent, state).not.toContain('ساعتی');
        expect(englishWords(agent), state).toEqual([]);
      }
      // The API did not answer: said as that, on both.
      fixtures.heartbeat = undefined;
      const unread = await frame();
      expect(unread).toContain('data-state="unread"');
      expect(unread).toContain('وضعیت رایانه خوانده نشد');
      expect(englishWords(unread)).toEqual([]);
      const agent = await agentPage();
      expect(agent).toContain('data-testid="pc-heartbeat-compact" data-state="unread"');
      expect(agent).not.toContain('هم‌گام‌سازی روزی');

      // The overview still read its snapshot: it says when that arrived (rule 4),
      // and says nothing of the kind while the frame's bar has the time itself.
      const overview = await render((await import('./(app)/page')).default());
      expect(overview).toContain('data-testid="snapshot-arrived"');
      expect(overview).toContain('۱۲ آبان ساعت ۰۸:۳۰ از رایانه رسیده است');
      expect(englishWords(overview)).toEqual([]);
      fixtures.heartbeat = { loaded_at: '2026-11-03T05:00:00Z', queued: null };
      expect(await render((await import('./(app)/page')).default())).not.toContain(
        'snapshot-arrived',
      );
      expect(englishWords(agent)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("translates what reaches the console in English, and never shows an agent's English description", async () => {
    const agentPage = await render(
      (await import('./(app)/agents/[name]/page')).default({
        params: params({ name: 'data-auditor' }),
      }),
    );
    expect(agentPage).not.toContain('Audits the correctness');
    expect(agentPage).toContain('متوقف شد: اجرای روزانه از آن می‌گذرد.');
    expect(agentPage).toContain('از اجرای بعدی با opus کار می‌کند.');
    expect(agentPage).toContain('توقف');
    const audit = await render(
      (await import('./(app)/audit/page')).default({ searchParams: params({}) }),
    );
    expect(audit).toContain('وارد شد');
    expect(audit).toContain('بایگانی کارت');
    const decisions = await render(
      (await import('./(app)/desk/[desk]/page')).default({
        params: params({ desk: 'mostafa' }),
        searchParams: params({ show: 'decided' }),
      }),
    );
    expect(decisions).toContain('میز تصمیم');
    expect(decisions).toContain('· مصطفی');
  });

  it("words the server's account commands in the audit trail (T-1880)", async () => {
    const { auditActionWords, auditReasonWords } = await import('./words');
    for (const action of [
      'console.invitation_created',
      'console.user_disabled',
      'console.user_enabled',
      'console.sessions_ended',
    ]) {
      const { words, known } = auditActionWords(action, CONSOLE_T.fa);
      expect(known, action).toBe(true);
      expect(words).toMatch(/[؀-ۿ]/);
    }
    expect(auditReasonWords('invitation made for Mohammad', CONSOLE_T.fa)).toBe(
      'دعوت‌نامه برای Mohammad ساخته شد',
    );
  });

  it('words every pre-launch checklist action in the audit trail, the agents’ new section too (T-1994)', async () => {
    const { auditActionWords } = await import('./words');
    for (const action of [
      'checklist.section_created',
      'checklist.item_created',
      'checklist.item_changed',
      'checklist.item_moved',
      'checklist.item_removed',
      'checklist.note_added',
    ]) {
      const { words, known } = auditActionWords(action, CONSOLE_T.fa);
      expect(known, action).toBe(true);
      expect(words).toMatch(/[؀-ۿ]/);
    }
    expect(auditActionWords('checklist.section_created', CONSOLE_T.fa).words).toBe(
      'بخش تازه در فهرست راه‌اندازی',
    );
  });

  it('gives every page a title in each language', async () => {
    for (const path of [
      './(app)/audit/page',
      './(app)/board/page',
      './(app)/calendar/page',
      './(app)/calendar/subscriptions/page',
      './(app)/canvas/page',
      './(app)/checklist/page',
      './(app)/competitors/page',
      './(app)/competitors/[id]/page',
      './(app)/competitors/compare/page',
      './(app)/findings/page',
      './(app)/findings/[id]/page',
      './(app)/members/page',
      './(app)/members/[id]/page',
      './(app)/model/page',
      './(app)/practice/page',
      './(app)/practice/compare/page',
      './(app)/providers/page',
      './(app)/reports/page',
      './(app)/requests/page',
      './(app)/robots/page',
      './(app)/robots/[name]/page',
      './(app)/robots/crew/page',
      './(app)/robots/crew/[name]/page',
      './(app)/robots/crew/journal/page',
      './(app)/robots/crew/contacts/page',
      './(app)/robots/crew/removal/page',
      './(app)/server/page',
      './(app)/settings/page',
      './(app)/settings/order/page',
      './(app)/social/page',
      './(open)/login/page',
      './(open)/invite/[token]/page',
    ]) {
      const { generateMetadata } = (await import(path)) as {
        generateMetadata: () => Promise<{ title: string }>;
      };
      fixtures.lang = undefined;
      expect(englishWords(`<p>${(await generateMetadata()).title}</p>`), path).toEqual([]);
      fixtures.lang = 'en';
      expect((await generateMetadata()).title, path).toMatch(/^[A-Z][\x20-\x7e’]+$/);
    }
  });

  // T-2321: a page is headed by the name its link has, so whoever pressed it knows they arrived.
  it.each(['fa', 'en'] as const)('heads each page as the menu names it, in %s', async (lang) => {
    fixtures.lang = lang === 'en' ? lang : undefined;
    const headed = async (path: string) => {
      const { default: Page } = (await import(`./(app)${path}/page`)) as {
        default: (props: { searchParams: Promise<object> }) => Promise<ReactNode>;
      };
      const html = await render(Page({ searchParams: params({}) }));
      return /<h1[^>]*>(.*?)<\/h1>/s.exec(html)?.[1];
    };
    const menu = await render((await import('./(app)/layout')).default({ children: null }));
    for (const path of ['/board', '/calendar', '/checklist', '/canvas', '/providers', '/audit']) {
      const name = new RegExp(`<a [^>]*href="[^"]*${path}"[^>]*>(.*?)</a>`, 's').exec(menu)?.[1];
      expect(name, path).toMatch(/\S/);
      expect(await headed(path), path).toBe(name!.replace(/<[^>]*>/g, ''));
    }
  });

  // T-2322: under `no-referrer` a form pressed before the script names no origin, and Next refuses it.
  it('lets an invitation’s forms name their origin, and no other site the invitation', async () => {
    const { generateMetadata } = await import('./(open)/invite/[token]/page');
    expect((await generateMetadata()).referrer).toBe('same-origin');
  });

  it('names each desk in its title (T-2230)', async () => {
    const { generateMetadata } = await import('./(app)/desk/[desk]/page');
    const title = async (desk: string) =>
      (await generateMetadata({ params: params({ desk }) })).title;
    expect(await title('mostafa')).toBe('منتظر تصمیم مصطفی');
    expect(await title('mohammad')).toBe('منتظر تصمیم محمد');
  });

  it('lays the menu out as a sticky, scrolling column at the inline-start edge (T-1871)', async () => {
    const html = await render((await import('./(app)/layout')).default({ children: <p>بدنه</p> }));
    const header = /<header [^>]*>/.exec(html)?.[0] ?? '';
    // One row that stays at the top on a phone, a column from 1024px (T-2207).
    expect(header).toContain('sticky top-0');
    expect(header).toContain('lg:h-dvh');
    expect(header).toContain('lg:w-64');
    expect(header).toContain('lg:border-e');
    // The header comes first, so in a right-to-left document it stands on the right.
    expect(html.indexOf('<header')).toBeLessThan(html.indexOf('<main'));
    expect(html).toMatch(/<main [^>]*lg:flex-1/);
    expect(html).toContain('aria-label="منوی کنسول"');
    expect(html).toMatch(/<a [^>]*aria-current="page"[^>]*>.*?یافته‌ها/);
    for (const label of ['نمای کلی', 'بوم کسب‌وکار', 'شبکه‌های اجتماعی', 'کارنامه‌ی کنسول']) {
      expect(html).toContain(label);
    }
    expect(html).not.toMatch(/\b(ml|mr|pl|pr|left|right|border-l|border-r)-/);
  });

  it('keeps the document Persian and right to left until a browser asks for English', () => {
    const layout = readFileSync(join(__dirname, 'layout.tsx'), 'utf8');
    expect(layout).toContain('<html lang={t.lang} dir={t.dir}>');
    for (const unset of [undefined, '', 'de', 'EN']) expect(consoleLangOf(unset)).toBe('fa');
    expect([CONSOLE_T.fa.lang, CONSOLE_T.fa.dir]).toEqual(['fa', 'rtl']);
    expect([CONSOLE_T.en.lang, CONSOLE_T.en.dir]).toEqual(['en', 'ltr']);
  });
});

describe('the agents', () => {
  it('gives every agent of the team a title and description in each language', async () => {
    const { AGENT_DESCRIPTIONS, AGENT_TITLES } = await import('./ui');
    const team = readdirSync(join(__dirname, '..', '..', '..', '..', '..', '.claude', 'agents'))
      .filter((name) => name.endsWith('.md'))
      .map((name) => name.replace(/\.md$/, ''));
    expect(team.length).toBeGreaterThanOrEqual(16);
    for (const name of team) {
      expect(AGENT_TITLES[name], name).toBeDefined();
      expect(AGENT_DESCRIPTIONS[name], name).toBeDefined();
      expect(
        englishWords(`<p>${AGENT_TITLES[name]!.fa} ${AGENT_DESCRIPTIONS[name]!.fa}</p>`),
        name,
      ).toEqual([]);
      expect(`${AGENT_TITLES[name]!.en} ${AGENT_DESCRIPTIONS[name]!.en}`, name).not.toMatch(
        /[\u0600-\u06ff]|undefined/,
      );
    }
  });
});

describe('the schematic', () => {
  it('words every kind of box in Persian', async () => {
    const words = await import('./schematic');
    for (const table of [
      words.TRIGGER_WORDS,
      words.INPUT_WORDS,
      words.LIMIT_WORDS,
      words.OUTPUT_WORDS,
      words.READER_WORDS,
      words.SECTION_WORDS,
    ]) {
      for (const [kind, label] of Object.entries(table)) {
        expect(englishWords(`<p>${label.fa}</p>`), kind).toEqual([]);
      }
    }
  });

  it('draws each section, right to left, in both layouts, with a legend', async () => {
    const { AgentSchematic } = await import('./schematic');
    const html = renderToStaticMarkup(<AgentSchematic agent={agent()} />);
    expect(html.match(/<svg/g)).toHaveLength(2);
    expect(html).toContain('data-layout="wide"');
    expect(html).toContain('data-layout="narrow"');
    for (const section of [
      'triggers',
      'inputs',
      'method',
      'limits',
      'outputs',
      'readers',
      'legend',
    ]) {
      expect(html.match(new RegExp(`data-section="${section}"`, 'g')), section).toHaveLength(2);
    }
    expect(html).toContain('direction="rtl"');
    expect(html).toContain('role="img"');
    expect(html).toContain('چطور بازرس داده کار می‌کند');
    expect(html).toContain('هر روز، در اجرای روزانه');
    expect(html).toContain('مدل: sonnet');
    expect(html).toContain('سنجش نمونه‌ای سایت زنده');
    expect(html).toContain('مدیر دفتر'); // a reader, by its Persian title
    expect(html).toContain('مدیر بازاریابی'); // team-reports, as titles
    expect(html).toContain('>۳<'); // step numbers in Persian digits
    // Paths stay left to right.
    expect(html).toMatch(/direction="ltr"[^>]*>⁦data-audit\/run\.sh⁩</);
    // The site's tokens, never a written colour (T-602).
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i);
    expect(englishWords(html)).toEqual([]);
  });

  it('stacks the narrow drawing top to bottom and lays the wide one out in columns', async () => {
    const { AgentSchematic } = await import('./schematic');
    const html = renderToStaticMarkup(<AgentSchematic agent={agent()} />);
    const [wide, narrow] = [...html.matchAll(/<svg viewBox="0 0 (\d+) (\d+)"/g)].map((m) => [
      Number(m[1]),
      Number(m[2]),
    ]);
    expect(wide![0]).toBeGreaterThan(900);
    expect(narrow![0]).toBeLessThanOrEqual(360);
    expect(narrow![1]).toBeGreaterThan(wide![1]!);
    expect(html).toContain('class="hidden sm:block"');
    expect(html).toContain('class="sm:hidden"');
  });

  it("draws an older snapshot's agent from what it has, in Persian", async () => {
    const { AgentSchematic, flowFor } = await import('./schematic');
    const old = agent({ flow: undefined });
    const flow = flowFor(old);
    expect(flow.triggers.map((t) => t.kind)).toEqual(['schedule', 'run-now', 'chat']);
    expect(flow.inputs.map((i) => i.kind)).toEqual([
      'rules',
      'skill',
      'memory',
      'repository',
      'live-site',
    ]);
    expect(flow.outputs).toEqual([
      { kind: 'report', detail: 'E:/FMIP/data-audit/reports/' },
      { kind: 'findings', detail: 'E:/FMIP/ops/findings/' },
    ]);
    // Its steps are its skill's English headings: they wait for the next snapshot.
    expect(flow.steps).toEqual([]);
    const html = renderToStaticMarkup(<AgentSchematic agent={old} />);
    expect(html).toContain('گام‌ها با به‌روزرسانی بعدی رایانه دیده می‌شوند.');
    expect(englishWords(html)).toEqual([]);
  });

  it('drops a box of a kind it does not know rather than show it', async () => {
    const { flowFor } = await import('./schematic');
    const odd = agent({
      flow: {
        ...FULL_FLOW,
        inputs: [
          { kind: 'telepathy' as never, detail: null },
          { kind: 'web', detail: null },
        ],
      },
    });
    expect(flowFor(odd).inputs).toEqual([{ kind: 'web', detail: null }]);
  });
});
