import type { PredictionVersion } from '@fmip/contracts';
import type { PredictionInput } from './validation';

/**
 * Whether a submission says exactly what the member's newest version already
 * says (T-2037, sec-2026-12-06-02): the same outcome, score, confidence,
 * reason tags in the same order, and explanation -- every field a member
 * supplies to a version. Such a submission appends nothing: a version is a
 * change of mind, and saying the same thing again is not one.
 *
 * Exact, field by field, on the validated input (the explanation is already
 * trimmed, an empty one already null). A reordering of the same tags is a
 * different version, because the version shows them in that order.
 */
export function isSameSubmission(latest: PredictionVersion, input: PredictionInput): boolean {
  const sameScore =
    latest.score === null || input.score === null
      ? latest.score === input.score
      : latest.score.home === input.score.home && latest.score.away === input.score.away;
  return (
    latest.outcome === input.outcome &&
    sameScore &&
    latest.confidence === input.confidence &&
    latest.reason_tags.length === input.reasonTags.length &&
    latest.reason_tags.every((tag, i) => tag === input.reasonTags[i]) &&
    latest.explanation === input.explanation
  );
}
