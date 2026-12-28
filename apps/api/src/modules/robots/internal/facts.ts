/**
 * What a robot may know of a match (T-2359, D-610 point 4): our own stored
 * results and tables, as they stood when it looked. Never the model's
 * forecast, the founder's analysis, the community's consensus or any odds.
 *
 * The shape's number goes with every stored row (`robot_facts.shape`). A fact
 * added, dropped or measured otherwise is a new number.
 */
export const FACTS_SHAPE = 1;

/** How many of a side's last matches are kept, newest first. */
export const RECENT_MATCHES = 10;

export interface PlayedMatch {
  scored: number;
  conceded: number;
}

export interface SideFacts {
  /** Its last finished matches before this one, newest first. */
  recent: PlayedMatch[];
  /** Its place in the league's own table; null where there is none, or it is not in it. */
  rank: number | null;
  /** Its strength, worked out by the robots from results alone (`strength.ts`). */
  strength: number;
  /** In how many matches that strength has been measured. */
  seen: number;
}

export interface MatchFacts {
  fixture_id: string;
  /**
   * Whether the side named first plays at its own ground: false on ground
   * marked neutral, null where our records cannot tell. The feed does not say
   * which ground is neutral, so a match is not taken for a home match unless
   * something says that it is one (rule 3).
   */
  at_home: boolean | null;
  home: SideFacts;
  away: SideFacts;
}
