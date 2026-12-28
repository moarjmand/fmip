'use server';

import { revalidatePath } from 'next/cache';
import type { SocialReadingsDeleted } from '@fmip/contracts';
import { FORM_WORDS, fieldWords, refusalWords } from '@/app/console/social-insights-forms-words';
import { plural, type ConsoleT, type Words } from '@/lib/console-lang';
import { consoleT } from '@/lib/console-t-server';
import type { ConsoleFormState } from './console-actions';
import { consoleCall } from './console-api';

/**
 * What a person writes down about the social posts (T-2335, D-602), as server
 * actions beside `console-actions.ts` and under its rules: each posts to the
 * API with the console's cookie, and the page says what happened. None of them
 * changes what is posted.
 */

const field = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};

/** Digits as a person types them on either keyboard, with or without separators; null when it is no number. */
function wholeNumber(typed: string): number | null {
  const plain = typed
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .trim();
  // A separator stands between threes only: "12,5" is no 125.
  return /^(\d{1,10}|\d{1,3}([\s,\u066c\u060c]\d{3}){1,3})$/.test(plain)
    ? Number(plain.replace(/\D/g, ''))
    : null;
}

async function send<T = unknown>(
  path: string,
  method: 'POST' | 'PUT' | 'DELETE',
  body: unknown,
  not: Words,
  done: (t: ConsoleT, data: T) => string,
): Promise<ConsoleFormState> {
  const t = await consoleT();
  const result = await consoleCall<T>(`social/insights/${path}`, { method, body });
  if (!result.ok) {
    const { error } = result;
    // The field that is wrong, before the general refusal; then a refusal the page knows.
    const why =
      result.status === 401
        ? FORM_WORDS.signedOut
        : result.status === 429
          ? FORM_WORDS.tooMany
          : result.status === 0 || result.status >= 500
            ? FORM_WORDS.noAnswer
            : not;
    return {
      error:
        fieldWords(Object.keys(error?.fields ?? {})[0], t) ??
        refusalWords(error?.message, t) ??
        t(why),
      done: null,
    };
  }
  revalidatePath('/console', 'layout');
  return { error: null, done: done(t, result.data) };
}

const NOT_SAVED: Words = {
  fa: 'ذخیره نشد؛ دوباره امتحان کنید.',
  en: 'It was not saved; try again.',
};

export async function markSocialPost(
  _: ConsoleFormState,
  form: FormData,
): Promise<ConsoleFormState> {
  return send(
    `posts/${encodeURIComponent(field(form, 'post'))}/mark`,
    'PUT',
    {
      verdict: field(form, 'verdict'),
      about: field(form, 'about'),
      note: field(form, 'note').trim(),
    },
    NOT_SAVED,
    (t) => t('نظر شما ثبت شد.', 'Your mark is saved.'),
  );
}

export async function unmarkSocialPost(
  _: ConsoleFormState,
  form: FormData,
): Promise<ConsoleFormState> {
  return send(
    `posts/${encodeURIComponent(field(form, 'post'))}/mark`,
    'DELETE',
    undefined,
    { fa: 'نظر شما برداشته نشد.', en: 'Your mark was not taken back.' },
    (t) => t('نظر شما برداشته شد.', 'Your mark is taken back.'),
  );
}

export async function startSocialExperiment(
  _: ConsoleFormState,
  form: FormData,
): Promise<ConsoleFormState> {
  return send(
    'experiments',
    'POST',
    {
      network: field(form, 'network'),
      title: field(form, 'title'),
      change: field(form, 'change'),
      expected: field(form, 'expected'),
      from: field(form, 'from'),
      until: field(form, 'until'),
    },
    NOT_SAVED,
    (t) => t('آزمایش نوشته شد.', 'The experiment is written down.'),
  );
}

export async function endSocialExperiment(
  _: ConsoleFormState,
  form: FormData,
): Promise<ConsoleFormState> {
  return send(
    `experiments/${encodeURIComponent(field(form, 'experiment'))}/end`,
    'POST',
    { conclusion: field(form, 'conclusion') },
    { fa: 'آزمایش پایان نیافت.', en: 'The experiment was not ended.' },
    (t) => t('آزمایش پایان یافت.', 'The experiment is ended.'),
  );
}

export async function countSocialFollowers(
  _: ConsoleFormState,
  form: FormData,
): Promise<ConsoleFormState> {
  const followers = wholeNumber(field(form, 'followers'));
  if (followers === null) {
    const t = await consoleT();
    return { error: fieldWords('followers', t), done: null };
  }
  return send(
    'followers',
    'PUT',
    { network: field(form, 'network'), day: field(form, 'day'), followers },
    NOT_SAVED,
    (t) => t('تعداد دنبال‌کننده‌ها ثبت شد.', 'The number of followers is saved.'),
  );
}

export async function setSocialReading(
  _: ConsoleFormState,
  form: FormData,
): Promise<ConsoleFormState> {
  const on = field(form, 'on') === 'true';
  return send(
    'reading',
    'POST',
    { on, reason: field(form, 'reason') },
    { fa: 'تغییری نکرد؛ دوباره امتحان کنید.', en: 'Nothing changed; try again.' },
    (t) =>
      on
        ? t(
            'خواندن روشن شد؛ آمار در خواندن بعدی می‌رسد، معمولاً تا نیم روز دیگر.',
            'Reading is on; the counts come with the next reading, normally within half a day.',
          )
        : t('خواندن خاموش شد.', 'Reading is off.'),
  );
}

export async function deleteSocialReadings(
  _: ConsoleFormState,
  form: FormData,
): Promise<ConsoleFormState> {
  if (field(form, 'sure') !== 'yes') {
    const t = await consoleT();
    return {
      error: t('برای پاک کردن، اول مربع تأیید را بزنید.', 'Tick the box first to delete them.'),
      done: null,
    };
  }
  return send<SocialReadingsDeleted>(
    'delete',
    'POST',
    { reason: field(form, 'reason') },
    { fa: 'چیزی پاک نشد؛ دوباره امتحان کنید.', en: 'Nothing was deleted; try again.' },
    (t, { readings }) =>
      t(
        `${t.n(readings)} خوانده پاک شد و خواندن خاموش شد.`,
        `${plural(readings, 'reading')} deleted, and reading is off.`,
      ),
  );
}
