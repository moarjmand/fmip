/**
 * What the crew may not do however its day was planned (T-2455, D-658): with
 * whom it may speak, how much of a conversation may be its own, and how much of
 * the language model it may use. In code and never in a prompt: a model can be
 * talked out of its instructions.
 *
 * Each rule answers with the reason it says no, a word for the journal, or null.
 */

/** Who wrote a line. The twelve robots of D-610 write nothing. */
export type Voice = 'person' | 'crew';

/** The most of the crew's posts one after another once a person has written there. */
export const CREW_IN_A_ROW = 2;
/** The most of the crew's posts in a conversation no person has written in yet. */
export const CREW_BEFORE_A_PERSON = 3;
/** The most of the crew's messages of a day in a room where there are only robots. */
export const CREW_ALONE_A_DAY = 12;

/** Whether one more post fits, from who wrote there, the newest first. */
export function mayPostAfter(newestFirst: readonly Voice[]): 'its_turn_is_over' | null {
  const person = newestFirst.indexOf('person');
  const since = person === -1 ? newestFirst.length : person;
  return since >= (person === -1 ? CREW_BEFORE_A_PERSON : CREW_IN_A_ROW)
    ? 'its_turn_is_over'
    : null;
}

/** The same in a group's room: where people are, as above; where there are none, a day's measure. */
export function mayWriteInRoom(room: {
  people: number;
  newestFirst: readonly Voice[];
  crewToday: number;
}): 'its_turn_is_over' | 'enough_for_today' | null {
  if (room.people > 0) return mayPostAfter(room.newestFirst);
  return room.crewToday >= CREW_ALONE_A_DAY ? 'enough_for_today' : null;
}

/** The most polls of the crew's that may stand open in one group: the places are the group's (rev-2026-12-29-20). */
export const CREW_POLLS_OPEN = 1;
/** The most rooms for a match the crew opens in one group in a day. */
export const CREW_ROOMS_A_DAY = 1;

/** The most members of the crew in a group that a person made or is in. */
export const CREW_IN_A_GROUP = 3;

export function mayJoinGroup(group: { people: number; crew: number }): 'enough_of_us' | null {
  return group.people > 0 && group.crew >= CREW_IN_A_GROUP ? 'enough_of_us' : null;
}

/** The most times a day the whole crew turns to one person unasked. */
export const TOUCHES_A_DAY = 2;
/** The most answers a day one person gets from the whole crew. */
export const ANSWERS_A_DAY = 12;

export interface Person {
  /** On `crew_contact`. */
  listed: boolean;
  /** Friend requests, first messages, invitations and mentions from the crew today. */
  touched: number;
  /** Answers from the crew today. */
  answered: number;
}

/** Whether it may turn to somebody who did not turn to it: a request, a message, an invitation. */
export function mayTouch(person: Person): 'not_on_the_list' | 'enough_for_today' | null {
  if (!person.listed) return 'not_on_the_list';
  return person.touched >= TOUCHES_A_DAY ? 'enough_for_today' : null;
}

/** Whether it may answer somebody who wrote to it. */
export function mayAnswer(person: Person): 'not_on_the_list' | 'enough_for_today' | null {
  if (!person.listed) return 'not_on_the_list';
  return person.answered >= ANSWERS_A_DAY ? 'enough_for_today' : null;
}

export interface Line {
  author_id: string;
  text: string;
}

/**
 * The lines that may be put before the language model: the crew's own, and
 * those of the members on the list. The only way into a prompt for anything
 * somebody wrote (D-658 point 6); everybody else's are left out, unread.
 */
export function mayBeHeard<L extends Line>(
  lines: readonly L[],
  crew: ReadonlySet<string>,
  contact: ReadonlySet<string>,
): L[] {
  return lines.filter(({ author_id: author }) => crew.has(author) || contact.has(author));
}

/** The free plan is shared with `/ask`, the moderation assistant and the summaries. */
export const CALLS_A_DAY = 120;
export const TOKENS_A_DAY = 150_000;
export const FAILURES_IN_A_ROW = 5;
/**
 * The plan answers two calls in any minute, whoever makes them (measured on
 * 2026-12-29 over fifteen days: with two answered in the last minute, 261 of
 * 284 failed). One of the two is left to whoever is waiting for an answer.
 */
export const SECONDS_BETWEEN_CALLS = 60;

export interface ModelUse {
  /** Calls to the model today, the failed ones too. */
  calls: number;
  tokens: number;
  /** How many of the newest calls failed, one after another. */
  failures: number;
  /** Seconds since the newest call for anything, the site's own among them; null when there was none lately. */
  since: number | null;
}

export function mayAskModel(
  use: ModelUse,
): 'no_calls_left' | 'no_tokens_left' | 'model_failing' | 'too_soon' | null {
  if (use.calls >= CALLS_A_DAY) return 'no_calls_left';
  if (use.tokens >= TOKENS_A_DAY) return 'no_tokens_left';
  if (use.failures >= FAILURES_IN_A_ROW) return 'model_failing';
  return use.since !== null && use.since < SECONDS_BETWEEN_CALLS ? 'too_soon' : null;
}
