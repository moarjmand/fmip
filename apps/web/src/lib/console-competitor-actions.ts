'use server';

import type {
  ApiError,
  CompetitorDevice,
  CompetitorMade,
  CompetitorNoteKind,
} from '@fmip/contracts';
import { revalidatePath } from 'next/cache';
import { DEVICE_WORDS, refusalWords } from '@/app/console/competitor-words';
import { apiErrorWords } from '@/app/console/words';
import type { ConsoleFormState } from './console-actions';
import { type ConsoleResult, consoleCall } from './console-api';
import type { ConsoleT } from './console-lang';
import { consoleT } from './console-t-server';

/**
 * What a person changes on the page of competitors (T-2376 to T-2378, D-620),
 * as server actions: each posts to the API with the console's cookie. A
 * picture itself goes by `app/console/competitor-pages/[id]/pictures`, since
 * an action's body is small and shows no progress.
 */

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};
const id = (value: string): string => encodeURIComponent(value);

/** The first field's refusal, else the message, in the reader's language. */
function refusal(error: ApiError | null, fallback: string, t: ConsoleT): string {
  const message = Object.values(error?.fields ?? {})[0] ?? error?.message;
  return refusalWords(message, apiErrorWords(message, fallback, t), t);
}

/**
 * What the person changed since the form was opened (`was`): another's later
 * change to a field they did not touch is not undone by an old open form.
 */
function changed(form: FormData, now: Record<string, unknown>): Record<string, unknown> {
  let was: Record<string, unknown> = {};
  try {
    was = JSON.parse(text(form, 'was')) as Record<string, unknown>;
  } catch {
    // A new one has nothing before it: all of it is sent.
  }
  return Object.fromEntries(Object.entries(now).filter(([name, value]) => was[name] !== value));
}

async function change(
  path: string,
  init: { method: 'POST' | 'PATCH' | 'DELETE'; body?: unknown },
  words: (t: ConsoleT) => { done: string; failed: string },
): Promise<ConsoleFormState> {
  const t = await consoleT();
  const result: ConsoleResult<CompetitorMade> = await consoleCall(path, init);
  const { done, failed } = words(t);
  if (!result.ok) return { error: refusal(result.error, failed, t), done: null };
  revalidatePath('/console', 'layout');
  return { error: null, done, id: result.data?.id };
}

export async function saveCompetitor(
  _: ConsoleFormState,
  form: FormData,
): Promise<ConsoleFormState> {
  const known = text(form, 'id');
  return change(
    known === '' ? 'competitors' : `competitors/${id(known)}`,
    {
      method: known === '' ? 'POST' : 'PATCH',
      body: changed(form, {
        name: text(form, 'name'),
        name_fa: text(form, 'name_fa'),
        field: text(form, 'field'),
        summary: text(form, 'summary'),
        main: form.get('main') === 'on',
      }),
    },
    (t) => ({
      done: t('ذخیره شد.', 'Saved.'),
      failed: t('رقیب ذخیره نشد.', 'The competitor was not saved.'),
    }),
  );
}

export async function archiveCompetitor(
  competitorId: string,
  archived: boolean,
): Promise<ConsoleFormState> {
  return change(
    `competitors/${id(competitorId)}`,
    { method: 'PATCH', body: { archived } },
    (t) => ({
      done: archived ? t('کنار گذاشته شد.', 'Put away.') : t('برگشت.', 'Back on the list.'),
      failed: t('تغییر ثبت نشد.', 'The change was not recorded.'),
    }),
  );
}

export async function addCompetitorPage(
  _: ConsoleFormState,
  form: FormData,
): Promise<ConsoleFormState> {
  return change(
    `competitors/${id(text(form, 'competitor_id'))}/pages`,
    {
      method: 'POST',
      body: { url: text(form, 'url'), topic: text(form, 'topic'), label: text(form, 'label') },
    },
    (t) => ({
      done: t('صفحه اضافه شد.', 'Page added.'),
      failed: t('صفحه اضافه نشد.', 'The page was not added.'),
    }),
  );
}

export async function editCompetitorPage(
  _: ConsoleFormState,
  form: FormData,
): Promise<ConsoleFormState> {
  return change(
    `competitor-pages/${id(text(form, 'id'))}`,
    {
      method: 'PATCH',
      body: {
        ...changed(form, {
          url: text(form, 'url'),
          topic: text(form, 'topic'),
          label: text(form, 'label'),
          mode: form.get('pictures') === 'on' ? 'by_hand' : 'link_only',
          terms_note: text(form, 'terms_note'),
        }),
        // Only a fresh reading is recorded: an old one is not renewed by saving the form.
        ...(form.get('terms_read') === 'on' ? { terms_read: true } : {}),
      },
    },
    (t) => ({
      done: t('ذخیره شد.', 'Saved.'),
      failed: t('صفحه ذخیره نشد.', 'The page was not saved.'),
    }),
  );
}

