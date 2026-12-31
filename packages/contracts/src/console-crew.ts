/**
 * The agents console's page of the robot crew (T-2464, D-658): who they are,
 * what each did today and what came of it, what went wrong, whom they may
 * speak with, and the removal of what they did. Nothing here is counted into a
 * member's rating (rule 8) or stands beside a forecast (rule 6), and the
 * journal keeps none of what a member wrote: ids, and the robot's own words.
 */
import type { ConsoleSiteActing, ConsoleSiteMark } from './console-site';

/** The word that stands for the whole crew in an address of a change. */
export const CONSOLE_CREW_ALL = 'all';
/** How many acts one page of the journal has, and the last page that may be asked for. */
export const CONSOLE_CREW_ACTS_PAGE = 30;
export const CONSOLE_CREW_PAGES = 500;
/** What went wrong is gathered over so many days. */
export const CONSOLE_CREW_TROUBLE_DAYS = 7;
/** An answer slower than this is one of the troubles. */
export const CONSOLE_CREW_SLOW_MS = 2000;

/** The most lines of what went wrong; a list as long as this may leave some out. */
export const CONSOLE_CREW_TROUBLES = 50;

/** Why a removal, or its preview, answers 409, said as it is answered, so that a page can tell them apart. */
export const CONSOLE_CREW_REMOVAL_CONFLICTS = {
  running: 'A removal runs already.',
  changed: 'That is not the number of what would go now.',
  busy: 'It cannot be counted at this moment; ask again.',
  too_much: 'It is too much to count at once; ask for fewer of them.',
} as const;
/** The 409 of a start of one whose acts are being removed: nothing changed, and it waits. */
export const CONSOLE_CREW_REMOVING = 'What it did is being removed now.';
export type ConsoleCrewRemovalConflict = keyof typeof CONSOLE_CREW_REMOVAL_CONFLICTS;

/** How an act stands: to be done or under way, done, refused by the site, failed, or not done for a reason. */
export const CONSOLE_CREW_OUTCOMES = ['waiting', 'done', 'refused', 'failed', 'skipped'] as const;
export type ConsoleCrewOutcome = (typeof CONSOLE_CREW_OUTCOMES)[number];

export const CONSOLE_CREW_REMOVAL_SCOPES = ['activity', 'accounts'] as const;
export type ConsoleCrewRemovalScope = (typeof CONSOLE_CREW_REMOVAL_SCOPES)[number];

/** The acts of one day by how they stand, UTC. */
export type ConsoleCrewDay = Record<ConsoleCrewOutcome, number>;

/** The last change made to one of them, from the console or by the command on the server. */
export interface ConsoleCrewMark extends ConsoleSiteMark {
  change: 'created' | 'started' | 'stopped' | 'persona_changed';
}

export interface ConsoleCrewMember {
  /** Its name on the list: `rabona` of `agent-crew-rabona`. */
  name: string;
  /** Null once its account has been removed; its journal stays. */
  username: string | null;
  /** Its name on the list where `whole` is false and it says none. */
  display_name: string;
  display_name_fa: string;
  /** False when its persona cannot be read: it plans nothing until that is put right on the server. */
  whole: boolean;
  /** The language it writes in; null where its persona does not say. */
  language: 'en' | 'fa' | null;
  /** What it is there to try, a word of the code's list; empty where its persona does not say. */
  mission: string;
  acting: boolean;
  /** Visitors can see it; a new one is hidden. */
  shown: boolean;
  persona_version: number;
  today: ConsoleCrewDay;
  /** The next act of its plan (ISO 8601); null when none is planned. */
  next: { act: string; at: string } | null;
  /** ISO 8601; null before its first act. */
  last_act_at: string | null;
  /** When it was last switched, which a start names as `seen` (ISO 8601). */
  switched_at: string;
  last_change: ConsoleCrewMark | null;
}

/**
 * One thing that went wrong, however often: a refusal the act did not expect, a
 * fault, something written that a second look did not find, or a slow answer.
 */
export interface ConsoleCrewTrouble {
  kind: 'refused' | 'failed' | 'not_seen' | 'slow';
  act: string;
  /** The route's template, never an address; null when it was not reached. */
  route: string | null;
  http_status: number | null;
  /** The site's own word for the refusal, or ours for the fault; null when there is none. */
  why: string | null;
  times: number;
  /** How many of the crew met it. */
  members: number;
  /** The slowest answer among them. */
  took_ms: number | null;
  first_at: string;
  last_at: string;
}

/** What a removal takes away or changes, counted; a word of the code's list each. */
export type ConsoleCrewRemoved = Record<string, number>;

export interface ConsoleCrewRemoval {
  id: string;
  scope: ConsoleCrewRemovalScope;
  names: string[];
  /** Who asked for it, when and why; `by` is empty when that account is gone. */
  asked: ConsoleSiteMark;
  state: 'running' | 'done' | 'given_up';
  /** Why it waits; it goes on by itself. */
  held: string | null;
  /** The number that was typed back. */
  total: number;
  gone: ConsoleCrewRemoved;
  finished_at: string | null;
}

