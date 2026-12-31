'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type {
  ConsoleCrewChangedResponse,
  ConsoleCrewContactChangedResponse,
} from '@fmip/contracts';
import { CONSOLE_CREW_ALL, CONSOLE_CREW_REMOVING } from '@fmip/contracts/console';
import { crewDone } from '@/app/console/crew-words';
import { nameIsolate } from '@/components/score';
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

/** A username in a sentence, isolated: its sign stays in front of it in Persian too. */
const handle = (username: string): string => nameIsolate(`@${username}`);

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
  const target = field(form, 'target');
  const refused = (error: string, conflict = false): SiteChangeState => ({
    error,
    done: null,
    section,
    conflict,
  });
  const path = Object.hasOwn(PATHS, act) ? PATHS[act] : undefined;
  if (path === undefined)
    return refused(t('کنسول این کار را نمی‌شناسد.', 'The console does not know this action.'));
  if (act === 'crew-contact-add') return addContacts(form, section, t);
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

/**
 * Each of the chosen members is one change with an audit of its own, one after
 * the other: what was done before a refusal stays done, and is said with it.
 */
async function addContacts(form: FormData, section: string, t: ConsoleT): Promise<SiteChangeState> {
  // A username is typed as it is read, with its sign; the site keeps them all in small letters.
  const chosen = new Set(
    form
      .getAll('target')
      .map((one) => (typeof one === 'string' ? one.trim().replace(/^@/, '').toLowerCase() : ''))
      .filter((one) => one !== ''),
  );
  const said = (error: string | null, done: string | null): SiteChangeState => ({
    error,
    done,
    section,
    conflict: false,
  });
  if (chosen.size === 0)
    return said(t('دست‌کم یک عضو را انتخاب کنید.', 'Choose at least one member.'), null);
  if ([...chosen].some((one) => !/^[a-z0-9_-]{1,64}$/.test(one)))
    return said(
      t(
        'نام کاربری عضو را همان‌طور که در سایت است بنویسید، نه ایمیل یا نام نمایشی‌اش را.',
        'Write the member’s username as it is on the site, not their e-mail address or display name.',
      ),
      null,
    );
  const reason = storedReason(field(form, 'reason'));
  const added: string[] = [];
  const troubles: string[] = [];
  for (const username of chosen) {
    const result = await consoleCall<ConsoleCrewContactChangedResponse>(
      `crew/${PATHS['crew-contact-add'](encodeURIComponent(username))}`,
      { method: 'POST', body: { reason } },
    );
    if (result.status === 401) redirect(await consoleUrl('/login'));
    if (result.ok) added.push(handle(result.data.username));
    else if (result.status === 404)
      troubles.push(
        t(
          `عضو فعالی با نام کاربری ${handle(username)} نیست. ربات‌ها فقط با عضوهای فعال حرف می‌زنند.`,
          `There is no active member called ${handle(username)}. The robots speak with active members alone.`,
        ),
      );
    else if (result.status === 409)
      troubles.push(
        t(
          `${handle(username)} از پیش در فهرست است.`,
          `${handle(username)} is on the list already.`,
        ),
      );
    else {
      // The ceiling, the right or the reason: the next would be told the same.
      troubles.push(refusal(result.status, result.error, t));
      break;
    }
  }
  const words =
    added.length === 0
      ? null
      : added.length === 1
        ? t(`${added[0]} به فهرست افزوده شد.`, `${added[0]} is on the list now.`)
        : t(
            `${added.join('، ')} به فهرست افزوده شدند.`,
            `${added.join(', ')} are on the list now.`,
          );
  if (words !== null) revalidatePath('/console', 'layout');
  if (troubles.length === 0) return said(null, words);
  return said([words, ...troubles].filter((one) => one !== null).join(' '), null);
}

function doneWords(
  act: CrewAct,
  target: string,
  made: ConsoleCrewChangedResponse | ConsoleCrewContactChangedResponse,
  t: ConsoleT,
): string {
  if ('username' in made)
    return t(
      `${handle(made.username)} از فهرست برداشته شد.`,
      `${handle(made.username)} is off the list now.`,
    );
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
