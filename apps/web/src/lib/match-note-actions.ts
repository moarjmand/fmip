'use server';

import { revalidatePath } from 'next/cache';
import { apiRequest } from '@/lib/api';
import type { ActionState } from '@/lib/auth-actions';
import { sessionCookieHeader } from '@/lib/session';

/**
 * An editor's sourced notes on a match from the console (T-1987, D-473),
 * over the audited API. The closed lists, the source, the minute and the
 * duration, who may write, and whether the match and the note exist are the
 * API's to say; this only carries the form across.
 */

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

async function send(
  method: 'POST' | 'PUT',
  path: string,
  body: Record<string, unknown>,
): Promise<ActionState> {
  const result = await apiRequest(path, {
    method,
    cookie: await sessionCookieHeader(),
    body,
  });
  if (result.ok) return { ok: true };
  if (result.status === 0) {
    return {
      ok: false,
      message: 'The service is unreachable right now. Please try again shortly.',
    };
  }
  return {
    ok: false,
    message: result.error?.message ?? `The request failed (HTTP ${result.status}).`,
  };
}

/**
 * A number from the form, or null when the field is empty. Anything else goes
 * to the API as typed, which refuses it, rather than as `NaN`, which JSON
 * would turn into "no minute".
 */
function count(formData: FormData, name: string): number | string | null {
  const text = String(formData.get(name) ?? '').trim();
  if (text === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : text;
}

/** The note's fields as the form gives them: the API checks each one. */
function noteBody(formData: FormData): Record<string, unknown> {
  const kind = String(formData.get('kind') ?? '');
  const stop = kind === 'play_stopped';
  return {
    kind,
    cause: String(formData.get('cause') ?? ''),
    // Only a stop has a minute or a duration; the form's fields are ignored otherwise.
    minute: stop ? count(formData, 'minute') : null,
    duration_minutes: stop ? count(formData, 'duration') : null,
    source_name: String(formData.get('source_name') ?? '').trim(),
    source_url: String(formData.get('source_url') ?? '').trim(),
    reason: String(formData.get('reason') ?? '').trim(),
  };
}

function refresh(locale: string, fixtureId: string): void {
  revalidatePath(`/${locale}/admin/match-notes`);
  revalidatePath(`/${locale}/match/${fixtureId}`);
}

export async function writeMatchNoteAction(
  locale: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  // A match's id or its page's address: the editor copies whichever is to hand.
  const fixtureId = UUID.exec(String(formData.get('match') ?? ''))?.[0]?.toLowerCase();
  if (fixtureId === undefined) {
    return { ok: false, message: "Paste the match page's address or the match id." };
  }
  const outcome = await send('POST', `/admin/fixtures/${fixtureId}/notes`, noteBody(formData));
  if (!outcome?.ok) return outcome;
  refresh(locale, fixtureId);
  return { ok: true, message: 'Noted; the match page shows it under the score.' };
}

export async function editMatchNoteAction(
  locale: string,
  fixtureId: string,
  noteId: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const outcome = await send(
    'PUT',
    `/admin/fixtures/${encodeURIComponent(fixtureId)}/notes/${encodeURIComponent(noteId)}`,
    noteBody(formData),
  );
  if (!outcome?.ok) return outcome;
  refresh(locale, fixtureId);
  return { ok: true, message: 'Edited; the note before is kept in the audit log.' };
}

export async function withdrawMatchNoteAction(
  locale: string,
  fixtureId: string,
  noteId: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const reason = String(formData.get('reason') ?? '').trim();
  if (reason === '') return { ok: false, message: 'Say why it is withdrawn. This is recorded.' };
  const outcome = await send(
    'POST',
    `/admin/fixtures/${encodeURIComponent(fixtureId)}/notes/${encodeURIComponent(noteId)}/withdraw`,
    { reason },
  );
  if (!outcome?.ok) return outcome;
  refresh(locale, fixtureId);
  return { ok: true, message: 'Withdrawn; the match page no longer shows it.' };
}
