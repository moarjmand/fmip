'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type {
  ConsoleCrewChangedResponse,
  ConsoleCrewContactChangedResponse,
} from '@fmip/contracts';
import { CONSOLE_CREW_ALL, CONSOLE_CREW_REMOVING } from '@fmip/contracts/console';
import { crewDone } from '@/app/console/crew-words';
import type { CrewAct, SiteChangeState } from '@/app/console/site-offers';
import { storedReason } from '@/app/console/site-words';
import { consoleCall } from './console-api';
import { consoleUrl } from './console-base';
import type { ConsoleT } from './console-lang';
import { CONFLICT_WORDS, refusal } from './console-refusals';
import { consoleT } from './console-t-server';

/**
 * Stopping and starting the crew, and the list of those it may speak with
 * (T-2465, D-658), as a server action. The API decides whether this person may,
 * checks that one started again still stands as the page showed it, and writes
 * both audits; the page is read again after every answer that says something
 * changed.
 */

const field = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};

const PATHS: Record<CrewAct, (target: string) => string> = {
  'crew-stop': (name) => `members/${name}/stop`,
  'crew-start': (name) => `members/${name}/start`,
  'crew-contact-add': (username) => `contacts/${username}/add`,
  'crew-contact-remove': (username) => `contacts/${username}/remove`,
};

export async function changeCrew(_: SiteChangeState, form: FormData): Promise<SiteChangeState> {
  const t = await consoleT();
  const act = field(form, 'do') as CrewAct;
  const section = field(form, 'section');
  // A username is typed as it is read, with its sign; the site keeps them all in small letters.
  const target = field(form, 'target').trim().replace(/^@/, '').toLowerCase();
  const refused = (error: string, conflict = false): SiteChangeState => ({
    error,
    done: null,
    section,
    conflict,
  });
  const path = Object.hasOwn(PATHS, act) ? PATHS[act] : undefined;
  if (path === undefined)
    return refused(t('کنسول این کار را نمی‌شناسد.', 'The console does not know this action.'));
  const adding = act === 'crew-contact-add';
  if (adding && !/^[A-Za-z0-9_-]{1,64}$/.test(target))
    return refused(
      t(
        'نام کاربری عضو را همان‌طور که در سایت است بنویسید، نه ایمیل یا نام نمایشی‌اش را.',
        'Write the member’s username as it is on the site, not their e-mail address or display name.',
      ),
    );
  const result = await consoleCall<ConsoleCrewChangedResponse | ConsoleCrewContactChangedResponse>(
    `crew/${path(encodeURIComponent(target))}`,
    {
      method: 'POST',
      body: {
        reason: storedReason(field(form, 'reason')),
        ...(act === 'crew-start' ? { seen: field(form, 'seen') } : {}),
      },
    },
  );
  if (result.status === 401) redirect(await consoleUrl('/login'));
  if (adding && result.status === 404)
    return refused(
      t(
        'عضو فعالی با این نام کاربری نیست. ربات‌ها فقط با عضوهای فعال حرف می‌زنند.',
        'There is no active member of that username. The robots speak with active members alone.',
      ),
    );
  if (adding && result.status === 409)
    return refused(t('این عضو از پیش در فهرست است.', 'That member is on the list already.'));
  if (!result.ok && result.error?.message === CONSOLE_CREW_REMOVING)
    return refused(
      t(
        'کارهایش دارد برچیده می‌شود؛ پس از پایان آن می‌توان روشنش کرد.',
        'What it did is being removed; it can be started once that is over.',
      ),
    );
  if (!result.ok && result.status !== 409) return refused(refusal(result.status, result.error, t));
  revalidatePath('/console', 'layout');
  if (!result.ok) return refused(t(CONFLICT_WORDS), true);
  return { error: null, done: doneWords(act, target, result.data, t), section, conflict: false };
}

function doneWords(
  act: CrewAct,
  target: string,
  made: ConsoleCrewChangedResponse | ConsoleCrewContactChangedResponse,
  t: ConsoleT,
): string {
  if ('username' in made)
    return made.listed
      ? t(`@${made.username} به فهرست افزوده شد.`, `@${made.username} is on the list now.`)
      : t(`@${made.username} از فهرست برداشته شد.`, `@${made.username} is off the list now.`);
  return crewDone(
    act === 'crew-start' ? 'crew-start' : 'crew-stop',
    {
      changed: made.changed.length,
      underWay: made.under_way,
      all: target === CONSOLE_CREW_ALL,
    },
    t,
  );
}
