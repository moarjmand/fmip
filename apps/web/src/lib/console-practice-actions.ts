'use server';

import type { PracticeFreezeRequest, PracticeRun, PracticeRunRequest } from '@fmip/contracts';
import { revalidatePath } from 'next/cache';
import { type PracticeAsked, askedOf } from '@/app/console/practice-ask';
import { refusalOf } from '@/app/console/practice-words';
import { apiErrorWords } from '@/app/console/words';
import type { ConsoleFormState } from './console-actions';
import { type ConsoleResult, consoleCall } from './console-api';
import type { Words } from './console-lang';
import { consoleT } from './console-t-server';

/** One press of «اجرا» (T-2504): the run, or why there is none. */
export async function runPractice(request: PracticeRunRequest): Promise<PracticeAsked> {
  const t = await consoleT();
  const result = await consoleCall<PracticeRun>('practice/runs', { method: 'POST', body: request });
  // Only then: drawing the console again while its API is down goes to the sign-in page.
  if (result.ok) revalidatePath('/console', 'layout');
  return askedOf(result, t);
}

const field = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};

/** What became of a setting, in words; when no answer came, nobody knows yet. */
async function told(result: ConsoleResult<unknown>, done: Words): Promise<ConsoleFormState> {
  const t = await consoleT();
  if (result.ok) {
    revalidatePath('/console', 'layout');
    return { error: null, done: t(done) };
  }
  if (result.status === 0 || result.status >= 500)
    return {
      error: t(
        'جوابی نرسید و معلوم نیست انجام شده باشد. صفحه را دوباره باز کنید و ببینید.',
        'No answer came, so it may have been done. Open the page again and see.',
      ),
      done: null,
    };
  const message = result.error?.message;
  const fallback = t(
    'انجام نشد؛ کمی بعد دوباره امتحان کنید.',
    'It was not done; try again shortly.',
  );
  return { error: refusalOf(message, t) ?? apiErrorWords(message, fallback, t), done: null };
}

/** A run is kept for matches to come to judge (T-2509). */
export async function freezePractice(
  _: ConsoleFormState,
  form: FormData,
): Promise<ConsoleFormState> {
  const body: PracticeFreezeRequest = {
    run_id: field(form, 'run'),
    name: field(form, 'name'),
    reason: field(form, 'reason'),
  };
  return told(await consoleCall('practice/settings', { method: 'POST', body }), {
    fa: 'قفل شد.',
    en: 'Frozen.',
  });
}

/** A frozen setting ends before its verdict, for a reason (T-2509). */
export async function stopPractice(_: ConsoleFormState, form: FormData): Promise<ConsoleFormState> {
  const id = encodeURIComponent(field(form, 'setting'));
  const body = { reason: field(form, 'reason') };
  return told(await consoleCall(`practice/settings/${id}/stop`, { method: 'POST', body }), {
    fa: 'متوقف شد.',
    en: 'Stopped.',
  });
}
