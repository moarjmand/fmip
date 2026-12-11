'use server';

import { revalidatePath } from 'next/cache';
import type {
  AnswerAppealResponse,
  DecideRequest,
  RemovableItemKind,
  SuggestionOutcome,
} from '@fmip/contracts';
import { apiRequest } from '@/lib/api';
import type { ActionState } from '@/lib/auth-actions';
import { sessionCookieHeader } from '@/lib/session';
import { failureSentence } from '@/lib/action-failure';

/**
 * The moderator's writes from the web (T-610): a decision on a member, and a
 * request for the assistant's suggestion on one report.
 *
 * **Nothing here decides who may moderate or what a valid decision is.** The
 * role, the outcome list, the rule that a sanction goes with `sanctioned` and
 * only with it, and the audit row are the API's (T-212, rule 10). The form
 * sends what the moderator chose and shows the sentence that came back; a
 * check in this file would be a copy of a rule with a home, and the copy in the
 * browser is the one that goes stale.
 */

async function post<T>(
  locale: string,
  path: string,
  body: unknown,
): Promise<
  { ok: true; data: T } | { ok: false; message: string; fields?: Record<string, string> }
> {
  const result = await apiRequest<T>(path, {
    method: 'POST',
    cookie: await sessionCookieHeader(),
    body,
  });
  if (result.ok) return { ok: true, data: result.data };
  if (result.status === 0) {
    return {
      ok: false,
      message: await failureSentence(result, locale),
    };
  }
  const fields = (result.error as { fields?: Record<string, string> } | undefined)?.fields;
  return {
    ok: false,
    message: await failureSentence(result, locale),
    ...(fields === undefined ? {} : { fields }),
  };
}

/** The request as the moderator filled it in; the API judges whether it holds together. */
function decisionFrom(subject: string, formData: FormData): DecideRequest {
  const outcome = String(formData.get('outcome') ?? '') as DecideRequest['outcome'];
  const request: DecideRequest = {
    subject,
    report_ids: formData.getAll('report_id').map(String),
    outcome,
    reason: String(formData.get('reason') ?? '').trim(),
  };
  if (outcome === 'sanctioned') {
    const scope = String(formData.get('scope') ?? '') as NonNullable<
      DecideRequest['sanction']
    >['scope'];
    const permanent = formData.get('permanent') === 'on';
    const days = Number(String(formData.get('days') ?? '').trim());
    request.sanction = permanent
      ? { scope, permanent: true }
      : { scope, days: Number.isFinite(days) ? days : 0 };
  }
  return request;
}

export async function decideModerationAction(
  locale: string,
  subject: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const request = decisionFrom(subject, formData);
  if (request.reason === '') {
    // Said here as well as by the API: the one field most likely skipped, and
    // a round trip to be told so is a round trip wasted.
    return { ok: false, message: 'Say why. A decision with no reason cannot be reviewed.' };
  }
  const outcome = await post<{ decision_id: string; answered: number }>(
    locale,
    '/admin/moderation/decisions',
    request,
  );
  if (!outcome.ok) return outcome;
  revalidatePath(`/${locale}/admin/moderation`);
  const answered = outcome.data.answered;
  return {
    ok: true,
    message: `Decision recorded; ${answered} report${answered === 1 ? '' : 's'} answered.`,
  };
}

export async function suggestModerationAction(
  locale: string,
  reportId: string,
  _previous: ActionState,
): Promise<ActionState> {
  const outcome = await post<SuggestionOutcome>(
    locale,
    `/admin/moderation/reports/${encodeURIComponent(reportId)}/suggest`,
    {},
  );
  if (!outcome.ok) return outcome;
  revalidatePath(`/${locale}/admin/moderation`);
  // Each outcome in its own words: "none is configured" and "it failed" are
  // different facts, and neither is a suggestion.
  switch (outcome.data.outcome) {
    case 'published':
      return { ok: true, message: 'A suggestion was written; it is shown beside the report.' };
    case 'rejected':
      return {
        ok: false,
        message: `The suggestion was refused by the checks: ${outcome.data.rejection ?? 'no reason given'}.`,
      };
    case 'absent':
      return { ok: false, message: 'No language model is configured on this deployment.' };
    case 'failed':
      return { ok: false, message: 'The language model did not answer. Decide without it.' };
  }
}

export async function liftSanctionAction(
  locale: string,
  username: string,
  sanctionId: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const reason = String(formData.get('reason') ?? '').trim();
  if (reason === '') {
    return { ok: false, message: 'Say why it is being lifted. This is recorded.' };
  }
  const outcome = await post<unknown>(
    locale,
    `/admin/moderation/sanctions/${encodeURIComponent(sanctionId)}/lift`,
    { reason },
  );
  if (!outcome.ok) return outcome;
  revalidatePath(`/${locale}/admin/moderation/${encodeURIComponent(username)}`);
  revalidatePath(`/${locale}/admin/moderation`);
  return { ok: true, message: 'Lifted; the member can use it again now.' };
}

