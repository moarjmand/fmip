'use server';

import type { ApiError, CompetitorMade, CompetitorNoteKind } from '@fmip/contracts';
import { revalidatePath } from 'next/cache';
import { refusalWords } from '@/app/console/competitor-words';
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
      body: {
        name: text(form, 'name'),
        name_fa: text(form, 'name_fa'),
        field: text(form, 'field'),
        summary: text(form, 'summary'),
        main: form.get('main') === 'on',
      },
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
        url: text(form, 'url'),
        topic: text(form, 'topic'),
        label: text(form, 'label'),
        mode: form.get('pictures') === 'on' ? 'by_hand' : 'link_only',
        terms_note: text(form, 'terms_note'),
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
    (t) => ({
      done: t('عکس برداشته شد.', 'The picture was taken away.'),
      failed: t('عکس برداشته نشد.', 'The picture was not taken away.'),
    }),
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

/**
 * An idea becomes a teammate request in one step: the request is written
 * first, with where the idea was seen, and the note then names it. A note
 * left without its request says so, and nothing is written twice.
 */
export async function requestFromNote(
  noteId: string,
  title: string,
  body: string,
): Promise<ConsoleFormState> {
  const t = await consoleT();
  const made = await consoleCall<{ id: string }>('requests', {
    method: 'POST',
    body: { title: [...title].slice(0, 200).join(''), body, priority: 'normal' },
  });
  if (!made.ok)
    return {
      error: refusal(made.error, t('درخواست ثبت نشد.', 'The request was not recorded.'), t),
      done: null,
    };
  return change(
    `competitor-notes/${id(noteId)}`,
    { method: 'PATCH', body: { request_id: made.data.id } },
    () => ({
      done: t('به درخواست‌ها رفت.', 'It is now a request.'),
      failed: t(
        'درخواست ثبت شد، ولی به این یادداشت وصل نشد.',
        'The request was recorded, but this note does not name it.',
      ),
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
