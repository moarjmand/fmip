'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import type { ConsoleMemberActing } from '@fmip/contracts';
import { CONSOLE_MEMBER_REASON_MAX } from '@fmip/contracts/console';
import { type MemberActionState, actOnMember } from '@/lib/console-actions';
import { ACTING_WORDS } from './member-words';
import { useT } from '#console-t';
import { CONSOLE_T, type ConsoleT } from '@/lib/console-lang';

/**
 * What a console person does to a member (T-2289, D-575): see the whole
 * address, send the confirmation mail again, end every sign-in, suspend or
 * open again. Each opens under its own row with what it does, asks why, and is
 * posted to `actOnMember`; the last asks for the console password as well.
 *
 * One form is open at a time. What was done is said above the rows, which change
 * with the member's state while that line does not; what was refused is said in
 * the form it was refused to, and nowhere once that form is closed. Focus goes to
 * the reason when a form opens, back to its button when it is closed by hand, to
 * the line once something is done, and to the field to fill again when it is not.
 */

export interface MemberActionsView {
  id: string;
  acting: ConsoleMemberActing;
  suspended: boolean;
  /** Whether an e-mail reaches them: a suspension is told only to a confirmed address. */
  verified: boolean;
  sessions: number;
}

interface Row {
  key: 'address' | 'verification' | 'sessions' | 'suspend' | 'reopen';
  title: string;
  /** What it does, said before it is chosen. */
  what: string;
  submit: string;
  /** The reason goes to the member too. */
  told?: boolean;
  password?: boolean;
  danger?: boolean;
  /** Why there is nothing to do now. */
  idle?: string;
}

const BUTTON =
  'inline-flex min-h-touch shrink-0 items-center justify-center rounded-control px-4 text-sm font-bold disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
const PRIMARY = `${BUTTON} bg-brand text-on-brand`;
const DANGER = `${BUTTON} border border-danger bg-canvas text-danger`;
const SECONDARY = `${BUTTON} border border-strong bg-canvas text-fg`;
const FIELD =
  'w-full rounded-control border border-strong bg-canvas px-3 text-sm text-fg focus:outline-2 focus:outline-focus';

export function rowsOf(view: MemberActionsView, t: ConsoleT = CONSOLE_T.fa): Row[] {
  return [
    {
      key: 'address',
      title: t('دیدن ایمیل کامل', 'See the full e-mail'),
      what: t(
        'برای وقتی که باید به او نامه بنویسید. نام شما، زمان و دلیل در کارنامه ثبت می‌شود؛ خود ایمیل نه.',
        'For when you need to write to them. Your name, the time and the reason are recorded in the log; the address itself is not.',
      ),
      submit: t('نشان بده', 'Show'),
    },
    ...(view.verified || view.suspended
      ? []
      : [
          {
            key: 'verification' as const,
            title: t('فرستادن دوباره‌ی ایمیل تأیید', 'Send the verification e-mail again'),
            what: t(
              'پیوند تازه‌ای برای تأیید ایمیل می‌فرستد؛ در هر ۲۴ ساعت تا سه بار.',
              'Sends a new link to verify the e-mail; up to three times in 24 hours.',
            ),
            submit: t('بفرست', 'Send'),
          },
        ]),
    {
      key: 'sessions',
      title: t('پایان دادن به همه‌ی ورودها', 'End all sign-ins'),
      what: t(
        'این عضو از همه‌ی دستگاه‌ها خارج می‌شود و باید دوباره وارد شود. رمزش عوض نمی‌شود.',
        'This member is signed out of every device and has to sign in again. Their password does not change.',
      ),
      submit: t('پایان بده', 'End'),
      idle:
        view.sessions === 0
          ? t('اکنون از هیچ دستگاهی وارد نیست.', 'They are not signed in on any device right now.')
          : undefined,
    },
    view.suspended
      ? {
          key: 'reopen',
          title: t('فعال کردن دوباره‌ی حساب', 'Reopen the account'),
          what: t(
            'دوباره می‌تواند وارد شود. ورودهایی که با تعلیق بسته شد بسته می‌ماند.',
            'They can sign in again. Sign-ins closed by the suspension stay closed.',
          ),
          submit: t('حساب را فعال کن', 'Reopen account'),
          told: view.verified,
          password: true,
        }
      : {
          key: 'suspend',
          title: t('تعلیق حساب', 'Suspend the account'),
          what: t(
            'تا فعال‌سازی دوباره نمی‌تواند وارد شود و از همه‌ی دستگاه‌ها خارج می‌شود. پیش‌بینی‌ها و امتیازش پاک نمی‌شود.',
            'They cannot sign in until it is reopened, and are signed out of every device. Their predictions and rating are not erased.',
          ),
          submit: t('حساب را تعلیق کن', 'Suspend account'),
          told: view.verified,
          password: true,
          danger: true,
        },
  ];
}