export async function archiveCompetitorPage(
  pageId: string,
  archived: boolean,
): Promise<ConsoleFormState> {
  return change(`competitor-pages/${id(pageId)}`, { method: 'PATCH', body: { archived } }, (t) => ({
    done: archived ? t('کنار گذاشته شد.', 'Put away.') : t('برگشت.', 'Back on the list.'),
    failed: t('تغییر ثبت نشد.', 'The change was not recorded.'),
  }));
}

export async function askForPicture(pageId: string, asked: boolean): Promise<ConsoleFormState> {
  return change(`competitor-pages/${id(pageId)}/ask`, { method: 'POST', body: { asked } }, (t) => ({
    done: asked
      ? t('در نوبت عکس قرار گرفت.', 'It is on the list of pictures due.')
      : t('از نوبت برداشته شد.', 'Taken off the list.'),
    failed: t('درخواست ثبت نشد.', 'The ask was not recorded.'),
  }));
}

export async function removeCompetitorPicture(
  _: ConsoleFormState,
  form: FormData,
): Promise<ConsoleFormState> {
  return change(
    `competitor-pictures/${id(text(form, 'id'))}/remove`,
    { method: 'POST', body: { reason: text(form, 'reason') } },
    (t) => {
      const device = DEVICE_WORDS[text(form, 'device') as CompetitorDevice];
      const which = `${t.when(text(form, 'seen_on'), false)}${t.comma}${t.or(device, '')}`;
      return {
        done: t(`عکس ${which} برداشته شد.`, `Taken away: ${which}.`),
        failed: t(`عکس ${which} برداشته نشد.`, `Not taken away: ${which}.`),
      };
    },
  );
}

export interface NoteDraft {
  kind: CompetitorNoteKind;
  body: string;
  area: { x: number; y: number; w: number; h: number } | null;
}

export async function addCompetitorNote(
  pictureId: string,
  draft: NoteDraft,
): Promise<ConsoleFormState> {
  return change(
    `competitor-pictures/${id(pictureId)}/notes`,
    { method: 'POST', body: draft },
    (t) => ({
      done: t('یادداشت ثبت شد.', 'Note recorded.'),
      failed: t('یادداشت ثبت نشد.', 'The note was not recorded.'),
    }),
  );
}

export async function removeCompetitorNote(noteId: string): Promise<ConsoleFormState> {
  return change(`competitor-notes/${id(noteId)}`, { method: 'DELETE' }, (t) => ({
    done: t('یادداشت پاک شد.', 'Note deleted.'),
    failed: t('یادداشت پاک نشد.', 'The note was not deleted.'),
  }));
}

/** An idea becomes a teammate request, once: the API writes both, or neither. */
export async function requestFromNote(noteId: string, seen: string): Promise<ConsoleFormState> {
  return change(
    `competitor-notes/${id(noteId)}/request`,
    { method: 'POST', body: { seen } },
    (t) => ({
      done: t('به درخواست‌ها رفت.', 'It is now a request.'),
      failed: t('درخواست ثبت نشد.', 'The request was not recorded.'),
    }),
  );
}

export async function saveComparison(
  _: ConsoleFormState,
  form: FormData,
): Promise<ConsoleFormState> {
  const known = text(form, 'id');
  const pictures = text(form, 'pictures').split(',');
  const words = { title: text(form, 'title'), conclusion: text(form, 'conclusion') };
  const saved = await change(
    known === '' ? 'competitor-comparisons' : `competitor-comparisons/${id(known)}`,
    {
      method: known === '' ? 'POST' : 'PATCH',
      body: known === '' ? { ...words, pictures } : words,
    },
    (t) => ({
      done: t('مقایسه ذخیره شد.', 'Comparison saved.'),
      failed: t('مقایسه ذخیره نشد.', 'The comparison was not saved.'),
    }),
  );
  return saved;
}

export async function removeComparison(comparisonId: string): Promise<ConsoleFormState> {
  return change(`competitor-comparisons/${id(comparisonId)}`, { method: 'DELETE' }, (t) => ({
    done: t('مقایسه پاک شد.', 'Comparison deleted.'),
    failed: t('مقایسه پاک نشد.', 'The comparison was not deleted.'),
  }));
}
