/**
 * The agents console's page of the site's robots (T-2363, D-610, D-615): the
 * rule each follows, what it said and how that came out, and what the page
 * changes. A record here is a robot's own, counted from its stored picks and
 * their settlements when it is read; it is never a member's rating (rule 8)
 * and stands beside no forecast (rule 6).
 */
import type { ConsoleSiteActing, ConsoleSiteMark, ConsoleSiteNamed } from './console-site';

/** How many answers one page of a robot's list has. */
export const CONSOLE_ROBOT_CALLS_PAGE = 30;
/** The last page that may be asked for: a year of forty matches a day. */
export const CONSOLE_ROBOT_PAGES = 500;
/** How long a match may wait for the answer of a robot that is on, before the page says so. */
export const CONSOLE_ROBOT_OVERDUE_HOURS = 5;
/** What a robot did with a match: a pick, a pass with its reason, or nothing in time. */
export const CONSOLE_ROBOT_OUTCOMES = ['picked', 'passed', 'missed'] as const;
export type ConsoleRobotOutcome = (typeof CONSOLE_ROBOT_OUTCOMES)[number];
/** The word that stands for every robot in an address of a change. */
export const CONSOLE_ROBOTS_ALL = 'all';

export interface ConsoleRobotRule {
  version: number;
  en: string;
  fa: string;
  /** ISO 8601. */
  since: string;
}

/** Counted from stored rows. `picked` is `settled`, `void` and those still to be settled together. */
export interface ConsoleRobotRecord {
  picked: number;
  passed: number;
  missed: number;
  settled: number;
  /** Its match was called off, or decided at a desk. */
  void: number;
  /** Of `settled`: the winner or the draw it named. */
  outcome_right: number;
  /** Of `settled`: the exact score too. */
  score_right: number;
}

/** The last change made to a robot, from the console or by the command on the server. */
export interface ConsoleRobotMark extends ConsoleSiteMark {
  change: 'created' | 'started' | 'stopped' | 'hidden' | 'rule_changed';
}

export interface ConsoleRobot {
  /** The word of its username, `form` of `agent-form`: the key of its rule. */
  name: string;
  username: string;
  /** As its account has it, in English. */
  display_name: string;
  /** It answers on new matches. */
  acting: boolean;
  /** Visitors can see it; a new robot is hidden. */
  shown: boolean;
  /** The newest version. */
  rule: ConsoleRobotRule;
  record: ConsoleRobotRecord;
  /** ISO 8601; null before its first answer. A match it missed is no answer. */
  last_answer_at: string | null;
  /** When it was last started or stopped, which a start names as `seen` (ISO 8601). */
  switched_at: string;
  last_change: ConsoleRobotMark | null;
}

export interface ConsoleRobotsResponse {
  generated_at: string;
  acting: ConsoleSiteActing;
  /** Empty until the command on the server has made them. */
  robots: ConsoleRobot[];
  /** When the robots last gathered the facts of a match; null when they never did. */
  looked_at: string | null;
  /**
   * Matches that came up over `CONSOLE_ROBOT_OVERDUE_HOURS` ago and still wait
   * for the answer of a robot that is on, and the names of those robots. One
   * that has just moved into the day ahead may show until the next look.
   */
  overdue: { matches: number; robots: string[] };
}

/** One match and what the robot did with it. */
export interface ConsoleRobotCall {
  match: {
    id: string;
    kickoff_at: string;
    status: string;
    competition: ConsoleSiteNamed;
    home: ConsoleSiteNamed;
    away: ConsoleSiteNamed;
  };
  outcome: ConsoleRobotOutcome;
  /** Why it did not pick: a word of the rules' list; null for a pick. */
  reason: string | null;
  pick: { home: number; away: number; confidence: number } | null;
  /** What it said of the pick, as written then; null when it kept quiet. */
  said: { en: string; fa: string } | null;
  rule_version: number;
  answered_at: string;
  /** Null for no pick, and for one whose match is not settled yet. */
  result:
    | { kind: 'void' }
    | {
        kind: 'settled';
        /** After ninety minutes, which is what a pick is settled by. */
        home: number;
        away: number;
        outcome_right: boolean;
        score_right: boolean;
      }
    | null;
}

export interface ConsoleRobotResponse {
  generated_at: string;
  acting: ConsoleSiteActing;
  robot: ConsoleRobot;
  /** Every version of its rule, the newest first. */
  rules: ConsoleRobotRule[];
  /** Why it did not pick, the commonest first. */
  reasons: { outcome: 'passed' | 'missed'; reason: string; count: number }[];
  /** The latest match first. */
  calls: ConsoleRobotCall[];
  /** Of the answers asked for, all pages. */
  total: number;
  page: number;
}

/** Stopping and hiding: why. */
export interface ConsoleRobotStopRequest {
  reason: string;
}
/** Starting again: why, and the last switch it was read after (the newest, for all of them). */
export interface ConsoleRobotStartRequest {
  reason: string;
  seen: string;
}
export interface ConsoleRobotsChangedResponse {
  /** The names of those the change touched. */
  changed: string[];
}
