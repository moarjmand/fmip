import {
  MAX_REASON_TAGS,
  PREDICTION_REASON_TAGS,
  type PredictionReasonTag,
  type SubmitPredictionRequest,
} from '@fmip/contracts';

/**
 * Turns the prediction form's fields into the API request (T-050). Pure so
 * it is unit-tested; it does not validate beyond shaping — the API names
 * every invalid field and the form shows what it was told.
 */
export const REASON_TAG_LABEL: Record<PredictionReasonTag, string> = {
  form: 'Form',
  lineup: 'Line-up',
  home_advantage: 'Home advantage',
  injuries: 'Injuries',
  tactics: 'Tactics',
  fatigue: 'Fatigue',
  competition_importance: 'Competition importance',
  head_to_head: 'Head-to-head',
  motivation: 'Motivation',
};

export const OUTCOME_LABEL = { home: 'Home win', draw: 'Draw', away: 'Away win' } as const;

export function formToSubmission(form: FormData): SubmitPredictionRequest {
  const text = (name: string): string => {
    const value = form.get(name);
    return typeof value === 'string' ? value.trim() : '';
  };
  const outcome = text('outcome');
  const home = text('score_home');
  const away = text('score_away');
  // The pick control's one-tap form (T-1738) carries the stored score along
  // with the outcome it was given for (`score_for`): it stands while that
  // outcome does and is dropped when another is tapped, since a score must
  // agree with its outcome and the API would refuse the pair.
  const scoreFor = text('score_for');
  const kept = scoreFor === '' || scoreFor === outcome;
  const score =
    kept && home !== '' && away !== '' ? { home: Number(home), away: Number(away) } : null;
  const tags = form
    .getAll('reason_tags')
    .filter(
      (t): t is PredictionReasonTag =>
        typeof t === 'string' && (PREDICTION_REASON_TAGS as readonly string[]).includes(t),
    )
    .slice(0, MAX_REASON_TAGS + 1); // one over, so the API can say "at most 3"
  const explanation = text('explanation');
  return {
    // Cast: the API validates the outcome; the form only forwards it.
    outcome: outcome as SubmitPredictionRequest['outcome'],
    score,
    confidence: Number(text('confidence')),
    reason_tags: tags,
    explanation: explanation === '' ? null : explanation,
  };
}

/** Predictions lock at kick-off (blueprint 6.6); the API is the authority, this only shapes the page. */
export function isLocked(kickoffAt: string, now: number = Date.now()): boolean {
  return Date.parse(kickoffAt) <= now;
}

/**
 * Picks on a match are locked at kick-off and also whenever its status is
 * anything but scheduled or postponed (T-2026, D-493): a suspended match
 * whose kick-off the provider moved later is not open again. The API is the
 * authority (it also knows whether the match was ever in play); this only
 * shapes the page. A match without a status here is judged by kick-off.
 * T-2043 (sec-2026-12-06-01): a match the API says was ever in play
 * (`ever_in_play`) is locked too, as the database has it, so a guest is not
 * invited to a pick it will refuse.
 */
export function picksLocked(
  fixture: { kickoff_at: string; status?: string; ever_in_play?: boolean },
  now: number = Date.now(),
): boolean {
  return (
    isLocked(fixture.kickoff_at, now) ||
    fixture.ever_in_play === true ||
    (fixture.status !== undefined &&
      fixture.status !== 'scheduled' &&
      fixture.status !== 'postponed')
  );
}

/**
 * Whether the crowd's share of picks may be shown (T-2047, D-493): the
 * reader has picked, or picks on the match are locked by `picksLocked` --
 * so a match ever in play reveals it as kick-off does, though it is back on
 * the calendar.
 */
export function crowdRevealed(
  fixture: { kickoff_at: string; status?: string; ever_in_play?: boolean },
  picked: boolean,
  now: number = Date.now(),
): boolean {
  return picked || picksLocked(fixture, now);
}

/**
 * Whether a member's pending pick (T-1740, D-361) can stand to be read: the
 * member's email address is not confirmed yet, or picks on the match are
 * locked ("saved, not counted"), by the one rule of `picksLocked` (T-2047).
 */
export function pendingPickReadable(
  emailVerified: boolean,
  fixture: { kickoff_at: string; status?: string; ever_in_play?: boolean },
  now: number = Date.now(),
): boolean {
  return !emailVerified || picksLocked(fixture, now);
}
