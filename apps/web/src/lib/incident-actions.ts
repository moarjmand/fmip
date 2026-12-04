'use server';

import { revalidatePath } from 'next/cache';
import { apiRequest } from '@/lib/api';
import type { ActionState } from '@/lib/auth-actions';
import { sessionCookieHeader } from '@/lib/session';

/**
 * Incident switches without a deploy (T-2016, D-486), over the audited API,
 * administrators only: pause or resume the chat or the match panels, hide a
 * news story or show it again. Every change takes a reason; the API decides,
 * refuses a change that changes nothing, and writes the audit row.
 */
export type IncidentVerb = 'pause' | 'resume' | 'hide' | 'show';

function pathOf(verb: IncidentVerb, target: string): string {
  const id = encodeURIComponent(target);
  return verb === 'hide' || verb === 'show'
    ? `/admin/incident/stories/${id}/${verb}`
    : `/admin/incident/${id}/${verb}`;
}

const DONE: Record<IncidentVerb, string> = {
  pause: 'Paused: posting there now answers "Posting is paused"; everything stays readable.',
  resume: 'Open again: members can post.',
  hide: 'Hidden: gone from every list, search and the sitemap; its page is a 404.',
  show: 'Shown again.',
};

export async function incidentAction(
  pageLocale: string,
  verb: IncidentVerb,
  fixedTarget: string | null,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const reason = String(formData.get('reason') ?? '').trim();
  const target = fixedTarget ?? String(formData.get('story_id') ?? '').trim();
  if (target === '') return { ok: false, message: 'Give the story id.' };
  if (reason === '') return { ok: false, message: 'Say why. This is recorded.' };
  const result = await apiRequest(pathOf(verb, target), {
    method: 'POST',
    cookie: await sessionCookieHeader(),
    body: { reason },
  });
  if (!result.ok) {
    return {
      ok: false,
      message:
        result.status === 0
          ? 'The service is unreachable right now. Please try again shortly.'
          : (result.error?.message ?? `The request failed (HTTP ${result.status}).`),
    };
  }
  revalidatePath(`/${pageLocale}/admin/moderation`);
  return { ok: true, message: DONE[verb] };
}
