'use server';

import type { PracticeRun, PracticeRunRequest } from '@fmip/contracts';
import { revalidatePath } from 'next/cache';
import { refusalOf } from '@/app/console/practice-words';
import { apiErrorWords } from '@/app/console/words';
import { consoleCall } from './console-api';
import { consoleT } from './console-t-server';

export interface PracticeAsked {
  run: PracticeRun | null;
  /** The same question had been asked: nothing was counted. */
  known: boolean;
  error: string | null;
}

/** One press of «اجرا» (T-2504): the run, or why there is none. */
export async function runPractice(request: PracticeRunRequest): Promise<PracticeAsked> {
  const t = await consoleT();
  const result = await consoleCall<PracticeRun>('practice/runs', { method: 'POST', body: request });
  if (result.ok) {
    revalidatePath('/console', 'layout');
    return { run: result.data, known: result.status === 200, error: null };
  }
  const message = Object.values(result.error?.fields ?? {})[0] ?? result.error?.message;
  const fallback = t(
    'اجرا نشد و شمرده هم نشد. درجه‌ها سر جایشان است؛ کمی بعد دوباره امتحان کنید.',
    'It did not run and was not counted. Your dials are as you left them; try again shortly.',
  );
  return {
    run: null,
    known: false,
    error: refusalOf(message, t) ?? apiErrorWords(message, fallback, t),
  };
}
