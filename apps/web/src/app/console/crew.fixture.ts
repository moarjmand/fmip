import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ConsoleCrewRemoval,
  ConsoleCrewRemovalPreview,
  ConsoleCrewAct,
  ConsoleCrewActsResponse,
  ConsoleCrewContactsResponse,
  ConsoleCrewMark,
  ConsoleCrewMember,
  ConsoleCrewMemberResponse,
  ConsoleCrewResponse,
  ConsoleCrewTrouble,
} from '@fmip/contracts';
import { SITE_NOW, after, before } from './site.fixture';

/**
 * The crew as the command on the server makes it, its names and voices word for
 * word, with made-up acts, members and matches (T-2465): for the specs only.
 */

export const CREW_DATA = JSON.parse(
  readFileSync(
    join(import.meta.dirname, '../../../../../packages/db/scripts/data/crew.json'),
    'utf8',
  ),
) as {
  name: string;
  display_name: string;
  display_name_fa: string;
  language: 'en' | 'fa';
  lean: string;
  mission: string;
  voice: string;
  habits: Record<string, number>;
}[];

export const crewMark = (
  minutes: number,
  change: ConsoleCrewMark['change'],
  reason: string,
): ConsoleCrewMark => ({ at: before(minutes), by: 'sample_admin', reason, change });

const NONE = { done: 0, refused: 0, failed: 0, skipped: 0, waiting: 0 };

/** The first stopped and hidden, as all of them begin; the rest at work. */
export const CREW: ConsoleCrewMember[] = CREW_DATA.map((one, index) => ({
  name: one.name,
  username: `agent-crew-${one.name}`,
  display_name: one.display_name,
  display_name_fa: one.display_name_fa,
  whole: true,
  language: one.language,
  mission: one.mission,
  acting: index > 0,
  shown: index > 0,
  persona_version: 1,
  today:
    index === 0 ? NONE : { done: 4 + (index % 3), refused: 0, failed: 0, skipped: 1, waiting: 5 },
  next: index === 0 ? null : { act: 'predict', at: after(20 + index) },
  last_act_at: index === 0 ? null : before(3 + index),
  switched_at: before(60 * 24 * 2 + index),
  last_change:
    index === 0
      ? crewMark(60 * 24 * 3, 'created', 'شروع گروه')
      : crewMark(60 * 24 * 2, 'started', 'روز اول، بیست ربات'),
}));

export const CREW_TROUBLES: ConsoleCrewTrouble[] = [
  {
    kind: 'failed',
    act: 'reply_panel',
    route: 'POST /panels/:id/posts',
    http_status: 500,
    why: 'site_fault',
    times: 3,
    members: 2,
    took_ms: null,
    first_at: before(60 * 30),
    last_at: before(40),
  },
  {
    kind: 'refused',
    act: 'follow',
    route: 'PUT /follows/teams/:id',
    http_status: 403,
    why: 'robot_not_open',
    times: 2,
    members: 1,
    took_ms: null,
    first_at: before(60 * 50),
    last_at: before(60 * 5),
  },
  {
    kind: 'not_seen',
    act: 'save_story',
    route: null,
    http_status: null,
    why: null,
    times: 1,
    members: 1,
    took_ms: null,
    first_at: before(60 * 9),
    last_at: before(60 * 9),
  },
  {
    kind: 'slow',
    act: 'read_table',
    route: 'GET /competitions/:id',
    http_status: 200,
    why: null,
    times: 1,
    members: 1,
    took_ms: 3400,
    first_at: before(60 * 7),
    last_at: before(60 * 7),
  },
];

export const crewAnswer = (over: Partial<ConsoleCrewResponse> = {}): ConsoleCrewResponse => ({
  generated_at: SITE_NOW,
  acting: 'ready',
  made_at: before(60 * 24 * 3),
  members: CREW,
  today: { done: 96, refused: 1, failed: 0, skipped: 14, waiting: 88 },
  words: {
    written: 31,
    calls: { used: 40, of: 400 },
    tokens: { used: 61_000, of: 400_000 },
    stopped: null,
  },
  troubles: CREW_TROUBLES,
  contacts: { listed: 2, people: 9 },
  removal: null,
  ...over,
});

const act = (id: number, over: Partial<ConsoleCrewAct>): ConsoleCrewAct => ({
  id: String(id),
  name: CREW[1]!.name,
  act: 'read_home',
  outcome: 'done',
  planned_for: before(10 * id + 1),
  finished_at: before(10 * id),
  why: null,
  expected: null,
  seen: null,
  route: null,
  http_status: null,
  took_ms: null,
  match: null,
  about: null,
  group: null,
  member: null,
  said: null,
  withheld: false,
  said_gone_at: null,
  ...over,
});

