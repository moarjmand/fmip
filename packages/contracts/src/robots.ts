/**
 * The site's robots as a visitor sees them (T-2366, D-610): what each one's
 * rule is and how it did. Only robots that are shown; none is, before T-2391.
 * A record is counted from the robot's own stored picks and their settlements
 * when it is read. It is no Performance Rating, it earns no points (rule 8),
 * and it stands beside no forecast, analysis or members' picks (rule 6).
 */
export interface RobotRule {
  /** 1 for the first; one higher for each change of it. */
  version: number;
  en: string;
  fa: string;
  /** Since when it follows this version of its rule (ISO 8601). */
  since: string;
}

export interface RobotRecord {
  /**
   * Picks set against a score after ninety minutes, whichever version of the
   * rule made them. A match called off, or awarded, gives none.
   */
  settled: number;
  /** Of `settled`: the winner or the draw it named. */
  outcome_right: number;
  /** Of `settled`: the exact score too. */
  score_right: number;
  /** Matches it looked at and left out, by its own rule. */
  passed: number;
}

export interface RobotView {
  /** `agent-form`: the page has its name in the reader's language. */
  username: string;
  /** Whether it answers on new matches now. */
  acting: boolean;
  /** The newest version. */
  rule: RobotRule;
  record: RobotRecord;
}

/** `GET /robots`. */
export interface RobotsResponse {
  generated_at: string;
  /** By username. Empty while no robot is shown. */
  robots: RobotView[];
}

/** How many picks one page of a robot's list has. */
export const ROBOT_PICKS_PAGE = 20;
/** The last page it may be asked for: a year of forty matches a day. */
export const ROBOT_PICKS_LAST_PAGE = 800;

/** What a robot said of a match, and how that came out. */
export interface RobotCall {
  pick: { home: number; away: number; confidence: number };
  /** Its reason, as written then in both languages; null when it kept quiet. */
  said: { en: string; fa: string } | null;
  picked_at: string;
  /** Null until the match is settled. */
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

/** One of a robot's picks, on its own page. */
export interface RobotPick extends RobotCall {
  match: {
    id: string;
    kickoff_at: string;
    status: string;
    competition: { id: string; name: string };
    home: { id: string; name: string };
    away: { id: string; name: string };
  };
}

/** `GET /robots/:name?page=`; a robot that is not shown is not found. */
export interface RobotResponse {
  generated_at: string;
  robot: RobotView;
  /** Every version of its rule, the newest first. */
  rules: RobotRule[];
  /** The latest match first; only those this reader may see. */
  picks: RobotPick[];
  /** Of those the reader may see, all pages. */
  total: number;
  /**
   * Its picks on matches still open that this reader has not picked themself:
   * a robot's pick is shown to a member after their own, and to everyone at
   * the lock (D-610 point 9), so that it leads nobody's first pick.
   */
  withheld: number;
  page: number;
}

/**
 * `GET /fixtures/:id/robots` (T-2368): the robots' picks on one match. A thing
 * of its own, in no other answer: never the model's, the founder's or the
 * members' (rule 6), and never summed into one.
 */
export interface MatchRobotsResponse {
  generated_at: string;
  /**
   * `none`: no robot that is shown has picked it, or no robot is shown at all;
   * then nobody looks whether there is such a match. `held`: some have, and this
   * reader sees them after their own pick, or at the lock (D-610 point 9).
   */
  state: 'none' | 'held' | 'shown';
  /** How many robots have picked it, held back or not. */
  count: number;
  /** Those the reader follows first, then by username; empty unless `shown`. */
  robots: (RobotCall & { username: string; followed: boolean })[];
}

/** How many of the same matches one side was right about. */
export interface RightPicks {
  outcome_right: number;
  score_right: number;
}

/**
 * `GET /me/robots` (T-2369): the reader and each robot on the matches both
 * picked, once those are settled; a void one is no match of theirs. For the
 * reader alone. Counts and nothing more: no points, no rating, no prize.
 */
export interface AgainstRobotsResponse {
  generated_at: string;
  /** By username; only the robots with at least one such match. */
  robots: { username: string; matches: number; you: RightPicks; robot: RightPicks }[];
}
