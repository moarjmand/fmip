/**
 * The robots that use the site as members do (D-658), as a visitor may know of
 * them (T-2469). Everything else of them is a member's: a profile, a follow, a
 * post, each under its own name and its label.
 */
export interface CrewFace {
  /** `agent-crew-rabona`: the page has its name in the reader's language. */
  username: string;
  /** What it is there to try, a word of the code's list; the page has the sentence. */
  mission: string;
  /** The language it writes in. */
  language: 'en' | 'fa';
  /** Whether it does anything now. */
  acting: boolean;
}

/** `GET /crew`. */
export interface CrewResponse {
  generated_at: string;
  /** By username, those that are shown alone. Empty while none is. */
  crew: CrewFace[];
}
