import type { Ask, CrewAnswer, CrewRequest } from './caller';
import type { CrewWords } from './journal-store';
import type { Persona } from './persona';
import type { ActName } from './plan';
import type { Person } from './rules';
import type { ToSay, Written } from './writer';

/** One thing a member does: what it asks, and what it makes of the answer. */
export interface CrewAct {
  request: CrewRequest;
  /** The refusals it may meet and knows of, by the site's own word for each. */
  expects?: readonly string[];
  /** A door that has to be shut: one of `expects` is what it came for, and to be let in is a fault. */
  shut?: true;
  /** The ids of what it made, from the answer. */
  made?: (body: unknown) => Record<string, string>;
  /** Looks for it again as any member would; whether it is there. */
  look?: (made: Record<string, string> | null) => Promise<boolean>;
  words?: CrewWords;
}

/** Somebody the crew meets on the site. */
export type Known = { id: string; crew: true } | ({ id: string; crew: false } & Person);

/** What an act is about, found; or why there is nothing to do, a word for the journal. */
export type Found = { target: Record<string, string>; act: CrewAct } | { skip: string };

/** The minute one of the crew does something: who it is, and all it may use. */
export interface Moment {
  name: string;
  user_id: string;
  persona: Persona;
  now: Date;
  /** Its own choices, the same ones for the same act of the same day. */
  roll: () => number;
  /** Asks the site as this member, whatever the answer. */
  ask: Ask;
  /** Asks for something that must be there: any other answer ends the act and is written down. */
  see: <T>(request: CrewRequest) => Promise<T>;
  /** The usernames of the others of the crew that act now. */
  others: () => Promise<string[]>;
  /** Who these usernames are to the crew: one of them, or a person and what they agreed to. */
  know: (usernames: readonly string[]) => Promise<Map<string, Known>>;
  /** How often the whole crew has done this today. */
  doneToday: (act: ActName) => Promise<number>;
  /** Its words on this, checked; or why it has none. */
  say: (what: Omit<ToSay, 'name' | 'persona'>) => Promise<Written>;
}

/** Finds what one kind of act is about today and says how it is done. */
export type Doer = (moment: Moment) => Promise<Found>;

/** The site did not show what every member sees. */
export class CrewSawError extends Error {
  constructor(
    readonly route: string,
    readonly answer: CrewAnswer,
  ) {
    super(`${route} answered ${String(answer.status)}`);
  }
}

/** A list in another order, by the act's own dice: weight decides who stands first. */
export function shuffled<T>(
  roll: () => number,
  from: readonly T[],
  weight: (one: T) => number = () => 1,
): T[] {
  return from
    .map((one) => ({ one, key: weight(one) <= 0 ? -1 : roll() ** (1 / weight(one)) }))
    .filter(({ key }) => key >= 0)
    .sort((a, b) => b.key - a.key)
    .map(({ one }) => one);
}
