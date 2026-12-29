import { createHash } from 'node:crypto';
import type { CrewLanguage, Habit, Mission, Persona } from './persona';

/**
 * What one of the crew sets out to do in a day (T-2455, D-658 point 5): which
 * acts, in which order and when, from its persona, the date and a seed, and
 * from nothing else. The same three always give the same day, so that a day can
 * be worked out again and two days compared.
 *
 * On what an act is done is not here: it is found when its time comes, from
 * what the member itself sees, with the act's own seed (`acts/`).
 */

/** Every act of a planned day, by the habit it belongs to, and how often it is drawn there. */
export const ACTS = {
  read_home: ['read', 3],
  read_match: ['read', 4],
  read_story: ['read', 3],
  read_table: ['read', 2],
  read_team: ['read', 2],
  read_player: ['read', 1],
  search: ['read', 2],
  read_notifications: ['read', 2],
  predict: ['predict', 6],
  change_prediction: ['predict', 1],
  post_panel: ['talk', 3],
  reply_panel: ['talk', 3],
  react_panel: ['talk', 3],
  write_analysis: ['talk', 0],
  follow: ['social', 4],
  follow_member: ['social', 1],
  edit_profile: ['social', 0.5],
  save_story: ['social', 2],
  friend_request: ['social', 2],
  answer_requests: ['social', 2],
  direct_message: ['social', 3],
  create_group: ['groups', 1],
  join_group: ['groups', 2],
  invite_to_group: ['groups', 1],
  group_message: ['groups', 4],
  open_thread: ['groups', 1],
  create_poll: ['groups', 1],
  vote_poll: ['groups', 2],
} as const satisfies Record<string, readonly [Habit, number]>;
export type ActName = keyof typeof ACTS;

/** The acts by which the crew turns to a person unasked, where one is meant. */
export const TOUCHES: readonly ActName[] = [
  'react_panel',
  'friend_request',
  'direct_message',
  'invite_to_group',
];
/** The acts that answer what a person wrote; a post under a person's own line is one, whatever it was meant as. */
export const ANSWERS: readonly ActName[] = ['post_panel', 'reply_panel', 'group_message'];

/** What a mission adds to the draw. */
const MORE: Record<Mission, Partial<Record<ActName, number>>> = {
  match_talk: { post_panel: 3, reply_panel: 3 },
  predictions: { predict: 4, change_prediction: 3 },
  live_match: { read_match: 5, reply_panel: 2 },
  lower_leagues: { read_table: 2, predict: 3 },
  following: { follow: 4, follow_member: 3 },
  tables_and_numbers: { read_table: 5, read_team: 2 },
  odd_input: { search: 5, group_message: 2 },
  messages: { direct_message: 5, answer_requests: 2 },
  many_competitions: { read_table: 3, read_match: 3, follow: 2 },
  news: { read_story: 6, save_story: 5 },
  persian_pages: { read_home: 3, read_story: 2, read_match: 2 },
  groups: { group_message: 4, create_poll: 2, open_thread: 2 },
  analyses: { write_analysis: 4 },
  first_steps: { follow: 3, edit_profile: 2, join_group: 3, read_home: 2 },
};

/** How many acts of each habit a day has, for a habit of 1 to 5. */
const A_DAY: Record<Habit, (habit: number) => number> = {
  read: (habit) => 1 + habit,
  predict: (habit) => habit,
  talk: (habit) => Math.ceil(habit / 2),
  social: (habit) => Math.ceil(habit / 2),
  groups: (habit) => Math.ceil(habit / 2),
};

/** The hours it is awake, UTC: the days of its readers, and the evening's matches. */
const AWAKE: Record<CrewLanguage, readonly [number, number]> = { en: [7, 23], fa: [5, 21] };

/** Fractions from 0 up to 1, the same ones for the same seed. */
export function dice(seed: string): () => number {
  let state = createHash('sha256').update(seed).digest().readUInt32LE(0);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** One of a list, by its weight; null when nothing has any. */
export function draw<T>(roll: () => number, from: readonly (readonly [T, number])[]): T | null {
  const whole = from.reduce((sum, [, weight]) => sum + weight, 0);
  if (whole <= 0) return null;
  let left = roll() * whole;
  for (const [one, weight] of from) {
    left -= weight;
    if (left < 0) return one;
  }
  return from.filter(([, weight]) => weight > 0).at(-1)![0];
}

export interface PlannedAct {
  /** Which act of the day, from 1: with the name and the day, its key. */
  number: number;
  planned_for: Date;
  act: ActName;
  /** What its own choices are drawn from. */
  seed: string;
}

/** The acts of one habit with their weights for this mission. */
const drawOf = (habit: Habit, mission: Mission): [ActName, number][] =>
  (Object.keys(ACTS) as ActName[])
    .filter((act) => ACTS[act][0] === habit)
    .map((act) => [act, ACTS[act][1] + (MORE[mission][act] ?? 0)]);

/** One day of one of the crew; `day` is `2026-12-30`, in UTC. */
export function planDay(name: string, persona: Persona, day: string, salt: string): PlannedAct[] {
  const seed = `${salt}/${name}/${day}`;
  const roll = dice(seed);
  // A day begins with who wrote, so that nobody waits on the draw for an answer.
  const acts: ActName[] = ['read_notifications', 'answer_requests'];
  const drawn: ActName[] = [];
  for (const habit of ['read', 'predict', 'talk', 'social', 'groups'] as const) {
    const from = drawOf(habit, persona.mission);
    for (let n = A_DAY[habit](persona.habits[habit]); n > 0; n -= 1) {
      const act = draw(roll, from);
      if (act !== null) drawn.push(act);
    }
  }
  // Shuffled, so that it does not read all morning and talk all night.
  for (let at = drawn.length - 1; at > 0; at -= 1) {
    const other = Math.floor(roll() * (at + 1));
    [drawn[at], drawn[other]] = [drawn[other]!, drawn[at]!];
  }
  acts.push(...drawn);

  const [from, to] = AWAKE[persona.language];
  const start = Date.parse(`${day}T00:00:00Z`) + from * 3_600_000;
  const times = acts.map(() => start + Math.floor(roll() * (to - from) * 3600) * 1000);
  times.sort((a, b) => a - b);
  return acts.map((act, at) => ({
    number: at + 1,
    planned_for: new Date(times[at]!),
    act,
    seed: `${seed}/${at + 1}`,
  }));
}
