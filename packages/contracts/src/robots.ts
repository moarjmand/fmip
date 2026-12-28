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