/** The first id in what the moderator pasted: the id itself, or a link or line holding it. */
const ITEM_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * A moderator takes one item down (T-2078): a `content_removed` decision about
 * its author naming the item. The kind and id come from the listed item's
 * hidden fields, or from the form for an item a report cited (an id, or a
 * text holding one), which also names that report so the decision answers it
 * and, for a direct message, so the API sees its recipient's report (D-512).
 * The moderator ticks a confirmation first. Whether it is the member's, still
 * shown, and the tombstone and audit rows are the API's (409 when already
 * removed, 403 for a direct message without its recipient's report).
 */
export async function removeItemAction(
  locale: string,
  username: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const reason = String(formData.get('reason') ?? '').trim();
  if (reason === '') {
    return { ok: false, message: 'Say why it is being taken down. The member reads this.' };
  }
  if (formData.get('confirm') !== 'yes') {
    return { ok: false, message: 'Tick that you have read it and it should come down.' };
  }
  const kind = String(formData.get('item_kind') ?? '') as RemovableItemKind;
  const reportId = ITEM_ID.exec(String(formData.get('report_id') ?? ''))?.[0];
  const id = ITEM_ID.exec(String(formData.get('item_id') ?? ''))?.[0];
  if (id === undefined) {
    return { ok: false, message: 'Give the message’s or post’s id, or a text that holds it.' };
  }
  const request: DecideRequest = {
    subject: username,
    outcome: 'content_removed',
    reason,
    item: { kind, id: id.toLowerCase() },
    ...(reportId === undefined ? {} : { report_ids: [reportId.toLowerCase()] }),
  };
  const outcome = await post<{ decision_id: string; answered: number }>(
    locale,
    '/admin/moderation/decisions',
    request,
  );
  if (!outcome.ok) return outcome;
  revalidatePath(`/${locale}/admin/moderation/${encodeURIComponent(username)}`);
  revalidatePath(`/${locale}/admin/moderation`);
  return {
    ok: true,
    message:
      kind === 'panel_post'
        ? 'Taken down: its readers now see that a moderator removed this post.'
        : 'Taken down: its readers now see that a moderator removed this message.',
  };
}

/**
 * A moderator's one answer to a member's appeal (T-2060, D-499): upheld or
 * overturned, with a reason the member reads. The API holds "once" (409),
 * lifts a sanction an overturn undoes, and writes the audit row.
 */
export async function answerAppealAction(
  locale: string,
  username: string,
  appealId: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const reason = String(formData.get('reason') ?? '').trim();
  if (reason === '') {
    return { ok: false, message: 'Say why. The member reads it.' };
  }
  const outcome = await post<AnswerAppealResponse>(
    locale,
    `/admin/moderation/appeals/${encodeURIComponent(appealId)}/answer`,
    { outcome: String(formData.get('outcome') ?? ''), reason },
  );
  if (!outcome.ok) return outcome;
  revalidatePath(`/${locale}/admin/moderation`);
  revalidatePath(`/${locale}/admin/moderation/${encodeURIComponent(username)}`);
  return {
    ok: true,
    message: outcome.data.lifted
      ? 'Answered: overturned, and the restriction is lifted now.'
      : outcome.data.restored
        ? 'Answered: overturned, and the removed item is shown again as it was written.'
        : 'Answered. The member is told the outcome and your reason, not your name.',
  };
}

/** The four decisions an administrator makes about a group (T-1025, D-135). */
export type GroupDecisionKind = 'close' | 'reopen' | 'removal' | 'dismissal';

/**
 * A decision about a group, with its reason and the reports it answers. The
 * removal from the web is the group's description; removing messages by id
 * is the API's (`message_ids`).
 */
export async function groupDecisionAction(
  locale: string,
  slug: string,
  kind: GroupDecisionKind,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const body = {
    reason: String(formData.get('reason') ?? '').trim(),
    report_ids: formData.getAll('report_id').map(String),
    ...(kind === 'removal' ? { description: true } : {}),
  };
  const result = await post<{ decision_id: string; answered: number }>(
    locale,
    `/admin/moderation/groups/${encodeURIComponent(slug)}/${kind}`,
    body,
  );
  if (!result.ok) return { ok: false, message: result.message };
  revalidatePath(`/${locale}/admin/moderation`);
  revalidatePath(`/${locale}/admin/moderation/groups/${encodeURIComponent(slug)}`);
  revalidatePath(`/${locale}/groups/${encodeURIComponent(slug)}`);
  return {
    ok: true,
    message: `Recorded. ${result.data.answered} report${result.data.answered === 1 ? '' : 's'} answered.`,
  };
}
