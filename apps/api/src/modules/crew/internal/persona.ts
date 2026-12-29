/**
 * Who one of the crew is (T-2451, D-658), as `crew_persona` keeps it: written
 * by hand in `packages/db/scripts/data/crew.json`, a new version for a change.
 */
export type CrewLanguage = 'en' | 'fa';

/** The language a line is written in, by its letters; null when it has none. */
export function languageOf(text: string): CrewLanguage | null {
  const persian = text.match(/[\u0620-\u06ff]/gu)?.length ?? 0;
  const latin = text.match(/[A-Za-z]/g)?.length ?? 0;
  if (persian === latin) return null;
  return persian > latin ? 'fa' : 'en';
}

export const HABITS = ['read', 'predict', 'talk', 'social', 'groups'] as const;
export type Habit = (typeof HABITS)[number];

/** What it is there to try, beside doing a little of everything. */
export const MISSIONS = [
  'match_talk',
  'predictions',
  'live_match',
  'lower_leagues',
  'following',
  'tables_and_numbers',
  'odd_input',
  'messages',
  'many_competitions',
  'news',
  'persian_pages',
  'groups',
  'analyses',
  'first_steps',
] as const;
export type Mission = (typeof MISSIONS)[number];

/** Which way its picks lean, where the numbers leave it a choice. */
export const LEANS = [
  'attack',
  'defence',
  'favourite',
  'home',
  'underdog',
  'draw',
  'form',
  'table',
  'coin',
] as const;
export type Lean = (typeof LEANS)[number];

export interface Persona {
  display_name: string;
  display_name_fa: string;
  language: CrewLanguage;
  lean: Lean;
  mission: Mission;
  teams: { id: string; name: string }[];
  competitions: { id: string; name: string }[];
  /** 1 to 5 each. */
  habits: Record<Habit, number>;
  /** How it writes, in words for the model. */
  voice: string;
}

const isOneOf = <T extends string>(of: readonly T[], value: unknown): value is T =>
  of.includes(value as T);

/** A stored persona, read once: one that does not say what the code needs is refused by name. */
export function readPersona(name: string, stored: Record<string, unknown>): Persona {
  const one = stored as unknown as Persona;
  const wrong = [
    ...(['display_name', 'display_name_fa', 'voice'] as const).filter(
      (key) => typeof one[key] !== 'string' || one[key].trim() === '',
    ),
    ...(isOneOf(['en', 'fa'], one.language) ? [] : ['language']),
    ...(isOneOf(LEANS, one.lean) ? [] : ['lean']),
    ...(isOneOf(MISSIONS, one.mission) ? [] : ['mission']),
    ...(['teams', 'competitions'] as const).filter(
      (key) => !Array.isArray(one[key]) || one[key].some((of) => typeof of?.id !== 'string'),
    ),
    ...HABITS.filter((habit) => ![1, 2, 3, 4, 5].includes(one.habits?.[habit])),
  ];
  if (wrong.length > 0) throw new Error(`the persona ${name} is not whole: ${wrong.join(', ')}`);
  return one;
}
