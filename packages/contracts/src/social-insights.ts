/**
 * How the social posts were received (T-2330, D-600): the agents console's
 * reading of the counts the publishing service keeps for the posts we sent
 * through it. Aggregate counts only, never who. Runtime values are on
 * `@fmip/contracts/console`; the types are in the barrel.
 */

/**
 * The counts kept of a post, in our words. Which of them a network supplies,
 * and for which kind of post, is the network's to say: one it does not offer
 * is absent, never zero. A 0 is the service's, and it writes 0 both for
 * nothing and for a count the network left out of its report: on its own it is
 * "none, or not reported" (D-601 says when it may be read as none).
 */
export const SOCIAL_FIGURES = [
  /** People who saw it, each once. */
  'reach',
  /** Times it was shown, the same person again included. */
  'impressions',
  'views',
  'likes',
  'comments',
  /** Sent on to someone. */
  'shares',
  /** Posted again by others. */
  'reposts',
  'saves',
  'clicks',
  /** New followers the network credits to the post. */
  'follows',
  'watch_avg_ms',
  'watch_total_ms',
] as const;
export type SocialFigure = (typeof SOCIAL_FIGURES)[number];

/** Why the counts could not be read. */
export const SOCIAL_READ_REFUSALS = [
  /** No key is entered, or the stored one does not open. */
  'not_set',
  'unreadable',
  /** The service does not know the key. */
  'rejected',
  /** The key is known, and may not read the posts' counts. */
  'no_permission',
  /** The service asked for a pause. */
  'paused',
  /** No answer came. */
  'unreachable',
  /** It answered with a refusal of its own. */
  'refused',
  /** It answered, and the answer is not one we can read. */
  'unexpected',
] as const;
export type SocialReadRefusal = (typeof SOCIAL_READ_REFUSALS)[number];
