'use client';

import { type ReactNode, useActionState, useEffect, useRef, useState } from 'react';
import type { ConsoleFindingCommandKind } from '@fmip/contracts';
import {
  CONSOLE_REJECT_REASON_MIN,
  CONSOLE_SYNC_TIME_ZONE,
  dayToIso,
  isoToDay,
} from '@fmip/contracts/console';
import { type ConsoleFormState, triageFinding } from '@/lib/console-actions';
import type { TriageGroup } from './triage';
import { useT } from '#console-t';
import { plural, type ConsoleT, type Words } from '@/lib/console-lang';
import { Own } from './own';
import { direction } from './markdown';
import { useWordedNow } from './lang-context';

/**
 * A finding's triage, on its row and on its own page (T-1908, D-456 point 2).
 * The one client part: three buttons («قبول», «رد…» with its reason, «به
 * تعویق…» with its days), each a `<button>` in a form posted to the
 * `triageFinding` server action, and what the finding says once someone has
 * decided. The server words everything that is a date or a time and hands it
 * over in `TriageView`; nothing here reads a clock.
 *
 * What is shown follows the snapshot alone. A command that waits is said as
 * waiting, with the next sync, and the finding keeps the status the snapshot
 * has: never a finished state before the computer has applied it.
 *
 * Focus: opening «رد…» moves it to the reason field, «به تعویق…» to the
 * first day and «همین حالا تصمیم بگیرم» to «قبول»; closing a form returns it to the button that opened it; after a
 * command is taken or refused it rests on the row's outcome line, so a
 * keyboard or screen-reader user is not dropped at the top of the page when
 * the buttons give way to the waiting state.
 */

export interface TriagePendingView {
  commandId: string;
  kind: ConsoleFindingCommandKind;
  /** Who asked, and when in words: «۲ آذر، ۱۰:۱۵». */
  by: string;
  at: string;
  /** A snooze's day, worded; null otherwise. */
  until: string | null;
  /** The computer has it: it can no longer be withdrawn. */
  taken: boolean;
}

export interface TriageView {
  id: string;
  group: TriageGroup;
  /** Why this account may not triage it (a security finding and not the owner); null when it may. */
  refusal: string | null;
  pending: TriagePendingView | null;
  /** When the computer may apply a waiting command, as the heartbeat lets it be said. */
  nextSync: string;
  /** Accepted: the task row's id once the snapshot carries it. */
  task: string | null;
  /** Accepted, a security finding: drafted privately on the computer, no public row. */
  privateTask: boolean;
  /** Rejected: the person's reason, or null when the snapshot does not carry it. */
  reason: string | null;
  /** Snoozed: the wake day, worded. */
  until: string | null;
  /** Who decided (console username), when the snapshot says. */
  by: string | null;
  snooze: {
    /** «فردا · ۲ آذر» and its day. */
    choices: { label: string; until: string }[];
    /**
     * The first and the last day a snooze may name, YYYY-MM-DD. The list
     * between them is built here, in the browser, when the form opens: up to
     * 90 worded days a row would otherwise travel with every finding of a
     * list that is not paged.
     */
    min: string;
    max: string;
    limit: string;
  };
}

const BUTTON =
  'inline-flex min-h-touch items-center justify-center rounded-control px-4 text-sm font-bold disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
const PRIMARY = `${BUTTON} bg-brand text-on-brand`;
const SECONDARY = `${BUTTON} border border-strong bg-canvas text-fg`;
const QUIET =
  'inline-flex min-h-9 items-center rounded-control px-3 text-sm text-muted underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-60';
const FIELD =
  'w-full rounded-control border border-strong bg-canvas px-3 py-2 text-sm text-fg focus:outline-2 focus:outline-focus';

const PENDING_TITLE: Record<ConsoleFindingCommandKind, Words> = {
  'finding.accept': { fa: 'پذیرفته · در انتظار', en: 'Accepted · pending' },
  'finding.reject': { fa: 'رد · در انتظار', en: 'Rejected · pending' },
  'finding.snooze': { fa: 'تعویق · در انتظار', en: 'Snoozed · pending' },
};
const PENDING_WHAT: Record<ConsoleFindingCommandKind, Words> = {
  'finding.accept': { fa: 'قبول', en: 'Acceptance' },
  'finding.reject': { fa: 'رد', en: 'Rejection' },
  'finding.snooze': { fa: 'تعویق', en: 'Snooze' },
};

