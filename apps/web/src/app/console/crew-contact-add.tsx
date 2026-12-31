'use client';

import { type RefObject, useEffect, useId, useRef, useState } from 'react';
import { CONSOLE_SITE_REASON_MAX, CONSOLE_SITE_REASON_MIN } from '@fmip/contracts/console';
import { useT } from '#console-t';
import { crewSection } from './crew-words';
import { FIELD, PRIMARY, SECONDARY } from './form-styles';
import { useWordedNow } from './lang-context';
import { useForms } from './site-change';
import type { CrewAct } from './site-offers';
import { REASON_HINT } from './site-words';

const KEY = 'crew-contact-add';
const ACT: CrewAct = 'crew-contact-add';

/**
 * Putting a member on the list of those the crew may speak with (T-2465): by
 * username, since a list to choose from would read every member's name here.
 */
export function CrewContactAdd() {
  const t = useT();
  const { busy, open, setOpen } = useForms();
  const button = useRef<HTMLButtonElement>(null);
  const mine = open === KEY;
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
          close={() => {
            setOpen(null);
            button.current?.focus();
          }}
        />
      )}
    </div>
  );
}

function AddForm({ close }: { close: () => void }) {
  const t = useT();
  const { state, run, busy } = useForms();
  // Held here: React empties a form after its action, and a refused one keeps what was typed.
  const [username, setUsername] = useState('');
  const [reason, setReason] = useState('');
  const first: RefObject<HTMLInputElement | null> = useRef(null);
  const said = useId();
  // An answer from before this form opened was given to another.
  const [before] = useState(state);
  const worded = useWordedNow(state);
  const refused = state === before || !worded ? null : state.error;
  useEffect(() => first.current?.focus(), [state]);
  const described = refused === null ? undefined : said;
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
          'از این پس ربات‌ها می‌توانند به این عضو پیام بدهند و پاسخش را بدهند، و حرفش برای پاسخ به مدل زبانی فرستاده می‌شود.',
          'From now on the robots may write to this member and answer them, and their words are sent to the language model for the answer.',
        )}
      </p>
      <p className="max-w-measure text-sm font-bold text-warning">
        {t(
          'فعلاً فقط اعضای تیم، تا متن حریم خصوصی منتشر شود. پیش از نخستین نام باید آموزش با داده‌ی ما در پنل Mistral خاموش و نسخه‌ی مدل ثابت شده باشد.',
          'The team alone for now, until the privacy notice is published. Before the first name, training on our data has to be off in Mistral’s panel, and the model pinned to one version.',
        )}
      </p>
      <label className="flex flex-col gap-1 md:max-w-sm">
        <span className="text-sm font-bold text-fg">
          {t('نام کاربری عضو', 'The member’s username')}
        </span>
        <input
          ref={first}
          name="target"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          required
          maxLength={64}
          dir="ltr"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby={described}
          className={`${FIELD} min-h-touch`}
        />
      </label>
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
