'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type {
  ApiError,
  ConsoleCrewRemovalPreview,
  ConsoleCrewRemovalPreviewRequest,
  ConsoleCrewRemovalStartRequest,
  ConsoleCrewRemovalStartedResponse,
} from '@fmip/contracts';
import {
  CONSOLE_CREW_REMOVAL_CONFLICTS,
  CONSOLE_CREW_REMOVAL_SCOPES,
  type ConsoleCrewRemovalConflict,
} from '@fmip/contracts/console';
import { REMOVAL_CONFLICTS, typedNumber } from '@/app/console/crew-removal-words';
import type { SiteChangeState } from '@/app/console/site-offers';
import { storedReason } from '@/app/console/site-words';
import { consoleCall } from './console-api';
import { consoleUrl } from './console-base';
import type { ConsoleT } from './console-lang';
import { CONFLICT_WORDS, refusal } from './console-refusals';
import { consoleT } from './console-t-server';

/**
 * Taking away what the crew did, from the console (T-2466, D-658 point 9):
 * the preview, the start with its number typed back, and giving up what is
 * left. The API counts again before it begins and refuses a number that is no
 * longer the one of what would go.
 */

const field = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};

/** Whose and what, as the page holds it: null for all of them. */
function askedIn(form: FormData): ConsoleCrewRemovalPreviewRequest | null {
  const scope = CONSOLE_CREW_REMOVAL_SCOPES.find((one) => one === field(form, 'scope'));
  if (scope === undefined) return null;
  const names = form.getAll('name').filter((name) => typeof name === 'string');
  if (field(form, 'who') === 'all') return { scope, names: null };
  return names.length === 0 ? null : { scope, names };
}

/** Which of the refusals of a removal this is, in words; the general ones for any other. */
function refusedWords(status: number, error: ApiError | null | undefined, t: ConsoleT): string {
  const why = (Object.keys(CONSOLE_CREW_REMOVAL_CONFLICTS) as ConsoleCrewRemovalConflict[]).find(
    (key) => status === 409 && CONSOLE_CREW_REMOVAL_CONFLICTS[key] === error?.message,
  );
  if (why !== undefined) return t(REMOVAL_CONFLICTS[why]);
  return status === 409 ? t(CONFLICT_WORDS) : refusal(status, error ?? null, t);
}

export interface CrewPreviewState {
  error: string | null;
  /** What was asked for, sent back with the start. */
  asked: ConsoleCrewRemovalPreviewRequest | null;
  preview: ConsoleCrewRemovalPreview | null;
}

export async function previewCrewRemoval(
  _: CrewPreviewState,
  form: FormData,
): Promise<CrewPreviewState> {
  const t = await consoleT();
  const asked = askedIn(form);
  if (asked === null)
    return {
      error: t('دست‌کم یک ربات را انتخاب کنید.', 'Choose one robot at least.'),
      asked: null,
      preview: null,
    };
  const result = await consoleCall<ConsoleCrewRemovalPreview>('crew/removal/preview', {
    method: 'POST',
    body: asked,
  });
  if (result.status === 401) redirect(await consoleUrl('/login'));
  return result.ok
    ? { error: null, asked, preview: result.data }
    : { error: refusedWords(result.status, result.error, t), asked, preview: null };
}

export async function changeCrewRemoval(
  _: SiteChangeState,
  form: FormData,
): Promise<SiteChangeState> {
  const t = await consoleT();
  const section = field(form, 'section');
  const refused = (error: string, conflict = false): SiteChangeState => ({
    error,
    done: null,
    section,
    conflict,
  });
  const reason = storedReason(field(form, 'reason'));
  const act = field(form, 'do');
  const starting = act === 'crew-removal-start';
  if (!starting && act !== 'crew-removal-give-up')
    return refused(t('کنسول این کار را نمی‌شناسد.', 'The console does not know this action.'));
  let body: { reason: string } | ConsoleCrewRemovalStartRequest = { reason };
  if (starting) {
    const asked = askedIn(form);
    const total = typedNumber(field(form, 'total'));
    if (asked === null || total === null)
      return refused(
        t(
          'عدد جمع پیش‌نمایش را همان‌طور که هست بنویسید.',
          'Write the total of the preview as it stands.',
        ),
      );
    body = { ...asked, total, reason };
  }
  const result = await consoleCall<ConsoleCrewRemovalStartedResponse>(
    `crew/removal/${starting ? 'start' : 'give-up'}`,
    { method: 'POST', body },
  );
  if (result.status === 401) redirect(await consoleUrl('/login'));
  if (!result.ok && result.status !== 409) return refused(refusal(result.status, result.error, t));
  revalidatePath('/console', 'layout');
  if (!result.ok) return refused(refusedWords(result.status, result.error, t), true);
  return {
    error: null,
    done: starting
      ? t(
          'برچیدن شروع شد. ربات‌ها متوقف شدند و باقی خودش پیش می‌رود.',
          'The removal has begun. The robots are stopped, and the rest goes on by itself.',
        )
      : t('باقی‌مانده رها شد.', 'What was left is given up.'),
    section,
    conflict: false,
  };
}