type Open = 'reject' | 'snooze' | null;

/** A day as «شنبه ۳ آذر» or "Saturday 24 November": the language's own calendar, Tehran's day. */
const DAY = {
  timeZone: CONSOLE_SYNC_TIME_ZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
} as const;

/** Every day from `min` to `max`, worded; never more than the API's longest snooze. */
export function snoozeDayOptions(
  min: string,
  max: string,
  t: ConsoleT,
): { label: string; until: string }[] {
  const [first, last] = [isoToDay(min), isoToDay(max)];
  if (first === null || last === null) return [];
  return Array.from({ length: Math.min(Math.max(0, last - first + 1), 90) }, (_, index) => {
    const until = dayToIso(first + index);
    return { until, label: t.date(new Date(`${until}T12:00:00Z`), DAY) };
  });
}

/**
 * The triage card of a finding's own page. Below 768 px it is a bar fixed to
 * the bottom of the window while there is something to decide or to wait
 * for; its height changes with the form that is open, so it tells the page
 * (`--triage-bar` on the document) how much room to leave under the content,
 * and the last lines are never left behind it.
 */
export function TriageBar({
  fixed,
  labelledBy,
  children,
}: {
  fixed: boolean;
  labelledBy: string;
  children: ReactNode;
}) {
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = bar.current;
    if (!fixed || element === null || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const tell = () => root.style.setProperty('--triage-bar', `${element.offsetHeight}px`);
    const observer = new ResizeObserver(tell);
    observer.observe(element);
    tell();
    return () => {
      observer.disconnect();
      root.style.removeProperty('--triage-bar');
    };
  }, [fixed]);
  return (
    <section
      ref={bar}
      aria-labelledby={labelledBy}
      className={
        fixed
          ? 'fixed start-0 end-0 bottom-0 z-20 max-h-[70dvh] overflow-y-auto border-t border-strong bg-surface p-3 md:static md:z-auto md:max-h-none md:overflow-visible md:rounded-card md:border md:border-default md:p-5'
          : 'rounded-card border border-default bg-surface p-4 md:p-5'
      }
      data-triage-card={fixed ? 'fixed' : 'static'}
    >
      {children}
    </section>
  );
}

