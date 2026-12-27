'use client';

import { type ReactNode, startTransition, useActionState, useEffect, useRef } from 'react';
import type { ConsoleFormState } from '@/lib/console-actions';
import { useWordedNow } from './lang-context';

const PRIMARY =
  'min-h-touch rounded-control bg-brand px-4 text-sm font-bold text-on-brand disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

/** One of several submit buttons, sent as `name=value` with the form (T-1728). */
export interface ConsoleFormButton {
  name: string;
  value: string;
  label: string;
  className?: string;
}

/** A form's `reset`, but a list keeps its choice: a reset would show the one it opened with. */
function emptied(form: HTMLFormElement) {
  const lists = [...form.querySelectorAll('select')].map((list) => [list, list.value] as const);
  form.reset();
  for (const [list, value] of lists) list.value = value;
}

/**
 * A console form whose action answers with what happened (D-340): the
 * outcome is said under the button, in a live region, and the button waits
 * while the action runs. `buttons` puts several submit buttons in place of
 * the one (a decision's three answers); `submitClassName` restyles the one.
 *
 * React empties a form after its action, whatever the answer. Here a refused
 * form keeps what was written, and an accepted one is emptied while its lists
 * keep the choice that was just saved (T-2277).
 */
export function ConsoleForm({
  action,
  submit,
  children,
  className = 'flex flex-col gap-3',
  buttons,
  submitClassName = PRIMARY,
}: {
  action: (state: ConsoleFormState, form: FormData) => Promise<ConsoleFormState>;
  submit: string;
  children?: ReactNode;
  className?: string;
  buttons?: ConsoleFormButton[];
  submitClassName?: string;
}) {
  const [state, run, pending] = useActionState(action, { error: null, done: null });
  const worded = useWordedNow(state);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.done !== null && form.current !== null) emptied(form.current);
  }, [state]);
  return (
    <form
      ref={form}
      action={run}
      onSubmit={(event) => {
        event.preventDefault();
        const sent = new FormData(
          event.currentTarget,
          (event.nativeEvent as SubmitEvent).submitter,
        );
        startTransition(() => run(sent));
      }}
      className={className}
    >
      {children}
      <div className="flex flex-wrap items-center gap-2">
        {buttons === undefined ? (
          <button type="submit" disabled={pending} className={submitClassName}>
            {pending ? '…' : submit}
          </button>
        ) : (
          buttons.map((button) => (
            <button
              key={button.value}
              type="submit"
              name={button.name}
              value={button.value}
              disabled={pending}
              className={button.className ?? PRIMARY}
            >
              {button.label}
            </button>
          ))
        )}
        <p role="status" aria-live="polite" className="text-sm">
          {worded && state.error !== null && <span className="text-danger">{state.error}</span>}
          {worded && state.done !== null && <span className="text-success">{state.done}</span>}
        </p>
      </div>
    </form>
  );
}
