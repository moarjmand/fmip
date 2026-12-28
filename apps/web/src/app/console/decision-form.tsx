'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { type ConsoleFormState, queueCommand } from '@/lib/console-actions';
import { inline, written } from './markdown';
import { inputClass } from './ui';
import { useT } from '#console-t';
import { useWordedNow } from './lang-context';

/** One option as the form draws it: a radio card with its label, what it does, and the asker's mark. */
export interface DecisionOption {
  key: string;
  label: string;
  detail: string | null;
  recommended: boolean;
}

const PRIMARY =
  'min-h-touch rounded-control bg-brand px-4 text-sm font-bold text-on-brand disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
const SECONDARY =
  'min-h-touch rounded-control border border-strong px-4 text-sm text-fg disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

/**
 * A question's answer (T-2137): a radio card an option, a note and a
 * reason, then a confirmation that repeats the choice before anything is
 * sent. It posts the console's one answer command (`decision.answer`, through
 * `queueCommand`): the API checks and audits it, and the computer applies it
 * at the next sync. The outcome is said in a live region;
 * once recorded, the form gives way to the recorded state.
 */
export function DecisionForm({
  id,
  labelledBy,
  options,
}: {
  id: string;
  labelledBy: string;
  options: readonly DecisionOption[];
}) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);
  // A refusal closes the confirmation, so the person can change the choice and try again.
  const [state, run, pending] = useActionState(
    async (previous: ConsoleFormState, form: FormData) => {
      const result = await queueCommand(previous, form);
      if (result.error !== null) setConfirming(false);
      return result;
    },
    { error: null, done: null },
  );
  const [choice, setChoice] = useState<string | null>(null);
  const worded = useWordedNow(state);
  const form = useRef<HTMLFormElement>(null);
  const confirmHeading = useRef<HTMLParagraphElement>(null);
  const success = useRef<HTMLDivElement>(null);
  const chosen = options.find((o) => o.key === choice) ?? null;
  const done = state.done !== null && state.error === null;

  useEffect(() => {
    if (confirming) confirmHeading.current?.focus();
  }, [confirming]);
  useEffect(() => {
    if (done) success.current?.focus();
  }, [done]);

  if (done) {
    return (
      <div
        ref={success}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        data-testid="decision-done"
        className="rounded-tile border border-success bg-surface-raised p-3 text-sm text-fg focus-visible:outline-2 focus-visible:outline-focus"
      >
        <p className="font-bold text-success">
          {t(
            <>تصمیم ثبت شد{chosen ? `: ${chosen.label}` : ''}</>,
            <>Decision recorded{chosen ? `: ${chosen.label}` : ''}</>,
          )}
        </p>
        {worded && <p className="mt-1 text-xs text-muted">{state.done}</p>}
      </div>
    );
  }

  const fieldIds = { note: `${id}-note`, reason: `${id}-reason`, reasonHelp: `${id}-reason-help` };
  return (
    <form
      ref={form}
      action={run}
      aria-labelledby={labelledBy}
      className="flex flex-col gap-4"
      data-form={id}
    >
      <input type="hidden" name="kind" value="decision.answer" />
      <input type="hidden" name="target" value={id} />
      <fieldset className="flex flex-col gap-2" disabled={pending}>
        <legend className="mb-2 text-sm text-muted">
          {t('یکی از گزینه‌ها را برگزینید:', 'Choose one of the options:')}
        </legend>
        {options.map((option) => (
          <label
            key={option.key}
            data-option={option.key}
            className="flex cursor-pointer items-start gap-3 rounded-tile border border-default bg-canvas p-3 hover:border-strong has-[:checked]:border-brand has-[:checked]:bg-surface-raised has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus"
          >
            <input
              type="radio"
              name="answer"
              value={option.key}
              required
              checked={choice === option.key}
              onChange={() => {
                setChoice(option.key);
                setConfirming(false);
              }}
              className="mt-1"
            />
            <span className="flex min-w-0 flex-col gap-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-sm leading-6 font-bold text-fg" {...written(option.label)}>
                  {option.label}
                </span>
                {option.recommended && (
                  <span
                    data-recommended="true"
                    className="inline-flex items-center rounded-pill bg-brand px-2 py-0.5 text-xs font-bold text-on-brand"
                  >
                    {t('پیشنهادی', 'Recommended')}
                  </span>
                )}
              </span>
              {option.detail !== null && (
                <span
                  className="text-start text-sm leading-6 text-muted"
                  {...written(option.detail)}
                >
                  {inline(option.detail)}
                </span>
              )}
            </span>
          </label>
        ))}
      </fieldset>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={fieldIds.note} className="text-sm text-fg">
            {t(
              <>
                یادداشت برای اجرا <span className="text-caption">(اختیاری)</span>
              </>,
              <>
                Note for carrying it out <span className="text-caption">(optional)</span>
              </>,
            )}
          </label>
          <textarea
            id={fieldIds.note}
            name="note"
            maxLength={500}
            rows={2}
            disabled={pending}
            className={`${inputClass} py-2 leading-6`}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={fieldIds.reason} className="text-sm text-fg">
            {t('دلیل تصمیم', 'Reason for the decision')}
          </label>
          <input
            id={fieldIds.reason}
            name="reason"
            required
            maxLength={500}
            disabled={pending}
            aria-describedby={fieldIds.reasonHelp}
            className={inputClass}
          />
          <span id={fieldIds.reasonHelp} className="text-xs text-caption">
            {t(
              'در کارنامه‌ی کنسول با نام شما ثبت می‌شود.',
              'Recorded in the Console log under your name.',
            )}
          </span>
        </div>
      </div>

      {confirming && chosen !== null ? (
        <div
          className="flex flex-col gap-3 rounded-tile border border-brand bg-surface-raised p-3"
          data-testid="decision-confirm"
        >
          <p ref={confirmHeading} tabIndex={-1} className="text-sm font-bold text-fg">
            {t('این تصمیم ثبت شود؟', 'Record this decision?')}
          </p>
          <p className="text-sm text-fg" {...written(chosen.label)}>
            {chosen.label}
          </p>
          <p className="text-xs text-muted">
            {t(
              'با نام شما و دلیلتان در کارنامه ثبت می‌شود و رایانه آن را در هم‌گام‌سازی بعدی به جلسه‌ی مهندسی می‌سپارد.',
              'It is recorded in the log with your name and reason, and the computer hands it to the engineering session at its next sync.',
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={pending} className={PRIMARY}>
              {pending ? t('در حال ثبت…', 'Recording…') : t('بله، ثبت شود', 'Yes, record it')}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => setConfirming(false)}
              className={SECONDARY}
            >
              {t('بازگشت', 'Back')}
            </button>
          </div>
        </div>
      ) : (
        <div>
          <button
            type="button"
            className={PRIMARY}
            onClick={() => {
              // The browser's own checks first (a choice, a reason), then the confirmation.
              if (form.current?.reportValidity() === false) return;
              setConfirming(true);
            }}
          >
            {t('ثبت تصمیم', 'Record decision')}
          </button>
        </div>
      )}

      <p role="status" aria-live="polite" className="text-sm">
        {worded && state.error !== null && <span className="text-danger">{state.error}</span>}
      </p>
    </form>
  );
}