export function FindingTriage({ view, labelledBy }: { view: TriageView; labelledBy?: string }) {
  const t = useT();
  const [state, run, busy] = useActionState<ConsoleFormState, FormData>(triageFinding, {
    error: null,
    done: null,
  });
  // What the person opened, and under which answer of the server: a new answer that took the
  // command closes the form by itself, and a refusal leaves it open with what was typed.
  const [choice, setChoice] = useState<{ under: ConsoleFormState; open: Open; deciding: boolean }>({
    under: state,
    open: null,
    deciding: false,
  });
  const current = choice.under === state || state.done === null;
  const open: Open = current ? choice.open : null;
  const deciding = current && choice.deciding;
  const setOpen = (next: Open) => setChoice({ under: state, open: next, deciding });
  const reason = useRef<HTMLTextAreaElement>(null);
  const firstDay = useRef<HTMLButtonElement>(null);
  const acceptButton = useRef<HTMLButtonElement>(null);
  const rejectButton = useRef<HTMLButtonElement>(null);
  const snoozeButton = useRef<HTMLButtonElement>(null);
  const outcome = useRef<HTMLDivElement>(null);
  const opened = useRef<Open>(null);

  // Into the form that opened; back to its button when it closes by hand.
  useEffect(() => {
    if (open === 'reject') reason.current?.focus();
    else if (open === 'snooze') firstDay.current?.focus();
    else if (opened.current === 'reject') rejectButton.current?.focus();
    else if (opened.current === 'snooze') snoozeButton.current?.focus();
    opened.current = open;
  }, [open]);

  // «همین حالا تصمیم بگیرم» gives way to the three buttons: focus goes to the first of them.
  useEffect(() => {
    if (deciding) acceptButton.current?.focus();
  }, [deciding]);

  // An answer from the server: focus rests on the outcome (after the effect above, which may
  // have sent it to a button that is about to give way to the waiting state).
  useEffect(() => {
    if (state.error === null && state.done === null) return;
    outcome.current?.focus();
  }, [state]);

  const { pending } = view;
  const worded = useWordedNow(state);
  // The success line belongs to the command that waits (or to its withdrawal); once the
  // snapshot has moved on it would be an old sentence about a new state.
  const done =
    state.done !== null && (pending !== null || state.id === 'withdrawn') ? state.done : null;
  const mayDecide =
    pending === null &&
    view.refusal === null &&
    (view.group === 'needs' || (view.group === 'snoozed' && deciding));

  return (
    <div
      className="flex flex-col gap-2 text-sm"
      role="group"
      aria-labelledby={labelledBy}
      aria-label={
        labelledBy === undefined
          ? t('تصمیم درباره‌ی این یافته', 'Decision on this finding')
          : undefined
      }
      data-triage={view.id}
    >
      {pending !== null && (
        <div className="rounded-tile border border-dashed border-strong bg-surface-raised p-3">
          <p className="font-bold text-fg">
            {t(PENDING_TITLE[pending.kind])}
            {pending.until !== null && (
              <span className="font-normal">
                {' '}
                {t(<>· تا {pending.until}</>, <>· until {pending.until}</>)}
              </span>
            )}
          </p>
          <p className="mt-1 text-muted">
            {t(
              <>{t(PENDING_WHAT[pending.kind])} ثبت شده، ولی رایانه هنوز آن را انجام نداده است. </>,
              <>
                {t(PENDING_WHAT[pending.kind])} recorded, but the computer has not carried it out
                yet.{' '}
              </>,
            )}
            {pending.taken
              ? t(
                  'رایانه دستور را برداشته و در حال انجام آن است؛ نتیجه با هم‌گام‌سازی بعدی همین‌جا می‌آید.',
                  'The computer has picked up the command and is carrying it out; the result arrives here with the next sync.',
                )
              : view.nextSync}{' '}
            {t(
              'تا آن‌وقت وضعیت یافته همان است که بود.',
              'Until then the finding’s status stays as it was.',
            )}
          </p>
          {pending.kind === 'finding.accept' && (
            <p className="mt-1 text-xs text-caption">
              {t(
                'ردیف کار هنوز ساخته نشده است؛ شناسه‌اش بعد از ساخته‌شدن همین‌جا می‌آید.',
                'The task row has not been created yet; its id appears here once it is.',
              )}
            </p>
          )}
          <p className="mt-1 text-xs text-caption">
            <Own>{pending.by}</Own> · {pending.at}
          </p>
          {pending.taken ? (
            <p className="mt-2 text-xs text-caption">
              {t(
                'دیگر نمی‌شود از این دستور انصراف داد.',
                'This command can no longer be withdrawn.',
              )}
            </p>
          ) : (
            <form action={run} className="mt-2">
              <input type="hidden" name="kind" value="withdraw" />
              <input type="hidden" name="command" value={pending.commandId} />
              <button type="submit" disabled={busy} className={QUIET}>
                {t('انصراف از این دستور', 'Withdraw this command')}
              </button>
            </form>
          )}
        </div>
      )}

      {pending === null && view.group === 'accepted' && (
        <div className="rounded-tile bg-surface-raised p-3">
          {view.task !== null ? (
            <p className="font-bold text-fg">
              {t(
                <>
                  پذیرفته · ردیف کار{' '}
                  <bdi dir="ltr" className="font-mono">
                    {view.task}
                  </bdi>
                </>,
                <>
                  Accepted · task row{' '}
                  <bdi dir="ltr" className="font-mono">
                    {' '}
                    {view.task}{' '}
                  </bdi>
                </>,
              )}
            </p>
          ) : view.privateTask ? (
            <p className="font-bold text-fg">
              {t('پذیرفته · کار به‌صورت خصوصی پیش‌نویس شد', 'Accepted · task drafted privately')}
            </p>
          ) : (
            <p className="font-bold text-fg">{t('پذیرفته · در انتظار', 'Accepted · pending')}</p>
          )}
          <p className="mt-1 text-muted">
            {view.task !== null
              ? t(
                  'پذیرفته یعنی ردیف کار ساخته شده است، نه اینکه کار شروع شده باشد.',
                  'Accepted means the task row has been created, not that work has started.',
                )
              : view.privateTask
                ? t(
                    'یافته‌ی امنیتی ردیف عمومی ندارد؛ کارش فقط روی رایانه‌ی نگهدارنده نوشته شده و هنوز شروع نشده است.',
                    'A security finding has no public row; its task is written only on the maintainer’s computer and has not started yet.',
                  )
                : t(
                    'رایانه هنوز ردیف کار را نساخته است؛ شناسه‌اش بعد از ساخته‌شدن همین‌جا می‌آید. پذیرفته یعنی کاری برایش ساخته می‌شود، نه اینکه شروع شده باشد.',
                    'The computer has not created the task row yet; its id appears here once it is. Accepted means a task will be created for it, not that it has started.',
                  )}
          </p>
          {view.by !== null && <DecidedBy by={view.by} />}
        </div>
      )}

      {pending === null && view.group === 'rejected' && (
        <div className="rounded-tile bg-surface-raised p-3">
          <p className="font-bold text-fg">{t('رد شده', 'Rejected')}</p>
          {view.reason !== null ? (
            <p className="mt-1 text-muted">
              {t(
                <>
                  دلیل: <bdi dir={direction(view.reason)}>{view.reason}</bdi>
                </>,
                <>
                  Reason: <bdi dir={direction(view.reason)}>{view.reason}</bdi>
                </>,
              )}
            </p>
          ) : (
            <p className="mt-1 text-muted">
              {t(
                'دلیل رد در این هم‌گام‌سازی نیامده است.',
                'The reason for rejection did not come in this sync.',
              )}
            </p>
          )}
          {view.by !== null && <DecidedBy by={view.by} />}
          <p className="mt-2 text-xs text-caption">
            {t(
              'بازگشایی از کنسول هنوز ممکن نیست: رایانه برای آن دستوری نمی‌شناسد. اگر موضوع دوباره دیده شود، عامل یافته را خودش باز می‌کند.',
              'Reopening from the console is not possible yet: the computer knows no command for it. If the matter is seen again, the agent reopens the finding itself.',
            )}
          </p>
        </div>
      )}

      {pending === null && view.group === 'snoozed' && (
        <div className="rounded-tile bg-surface-raised p-3">
          <p className="font-bold text-fg">
            {t('به تعویق افتاده', 'Snoozed')}
            {view.until !== null && (
              <span> {t(<>· تا {view.until}</>, <>· until {view.until}</>)}</span>
            )}
          </p>
          <p className="mt-1 text-muted">
            {t(
              'از آن روز خودش دوباره به «نیاز به تصمیم» برمی‌گردد.',
              'From that day it returns to “Waiting for a decision” by itself.',
            )}
          </p>
          {view.by !== null && <DecidedBy by={view.by} />}
          {view.refusal === null && !deciding && (
            <button
              type="button"
              className={`${QUIET} mt-1`}
              onClick={() => setChoice({ under: state, open: null, deciding: true })}
            >
              {t('همین حالا تصمیم بگیرم', 'Decide now')}
            </button>
          )}
        </div>
      )}

      {pending === null &&
        view.refusal !== null &&
        (view.group === 'needs' || view.group === 'snoozed') && (
          <p className="rounded-tile border border-default p-3 text-muted">{view.refusal}</p>
        )}

      {mayDecide && (
        <>
          <div className="flex flex-wrap gap-2">
            <form action={run}>
              <input type="hidden" name="kind" value="finding.accept" />
              <input type="hidden" name="target" value={view.id} />
              <button ref={acceptButton} type="submit" disabled={busy} className={PRIMARY}>
                {t('قبول', 'Accept')}
              </button>
            </form>
            <button
              ref={rejectButton}
              type="button"
              disabled={busy}
              aria-expanded={open === 'reject'}
              className={SECONDARY}
              onClick={() => setOpen(open === 'reject' ? null : 'reject')}
            >
              {t('رد…', 'Reject…')}
            </button>
            <button
              ref={snoozeButton}
              type="button"
              disabled={busy}
              aria-expanded={open === 'snooze'}
              className={SECONDARY}
              onClick={() => setOpen(open === 'snooze' ? null : 'snooze')}
            >
              {t('به تعویق…', 'Snooze…')}
            </button>
          </div>

          {open === 'reject' && (
            <form
              action={run}
              className="flex flex-col gap-2 rounded-tile border border-default p-3"
            >
              <input type="hidden" name="kind" value="finding.reject" />
              <input type="hidden" name="target" value={view.id} />
              <label className="flex flex-col gap-1">
                <span className="font-bold text-fg">{t('دلیل رد', 'Reason for rejecting')}</span>
                <span className="text-xs text-caption">
                  {t(
                    <>
                      دست‌کم {t.n(CONSOLE_REJECT_REASON_MIN)} نویسه؛ روی یافته می‌ماند و عامل‌ها آن
                      را می‌خوانند.
                    </>,
                    <>
                      At least {plural(CONSOLE_REJECT_REASON_MIN, 'character')}; it stays on the
                      finding and the agents read it.
                    </>,
                  )}
                </span>
                <textarea
                  ref={reason}
                  name="reason"
                  required
                  minLength={CONSOLE_REJECT_REASON_MIN}
                  maxLength={500}
                  rows={3}
                  dir="auto"
                  className={FIELD}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={busy} className={PRIMARY}>
                  {busy ? '…' : t('ثبت رد', 'Record rejection')}
                </button>
                <button type="button" className={SECONDARY} onClick={() => setOpen(null)}>
                  {t('بستن', 'Close')}
                </button>
              </div>
            </form>
          )}

          {open === 'snooze' && (
            <div className="flex flex-col gap-3 rounded-tile border border-default p-3">
              <form action={run} className="flex flex-col gap-2">
                <input type="hidden" name="kind" value="finding.snooze" />
                <input type="hidden" name="target" value={view.id} />
                <span className="font-bold text-fg">{t('تا چه روزی؟', 'Until which day?')}</span>
                <div className="flex flex-wrap gap-2">
                  {view.snooze.choices.map((choice, index) => (
                    <button
                      key={choice.until}
                      ref={index === 0 ? firstDay : undefined}
                      type="submit"
                      name="until"
                      value={choice.until}
                      disabled={busy}
                      className={SECONDARY}
                    >
                      {choice.label}
                    </button>
                  ))}
                </div>
              </form>
              <form action={run} className="flex flex-col gap-2">
                <input type="hidden" name="kind" value="finding.snooze" />
                <input type="hidden" name="target" value={view.id} />
                <label className="flex flex-col gap-1">
                  <span className="font-bold text-fg">
                    {t('یا یک تاریخ دیگر', 'Or another date')}
                  </span>
                  <span className="text-xs text-caption">{view.snooze.limit}</span>
                  <select name="until" required defaultValue="" className={`${FIELD} min-h-touch`}>
                    <option value="" disabled>
                      {t('روز را انتخاب کنید', 'Choose the day')}
                    </option>
                    {snoozeDayOptions(view.snooze.min, view.snooze.max, t).map((day) => (
                      <option key={day.until} value={day.until}>
                        {day.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex flex-wrap gap-2">
                  <button type="submit" disabled={busy} className={PRIMARY}>
                    {busy ? '…' : t('ثبت تعویق', 'Record snooze')}
                  </button>
                  <button type="button" className={SECONDARY} onClick={() => setOpen(null)}>
                    {t('بستن', 'Close')}
                  </button>
                </div>
              </form>
            </div>
          )}
        </>
      )}

      <div ref={outcome} tabIndex={-1} className="outline-none focus-visible:outline-none">
        {worded && state.error !== null && (
          <p role="alert" className="rounded-tile border border-danger p-2 text-danger">
            {state.error}
          </p>
        )}
        <p role="status" aria-live="polite" className="text-success">
          {worded && state.error === null && done}
        </p>
      </div>
    </div>
  );
}

function DecidedBy({ by }: { by: string }) {
  const t = useT();
  return (
    <p className="mt-1 text-xs text-caption">
      {t(
        <>
          تصمیم از:{' '}
          <bdi dir="ltr" className="font-mono">
            {by}
          </bdi>
        </>,
        <>
          Decided by:{' '}
          <bdi dir="ltr" className="font-mono">
            {' '}
            {by}{' '}
          </bdi>
        </>,
      )}
    </p>
  );
}
