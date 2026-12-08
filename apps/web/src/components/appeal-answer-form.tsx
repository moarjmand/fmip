'use client';

import { useActionState } from 'react';
import {
  APPEAL_ANSWER_OUTCOMES,
  MAX_APPEAL_ANSWER_REASON,
  type QueuedAppeal,
} from '@fmip/contracts';
import { Button, FormStatus, Radio, TextArea } from '@/components/ui';
import { answerAppealAction } from '@/lib/moderation-actions';

const ANSWER_LABELS: Record<(typeof APPEAL_ANSWER_OUTCOMES)[number], string> = {
  upheld: 'Upheld: the decision stands',
  overturned:
    'Overturned: a restriction in force is lifted now; a warning or removal is marked overturned',
};

/**
 * A moderator's one answer to a member's appeal (T-2060, D-499), under the
 * appeal in the queue and in the member's history. The outcome and the reason
 * reach the member; the moderator's name does not. Answered once: the API
 * refuses a second (409), and the page then shows the answer instead of this.
 * Removed content is not put back by an overturn: the decision names no item.
 */
export function AppealAnswerForm({ locale, appeal }: { locale: string; appeal: QueuedAppeal }) {
  const [state, formAction, pending] = useActionState(
    answerAppealAction.bind(null, locale, appeal.username, appeal.id),
    null,
  );
  return (
    <form
      action={formAction}
      className="flex flex-col gap-2 border-t border-default pt-2"
      data-testid="appeal-answer-form"
    >
      <fieldset className="flex flex-col gap-1 text-sm">
        <legend className="font-medium">Answer this appeal</legend>
        {APPEAL_ANSWER_OUTCOMES.map((value) => (
          <Radio
            key={value}
            label={ANSWER_LABELS[value]}
            name="outcome"
            value={value}
            // No default (review of T-2060): the moderator chooses, every time.
            required
          />
        ))}
      </fieldset>
      <TextArea
        label="Why (the member reads this)"
        name="reason"
        dir="auto"
        rows={3}
        maxLength={MAX_APPEAL_ANSWER_REASON}
        required
        hint="Shown to the member with the outcome; your name is not. Do not name or hint at who reported them. One answer per appeal: it cannot be changed."
      />
      <Button
        type="submit"
        pending={pending}
        pendingLabel="Recording…"
        className="self-start"
        data-testid="appeal-answer-submit"
      >
        Record the answer
      </Button>
      {state !== null && <FormStatus ok={state.ok}>{state.message}</FormStatus>}
    </form>
  );
}
