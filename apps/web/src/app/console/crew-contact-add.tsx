'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ConsoleCrewContactsResponse } from '@fmip/contracts';
import { CONSOLE_SITE_REASON_MAX, CONSOLE_SITE_REASON_MIN } from '@fmip/contracts/console';
import { useT } from '#console-t';
import { foldName } from '@/lib/fold-name';
import { CREW_ADD_MAX, crewSection } from './crew-words';
import { FIELD, PRIMARY, SECONDARY } from './form-styles';
import { useWordedNow } from './lang-context';
import { useForms } from './site-change';
import type { CrewAct } from './site-offers';
import { REASON_HINT } from './site-words';

const KEY = 'crew-contact-add';
const ACT: CrewAct = 'crew-contact-add';
/** More members than this get a field to find one by. */
const SEEN_AT_ONCE = 8;

type Choices = NonNullable<ConsoleCrewContactsResponse['choices']>;

/**
 * Putting members on the list of those the crew may speak with (T-2465): chosen
 * by username from the active ones who are not on it (T-2513). The API gives
 * them to whoever may change the list alone.
 */
export function CrewContactAdd({ choices }: { choices: Choices }) {
  const t = useT();
  const { state, busy, open, setOpen } = useForms();
  const worded = useWordedNow(state);
  const button = useRef<HTMLButtonElement>(null);
  const mine = open === KEY;
  if (choices.total === 0)
    return (
      <div className="flex flex-col gap-3">
        {/* The form is gone with the last choice, and what it was refused is still said. */}
        {worded && state.section === crewSection('contacts') && state.error && !state.conflict && (
          <p role="alert" className="rounded-tile border border-danger p-3 text-sm text-danger">
            {state.error}
          </p>
        )}
        <p className="text-sm text-muted">
          {t(
            'همه‌ی عضوهای فعال سایت در فهرست‌اند.',
            'Every active member of the site is on the list.',
          )}
        </p>
      </div>
    );
  return (
    <div className="flex flex-col items-start gap-3">
      <button
        ref={button}
        type="button"
        disabled={busy}
        aria-expanded={mine}
        className={SECONDARY}
        onClick={() => setOpen(mine ? null : KEY)}
      >
        {mine ? t('بستن فرم', 'Close this form') : t('افزودن عضو…', 'Add a member…')}
      </button>
      {mine && (
        <AddForm
          choices={choices}
          close={() => {
            setOpen(null);
            button.current?.focus();
          }}
        />
      )}
    </div>
  );
}