export interface ConsoleCrewResponse {
  generated_at: string;
  acting: ConsoleSiteActing;
  /** When the first of them was made (ISO 8601); null before that. */
  made_at: string | null;
  /** Empty until the command on the server has made them. */
  members: ConsoleCrewMember[];
  today: ConsoleCrewDay;
  /** The language model's day: what is used of what may be. */
  words: {
    written: number;
    calls: { used: number; of: number };
    tokens: { used: number; of: number };
    /** Why nothing more is written today; null while there is room. */
    stopped: 'no_calls_left' | 'no_tokens_left' | 'model_failing' | null;
  };
  /** The commonest first, of the last `CONSOLE_CREW_TROUBLE_DAYS` days; `CONSOLE_CREW_TROUBLES` at most. */
  troubles: ConsoleCrewTrouble[];
  /** Active members the crew may speak with, of all active members. */
  contacts: { listed: number; people: number };
  /** The one that runs, else the last; null when there was none. */
  removal: ConsoleCrewRemoval | null;
}

/** Who one of them is, as its persona says. */
export interface ConsoleCrewPersona {
  version: number;
  /** ISO 8601. */
  since: string;
  voice: string;
  lean: string;
  /** 1 to 5 each. */
  habits: Record<string, number>;
  teams: { id: string; name: string }[];
  competitions: { id: string; name: string }[];
}
export interface ConsoleCrewMemberResponse {
  generated_at: string;
  acting: ConsoleSiteActing;
  member: ConsoleCrewMember;
  /** Null when it cannot be read (`whole`). */
  persona: ConsoleCrewPersona | null;
}

/** One line of the journal. */
export interface ConsoleCrewAct {
  id: string;
  name: string;
  act: string;
  outcome: ConsoleCrewOutcome;
  planned_for: string;
  finished_at: string | null;
  /** Our word for why it was not done or broke, or the site's for its refusal. */
  why: string | null;
  /** The act knew it could be refused so; null when it was not refused. */
  expected: boolean | null;
  /** A second look found it; null when nothing was looked for. */
  seen: boolean | null;
  route: string | null;
  http_status: number | null;
  took_ms: number | null;
  /** What it was about, as far as it can still be named. */
  match: { id: string; home: string; away: string } | null;
  group: string | null;
  /** The team, competition or story it followed, read or kept, or the words it searched for. */
  about: string | null;
  /** The member it turned to, by username. */
  member: string | null;
  /** Its own words; null when it wrote none, when they are gone, and when withheld. */
  said: string | null;
  /**
   * A private message, or an act in a group that is not public, before a reader
   * with no administrator's account: whom, where and what are left out.
   */
  withheld: boolean;
  /** When what it said and was about went, some time after a removal. */
  said_gone_at: string | null;
}
export interface ConsoleCrewActsResponse {
  generated_at: string;
  /** The latest first. */
  acts: ConsoleCrewAct[];
  total: number;
  page: number;
}

/** A member the crew may speak with. */
export interface ConsoleCrewContact {
  username: string;
  display_name: string;
  /** Still an active member: nobody else is spoken with, listed or not. */
  active: boolean;
  added: ConsoleSiteMark;
}
/** An active member who is not on the list yet. */
export interface ConsoleCrewChoice {
  username: string;
  display_name: string;
}
export interface ConsoleCrewContactsResponse {
  generated_at: string;
  acting: ConsoleSiteActing;
  contacts: ConsoleCrewContact[];
  /** Whom one may choose from, for whoever may change the list; null for anybody else. */
  choices: {
    /** By username, the first of them where the site has more. */
    members: ConsoleCrewChoice[];
    total: number;
  } | null;
}

/** Stopping, a change of the list, and giving a removal up: why. */
export interface ConsoleCrewReasonRequest {
  reason: string;
}
/** Starting: why, and the last switch it was read after (the newest, for all of them). */
export interface ConsoleCrewStartRequest extends ConsoleCrewReasonRequest {
  seen: string;
}
export interface ConsoleCrewChangedResponse {
  /** The names of those the change touched. */
  changed: string[];
  /** Acts of theirs still under way after a stop, which end by themselves; null when that could not be read. */
  under_way: number | null;
}
export interface ConsoleCrewContactChangedResponse {
  username: string;
  listed: boolean;
}

export interface ConsoleCrewRemovalPreviewRequest {
  scope: ConsoleCrewRemovalScope;
  /** Whose, by name on the list; null for all of them. */
  names: string[] | null;
}
/** The preview's request again, with its number typed back. */
export interface ConsoleCrewRemovalStartRequest
  extends ConsoleCrewRemovalPreviewRequest, ConsoleCrewReasonRequest {
  total: number;
}
export interface ConsoleCrewRemovalPreview {
  scope: ConsoleCrewRemovalScope;
  names: string[];
  gone: ConsoleCrewRemoved;
  /** Every number of `gone` added up: what has to be typed back. */
  total: number;
  /** What members gave to the crew's things, which goes with them. */
  people: { reactions: number; votes: number; followers: number };
  /** The groups the crew owns, what becomes of each, and to whom one is handed, by username. */
  groups: {
    id: string;
    name: string;
    goes: 'person' | 'crew' | 'deleted' | 'closed';
    to: string | null;
  }[];
  /** Open reports that must be decided before the last of it can go. */
  waits: { groups: number; accounts: number };
}
export interface ConsoleCrewRemovalStartedResponse {
  id: string;
}
