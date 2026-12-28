'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { ConsoleRobotsChangedResponse } from '@fmip/contracts';
import { CONSOLE_ROBOTS_ALL } from '@fmip/contracts/console';
import { ROBOT_DONE } from '@/app/console/robot-words';
import type { RobotAct, SiteChangeState } from '@/app/console/site-offers';
import { storedReason } from '@/app/console/site-words';
import { consoleCall } from './console-api';
import { consoleUrl } from './console-base';
import { CONFLICT_WORDS, refusal } from './console-refusals';
import { consoleT } from './console-t-server';

/**
 * Stopping, starting and hiding the site's robots (T-2363, D-615), as a server
 * action. The API decides whether this person may, checks that a robot started
 * again still stands as the page showed it, and writes both audits; the page
 * is read again after every answer that says something changed.
 */

const field = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};

const PATHS: Record<RobotAct, { path: string; back: boolean }> = {
  'robot-stop': { path: 'stop', back: false },
  'robot-start': { path: 'start', back: true },
  'robot-hide': { path: 'hide', back: false },
};

export async function changeRobots(_: SiteChangeState, form: FormData): Promise<SiteChangeState> {
  const t = await consoleT();
  const act = field(form, 'do') as RobotAct;
  const section = field(form, 'section');
  const target = field(form, 'target');
  const refused = (error: string, conflict = false): SiteChangeState => ({
    error,
    done: null,
    section,
    conflict,
  });
  const change = Object.hasOwn(PATHS, act) ? PATHS[act] : undefined;
  if (change === undefined)
    return refused(t('کنسول این کار را نمی‌شناسد.', 'The console does not know this action.'));
  const result = await consoleCall<ConsoleRobotsChangedResponse>(
    `robots/${encodeURIComponent(target)}/${change.path}`,
    {
      method: 'POST',
      body: {
        reason: storedReason(field(form, 'reason')),
        ...(change.back ? { seen: field(form, 'seen') } : {}),
      },
    },
  );
  if (result.status === 401) redirect(await consoleUrl('/login'));
  if (!result.ok && result.status !== 409) return refused(refusal(result.status, result.error, t));
  revalidatePath('/console', 'layout');
  if (!result.ok) return refused(t(CONFLICT_WORDS), true);
  return {
    error: null,
    done: ROBOT_DONE[act](target === CONSOLE_ROBOTS_ALL ? result.data.changed.length : null, t),
    section,
    conflict: false,
  };
}
