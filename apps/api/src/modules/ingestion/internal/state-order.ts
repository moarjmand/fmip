/**
 * Which writer owns a match's in-play state (T-2018, D-486). Pure; the store
 * reads the stored row inside its transaction and asks.
 *
 * Since the live tick got a worker of its own, the fixtures job (and the
 * post-match run) can run beside it. Each fetches an answer, then writes it:
 * if the live tick wrote a newer state in between -- a goal, the kick-off,
 * the full-time -- the older answer would put it back (review rev-2026-12-04-02:
 * a finished match shown live with a frozen minute for up to five minutes, a
 * goal reverted). Inside the live job's window the live tick is the one
 * writer of the status, the minute, the half-time interval and the scores;
 * the other jobs still write everything else (kick-off time, round, stage,
 * venue, referee, the sides), and may only move a match forward to an end.
 */

/**
 * How long after its kick-off the live job still asks about a match: its
 * `LIVE_WINDOW_AFTER_MINUTES`, repeated here because the store cannot import
 * the jobs service (a spec holds the two equal).
 */
export const IN_PLAY_WINDOW_MINUTES = 210;

/** A match under way: only the live job moves it, while in its window. */
const IN_PLAY = new Set(['live', 'suspended']);
/** An end a match does not leave on a list's word while in the live window. */
const ENDED = new Set(['finished', 'awarded']);

/**
 * True when a write by `job` must leave the stored status, minute, half-time
 * interval and scores as they are: the job is not the live job, the match
 * kicked off within the live job's window (`inLiveWindow`), and the answer
 * would move it backwards -- from in play to scheduled or to an older in-play
 * state, or from an end back to in play or scheduled. Moving it on to an end
 * (finished, postponed, abandoned...) or correcting a finished score is kept.
 * Outside the window nothing else writes the match, so the answer stands.
 */
export function holdsInPlayState(
  job: string,
  stored: string,
  incoming: string,
  inLiveWindow: boolean,
): boolean {
  if (job === 'live' || !inLiveWindow) return false;
  const incomingBack = incoming === 'scheduled' || IN_PLAY.has(incoming);
  return (IN_PLAY.has(stored) || ENDED.has(stored)) && incomingBack;
}