function AddForm({ choices, close }: { choices: Choices; close: () => void }) {
  const t = useT();
  const { state, run, busy } = useForms();
  // Held here: React empties a form after its action, and a refused one keeps what was typed.
  const [chosen, setChosen] = useState<string[]>([]);
  const [find, setFind] = useState('');
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const first = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const said = useId();
  // An answer from before this form opened was given to another.
  const [before] = useState(state);
  const worded = useWordedNow(state);
  const refused = state === before || !worded ? null : state.error;
  useEffect(() => first.current?.focus(), [state]);
  const described = refused === null ? undefined : said;
  // One who was put on the list meanwhile, by this form or another, is no choice any more.
  const picked = chosen.filter((name) => choices.members.some((one) => one.username === name));
  // The form's own emptying takes the ticks off and leaves the choices as they are held: the
  // ticks are put back before the page is seen, so nobody is sent who does not look chosen.
  useLayoutEffect(() => {
    for (const box of list.current?.querySelectorAll('input') ?? [])
      box.checked = picked.includes(box.value);
  });
  const wanted = foldName(find).replace(/^@/, '');
  const shown = choices.members.filter(
    (one) => one.username.includes(wanted) || foldName(one.display_name).includes(wanted),
  );
  const finds = choices.members.length > SEEN_AT_ONCE;
  return (
    <form
      action={run}
      aria-label={t('افزودن عضو به فهرست', 'Add a member to the list')}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !busy) close();
      }}
      className="flex w-full flex-col gap-3 rounded-tile border border-default bg-surface-raised p-3"
    >
      <input type="hidden" name="do" value={ACT} />
      <input type="hidden" name="section" value={crewSection('contacts')} />
      <p className="max-w-measure text-sm text-fg">
        {t(
          'از این پس ربات‌ها می‌توانند به عضوی که انتخاب می‌کنید پیام بدهند و پاسخش را بدهند، و حرفش برای پاسخ به مدل زبانی فرستاده می‌شود.',
          'From now on the robots may write to whom you choose and answer them, and their words are sent to the language model for the answer.',
        )}
      </p>
      <p className="max-w-measure text-sm font-bold text-warning">
        {t(
          'فعلاً فقط اعضای تیم، تا متن حریم خصوصی منتشر شود. پیش از نخستین نام باید آموزش با داده‌ی ما در پنل Mistral خاموش و نسخه‌ی مدل ثابت شده باشد.',
          'The team alone for now, until the privacy notice is published. Before the first name, training on our data has to be off in Mistral’s panel, and the model pinned to one version.',
        )}
      </p>
      <fieldset aria-describedby={described} className="flex min-w-0 flex-col gap-2">
        <legend className="text-sm font-bold text-fg">
          {t('نام کاربری عضوها', 'The members’ usernames')}
        </legend>
        <p className="text-xs text-muted">
          {t(
            `یک یا چند نفر را انتخاب کنید، هر بار تا ${t.n(CREW_ADD_MAX)} نفر.`,
            `Choose one or more, up to ${t.n(CREW_ADD_MAX)} at a time.`,
          )}
        </p>
        {picked.map((name) => (
          <input key={name} type="hidden" name="target" value={name} />
        ))}
        {finds && (
          <input
            ref={first}
            type="search"
            value={find}
            onChange={(event) => setFind(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault();
              // The first Escape empties the search; the next one closes the form.
              if (event.key === 'Escape' && find !== '') {
                event.preventDefault();
                event.stopPropagation();
                setFind('');
              }
            }}
            placeholder={t('جست‌وجو در نام‌ها', 'Search the names')}
            aria-label={t('جست‌وجو در نام‌ها', 'Search the names')}
            dir="auto"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className={`${FIELD} min-h-touch md:max-w-sm`}
          />
        )}
        <ul
          ref={list}
          className="flex max-h-72 flex-col overflow-y-auto rounded-tile border border-default bg-canvas px-3 md:max-w-md"
        >
          {shown.map((one, at) => (
            <li key={one.username} className="border-t border-default first:border-t-0">
              <label className="flex min-h-touch cursor-pointer items-center gap-3 py-1">
                <input
                  ref={!finds && at === 0 ? first : undefined}
                  type="checkbox"
                  value={one.username}
                  checked={picked.includes(one.username)}
                  disabled={busy}
                  onChange={(event) =>
                    setChosen(
                      event.target.checked
                        ? [...picked, one.username]
                        : picked.filter((name) => name !== one.username),
                    )
                  }
                  className="size-5 shrink-0 accent-brand"
                />
                <span className="min-w-0 text-sm break-words text-fg">
                  <bdi dir="ltr" className="font-bold">
                    @{one.username}
                  </bdi>{' '}
                  <bdi className="text-muted">{one.display_name}</bdi>
                </span>
              </label>
            </li>
          ))}
          {shown.length === 0 && (
            <li className="py-3 text-sm text-muted">
              {t('عضوی با این نام در فهرست نیست.', 'No member of that name here.')}
            </li>
          )}
        </ul>
        {choices.total > choices.members.length && (
          <label className="flex flex-col gap-1 md:max-w-sm">
            <span className="text-xs text-muted">
              {t(
                `${t.n(choices.members.length)} نفر از ${t.n(choices.total)} نفر آمده‌اند. نام کاربری کس دیگری را بنویسید:`,
                `${t.n(choices.members.length)} of ${t.n(choices.total)} members are here. Write another’s username:`,
              )}
            </span>
            <input
              name="target"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              maxLength={64}
              dir="ltr"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className={`${FIELD} min-h-touch`}
            />
          </label>
        )}
        <p aria-live="polite" className="flex flex-wrap gap-x-2 text-xs text-muted">
          {picked.length === 0
            ? t('هنوز کسی انتخاب نشده است.', 'Nobody is chosen yet.')
            : t(
                picked.length === 1
                  ? 'یک نفر انتخاب شده است.'
                  : `${t.n(picked.length)} نفر انتخاب شده‌اند.`,
                `${t.n(picked.length)} chosen.`,
              )}
          {/* By name: one the search hides, or of a look-alike name, is seen before it is sent. */}
          {picked.map((name) => (
            <bdi key={name} dir="ltr" className="font-bold text-fg">
              @{name}
            </bdi>
          ))}
        </p>
      </fieldset>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-bold text-fg">{t('دلیل', 'Reason')}</span>
        <span className="text-xs text-muted">{t(REASON_HINT)}</span>
        <textarea
          name="reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          required
          minLength={CONSOLE_SITE_REASON_MIN}
          maxLength={CONSOLE_SITE_REASON_MAX}
          rows={2}
          dir="auto"
          aria-describedby={described}
          className={`${FIELD} py-2`}
        />
      </label>
      <div role="alert" id={said}>
        {refused !== null && (
          <p className="rounded-tile border border-danger p-3 text-sm text-danger">{refused}</p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={PRIMARY}>
          {busy ? t('در حال ثبت…', 'Recording…') : t('افزودن به فهرست', 'Add to the list')}
        </button>
        <button type="button" disabled={busy} onClick={close} className={SECONDARY}>
          {t('انصراف', 'Cancel')}
        </button>
      </div>
    </form>
  );
}
