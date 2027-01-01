'use server';

import type { PracticeRun, PracticeRunRequest } from '@fmip/contracts';
import { revalidatePath } from 'next/cache';
import { type PracticeAsked, askedOf } from '@/app/console/practice-ask';
import { consoleCall } from './console-api';
import { consoleT } from './console-t-server';

/** One press of «اجرا» (T-2504): the run, or why there is none. */
export async function runPractice(request: PracticeRunRequest): Promise<PracticeAsked> {
  const t = await consoleT();
  const result = await consoleCall<PracticeRun>('practice/runs', { method: 'POST', body: request });
  // Only then: drawing the console again while its API is down goes to the sign-in page.
  if (result.ok) revalidatePath('/console', 'layout');
  return askedOf(result, t);
}