/** One of every way an act can end, and of everything it can be about. */
export const CREW_ACTS_DONE: ConsoleCrewAct[] = [
  act(1, {
    act: 'post_panel',
    route: 'POST /panels/:id/posts',
    http_status: 201,
    took_ms: 180,
    seen: true,
    said: 'مهاباد امشب با یک گل می‌برد.',
    match: { id: 'm1', home: 'مهاباد', away: 'سردشت' },
  }),
  act(2, {
    act: 'direct_message',
    member: 'sample_member',
    said: 'فردا کدام بازی را می‌بینی؟',
    http_status: 201,
    route: 'POST /conversations/:id/messages',
  }),
  act(3, { act: 'group_message', withheld: true }),
  act(4, {
    act: 'follow',
    about: 'مهاباد',
    outcome: 'refused',
    why: 'robot_not_open',
    expected: false,
    http_status: 403,
    route: 'PUT /follows/teams/:id',
  }),
  act(5, { act: 'predict', outcome: 'skipped', why: 'no_match' }),
  act(6, {
    act: 'reply_panel',
    outcome: 'failed',
    why: 'site_fault',
    http_status: 500,
    route: 'POST /panels/:id/posts',
  }),
  act(7, { act: 'group_message', group: 'گروه نمونه', said_gone_at: before(5) }),
  act(8, { act: 'save_story', seen: false }),
  act(9, { act: 'read_table', outcome: 'waiting', finished_at: null, planned_for: after(30) }),
];

export const crewActsAnswer = (
  over: Partial<ConsoleCrewActsResponse> = {},
): ConsoleCrewActsResponse => ({
  generated_at: SITE_NOW,
  acts: CREW_ACTS_DONE,
  total: CREW_ACTS_DONE.length,
  page: 1,
  ...over,
});

export const crewMemberAnswer = (
  name = CREW[1]!.name,
  over: Partial<ConsoleCrewMemberResponse> = {},
): ConsoleCrewMemberResponse => {
  const data = CREW_DATA.find((one) => one.name === name)!;
  return {
    generated_at: SITE_NOW,
    acting: 'ready',
    member: CREW.find((one) => one.name === name)!,
    persona: {
      version: 1,
      since: before(60 * 24 * 3),
      voice: data.voice,
      lean: data.lean,
      habits: data.habits,
      teams: [{ id: 't1', name: 'مهاباد' }],
      competitions: [],
    },
    ...over,
  };
};

export const crewContactsAnswer = (
  over: Partial<ConsoleCrewContactsResponse> = {},
): ConsoleCrewContactsResponse => ({
  generated_at: SITE_NOW,
  acting: 'ready',
  contacts: [
    {
      username: 'sample_member',
      display_name: 'عضو نمونه',
      active: true,
      added: { at: before(60 * 24), by: 'sample_admin', reason: 'روز اول' },
    },
    {
      username: 'former_member',
      display_name: 'عضو پیشین',
      active: false,
      added: { at: before(60 * 48), by: 'sample_admin', reason: 'روز اول' },
    },
  ],
  choices: {
    members: [
      { username: 'another_member', display_name: 'عضو دیگر' },
      { username: 'third_member', display_name: 'عضو سوم' },
    ],
    total: 2,
  },
  ...over,
});

export const crewRemoval = (over: Partial<ConsoleCrewRemoval> = {}): ConsoleCrewRemoval => ({
  id: 'r1',
  scope: 'activity',
  names: CREW.map((one) => one.name),
  asked: { at: before(12), by: 'sample_admin', reason: 'پایان دوره‌ی آزمایش' },
  state: 'running',
  held: null,
  total: 640,
  gone: { posts: 120, predictions: 200 },
  finished_at: null,
  ...over,
});

/** Everything a preview can hold, and a count this page has no word for. */
export const crewRemovalPreview = (
  over: Partial<ConsoleCrewRemovalPreview> = {},
): ConsoleCrewRemovalPreview => ({
  scope: 'activity',
  names: CREW.map((one) => one.name),
  gone: { predictions: 412, posts: 96, a_new_count: 2, messages: 130, polls: 0 },
  total: 640,
  people: { reactions: 7, votes: 3, followers: 0 },
  groups: [
    { id: 'g1', name: 'گروه نمونه', goes: 'person', to: 'sample_member' },
    { id: 'g2', name: 'گروه خالی', goes: 'deleted', to: null },
  ],
  waits: { groups: 0, accounts: 0 },
  ...over,
});
