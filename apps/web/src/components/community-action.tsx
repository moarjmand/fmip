'use client';

import { type ReactNode, useActionState, useEffect, useId, useRef } from 'react';
import type { ActionState } from '@/lib/auth-actions';
import { Button, FormStatus } from '@/components/ui';
import { type Describable, tie, untie } from '@/components/pick-form';

type BoundAction = (state: ActionState, formData: FormData) => Promise<ActionState>;

/** A control as `markRefusal` needs it: `tie`'s attributes and the focus. */
export type Refusable = Describable & { focus(): void };

/** What `markRefusal` needs of a form, so a test can hand it a stand-in. */
export interface RefusalForm {
  querySelector(selectors: string): Refusable | null;
  querySelectorAll(selectors: string): Iterable<Refusable>;
}

/**
 * After an answer (T-2051, des-2026-12-07-03): clears this form's earlier
 * marks, and on a refusal ties the named control to the refusal (its id is
 * `prefix` + `field`) and moves the focus to it, so a screen reader hears the
 * field, its label and the refusal together.
 */
export function markRefusal(
  form: RefusalForm | null,
  prefix: string,
  field: string,
  refused: boolean,
): void {
  if (form === null) return;
  for (const control of form.querySelectorAll(`[aria-describedby*="${prefix}"]`)) {
    untie(control, prefix);
  }
  if (!refused) return;
  const control = form.querySelector(`[name="${field}"]:not([type="hidden"])`);
  if (control === null) return;
  tie(control, `${prefix}${field}`);
  control.focus();
}

/**
 * One control, its own form, and whatever the API said about it (T-1308).
 *
 * The client half of the community surfaces' controls -- friends, groups,
 * conversations. A form each rather than one form with several submit
 * buttons, so each control works on its own without JavaScript and a failure
 * is shown beside the thing that failed.
 *
 * Every word arrives as a prop, already resolved on the server by whoever
 * renders this (`Translated`), because the catalogues never reach a client
 * bundle (T-1040). What the API says comes back in `state.message` and is
 * shown as it came.
 *
 * `result="failure-inline"` is for the small inline controls (a pin, a
 * follow): a success needs no sentence there, the page re-renders with it.
 *
 * `field` names the control a refusal is about (a composer's `body`): after a
 * refused answer that control is marked `aria-invalid`, names the refusal in
 * its `aria-describedby` and takes the focus, as `PickForm` does (T-2051,
 * des-2026-12-07-03); the next answer clears both.
 */
export function CommunityAction({
  action,
  submit,
  working,
  done,
  testId,
  resultTestId,
  formTestId,
  variant,
  size,
  pressed,
  buttonClassName,
  formClassName = 'flex flex-col gap-1',
  result = 'block',
  inlineClassName,
  beside,
  field,
  children,
}: {
  action: BoundAction;
  submit: ReactNode;
  /** Shown on the button while the action runs; omitted, the label stays. */
  working?: ReactNode;
  /** Said on a success the API sent no sentence for. */
  done?: ReactNode;
  testId: string;
  resultTestId?: string;
  formTestId?: string;
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'xs' | 'sm' | 'md';
  pressed?: boolean;
  buttonClassName?: string;
  formClassName?: string;
  result?: 'block' | 'failure-inline';
  inlineClassName?: string;
  /** Shown on the button's row, after it (T-2039: the composers' rules link). */
  beside?: ReactNode;
  /** The name of the control a refusal is about, tied to it (T-2051). */
  field?: string;
  /** The fields, above the button. */
  children?: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const formRef = useRef<HTMLFormElement>(null);
  const prefix = `action-error${useId().replace(/[^\w-]/g, '')}-`;
  const refused = state !== null && !state.ok;
  const errorId = field !== undefined && refused ? `${prefix}${field}` : undefined;

  useEffect(() => {
    if (field !== undefined) markRefusal(formRef.current, prefix, field, refused);
  }, [state, prefix, field, refused]);

  const button = (
    <Button
      type="submit"
      variant={variant}
      size={size}
      pending={pending}
      pendingLabel={working}
      aria-pressed={pressed}
      data-testid={testId}
      // Alone it keeps its own width at the start of the form; on a row with
      // `beside` the row centres it with what sits beside it.
      className={buttonClassName ?? (beside === undefined ? 'self-start' : undefined)}
    >
      {submit}
    </Button>
  );

  return (
    <form ref={formRef} action={formAction} className={formClassName} data-testid={formTestId}>
      {children}
      {beside === undefined ? (
        button
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {button}
          {beside}
        </div>
      )}
      {state !== null &&
        (result === 'block' ? (
          <FormStatus ok={state.ok} id={errorId} data-testid={resultTestId ?? `${testId}-result`}>
            {state.ok ? (state.message ?? done) : state.message}
          </FormStatus>
        ) : (
          !state.ok && (
            <FormStatus ok={false} as="span" size="xs" id={errorId} className={inlineClassName}>
              {' '}
              {state.message}
            </FormStatus>
          )
        ))}
    </form>
  );
}

/**
 * A small pill of a control -- a reaction -- as a form of its own: pressed or
 * not, with a refusal said beside it and a success left to the re-render.
 */
export function CommunityChip({
  action,
  pressed,
  className,
  testId,
  children,
}: {
  action: BoundAction;
  pressed: boolean;
  className: string;
  testId: string;
  children: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, null);

  return (
    <form action={formAction} className="inline">
      <button
        type="submit"
        disabled={pending}
        aria-pressed={pressed}
        className={className}
        data-testid={testId}
      >
        {children}
      </button>
      {state !== null && !state.ok && (
        <FormStatus ok={false} as="span" size="xs">
          {' '}
          {state.message}
        </FormStatus>
      )}
    </form>
  );
}