export function MemberActions({ view }: { view: MemberActionsView }) {
  const t = useT();
  const [state, run, busy] = useActionState<MemberActionState, FormData>(actOnMember, {
    error: null,
    done: null,
  });
  // A form stays open under a refusal, with what was typed; an answer that did it closes it.
  const [choice, setChoice] = useState<{ under: MemberActionState; open: Row['key'] | null }>({
    under: state,
    open: null,
  });
  const open = choice.under === state || state.error !== null ? choice.open : null;
  const [hidden, setHidden] = useState<MemberActionState | null>(null);
  const said = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<Row['key'], HTMLButtonElement>());

  useEffect(() => {
    if (state.done !== null) said.current?.focus();
  }, [state]);

  if (view.acting !== 'ready')
    return <p className="text-sm text-muted">{t(ACTING_WORDS[view.acting])}</p>;

  const close = (key: Row['key']) => {
    setChoice({ under: state, open: null });
    buttons.current.get(key)?.focus();
  };
  return (
    <div className="flex flex-col">
      <div
        ref={said}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        className="text-sm outline-none [&:not(:empty)]:mb-3"
      >
        {state.done !== null && hidden !== state && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-tile border border-success p-3 text-fg">
            <p>{state.done}</p>
            {state.email !== undefined && (
              <>
                <bdi dir="ltr" className="font-bold break-all select-all">
                  {state.email}
                </bdi>
                <button
                  type="button"
                  onClick={() => {
                    setHidden(state);
                    buttons.current.get('address')?.focus();
                  }}
                  className="inline-flex min-h-touch items-center text-muted underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  {t('پنهان کن', 'Hide')}
                </button>
              </>
            )}
          </div>
        )}
      </div>
      <ul className="flex flex-col">
        {rowsOf(view, t).map((row) => (
          <li
            key={row.key}
            className="flex flex-col gap-3 border-t border-default py-3 first:border-t-0 first:pt-0 last:pb-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div className="min-w-0 flex-1 basis-60">
                <p className="text-sm font-bold text-fg">{row.title}</p>
                <p id={`member-${row.key}-what`} className="text-sm text-muted">
                  {row.idle ?? row.what}
                </p>
              </div>
              {row.idle === undefined && (
                <button
                  ref={(button) => {
                    if (button === null) buttons.current.delete(row.key);
                    else buttons.current.set(row.key, button);
                  }}
                  type="button"
                  disabled={busy}
                  aria-expanded={open === row.key}
                  aria-describedby={`member-${row.key}-what`}
                  className={row.danger ? DANGER : SECONDARY}
                  onClick={() =>
                    setChoice({ under: state, open: open === row.key ? null : row.key })
                  }
                >
                  {open === row.key ? t('بستن', 'Close') : t('انتخاب…', 'Choose…')}
                  <span className="sr-only"> {row.title}</span>
                </button>
              )}
            </div>
            {open === row.key && row.idle === undefined && (
              <ActionForm
                row={row}
                id={view.id}
                state={state}
                run={run}
                busy={busy}
                close={() => close(row.key)}
              />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ActionForm({
  row,
  id,
  state,
  run,
  busy,
  close,
}: {
  row: Row;
  id: string;
  state: MemberActionState;
  run: (form: FormData) => void;
  busy: boolean;
  close: () => void;
}) {
  const t = useT();
  // Held here and not left to the browser: React empties a form after its action,
  // and a refused one must keep the reason. The password is typed again each time.
  const [reason, setReason] = useState('');
  const why = useRef<HTMLTextAreaElement>(null);
  const password = useRef<HTMLInputElement>(null);
  useEffect(() => why.current?.focus(), []);
  // An answer from before this form opened was given to another.
  const [before] = useState(state);
  const refused = state === before ? null : state.error;
  useEffect(() => {
    if (refused !== null) (password.current ?? why.current)?.focus();
  }, [state, refused]);
  const said = `member-${row.key}-refused`;
  return (
    <form
      action={run}
      aria-label={row.title}
      className="flex flex-col gap-3 rounded-tile border border-default bg-surface-raised p-3"
    >
      <input type="hidden" name="do" value={row.key} />
      <input type="hidden" name="member" value={id} />
      <label className="flex flex-col gap-1">
        <span className="text-sm font-bold text-fg">{t('دلیل', 'Reason')}</span>
        <span className="text-xs text-muted">
          {row.told === undefined
            ? t('در کارنامه می‌ماند.', 'Stays in the log.')
            : row.told
              ? t(
                  'همین متن برای خود عضو ایمیل می‌شود و در کارنامه می‌ماند.',
                  'This text is e-mailed to the member and stays in the log.',
                )
              : t(
                  'در کارنامه می‌ماند. چون ایمیل این عضو تأیید نشده، خبری به او نمی‌رسد.',
                  'Stays in the log. This member’s e-mail is not verified, so no notice reaches them.',
                )}{' '}
          {t(
            <>تا {t.n(CONSOLE_MEMBER_REASON_MAX)} نویسه.</>,
            <>Up to {t.n(CONSOLE_MEMBER_REASON_MAX)} characters.</>,
          )}
        </span>
        <textarea
          ref={why}
          name="reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          required
          minLength={3}
          maxLength={CONSOLE_MEMBER_REASON_MAX}
          rows={2}
          dir="auto"
          aria-describedby={refused === null ? undefined : said}
          className={`${FIELD} py-2`}
        />
      </label>
      {row.password && (
        <label className="flex flex-col gap-1 md:max-w-sm">
          <span className="text-sm font-bold text-fg">
            {t('رمز کنسول خودتان', 'Your own console password')}
          </span>
          <span className="text-xs text-muted">
            {t(
              'تا کسی که کنسول باز شما را دارد نتواند این کار را بکند.',
              'So that someone holding your open console cannot do this.',
            )}
          </span>
          <input
            ref={password}
            type="password"
            name="password"
            required
            aria-describedby={refused === null ? undefined : said}
            autoComplete="current-password"
            dir="ltr"
            className={`${FIELD} min-h-touch`}
          />
        </label>
      )}
      <div role="alert" id={said}>
        {refused !== null && (
          <p className="rounded-tile border border-danger p-3 text-sm text-danger">{refused}</p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={row.danger ? DANGER : PRIMARY}>
          {busy ? t('در حال انجام…', 'Working…') : row.submit}
        </button>
        <button type="button" disabled={busy} onClick={close} className={SECONDARY}>
          {t('انصراف', 'Cancel')}
        </button>
      </div>
    </form>
  );
}
