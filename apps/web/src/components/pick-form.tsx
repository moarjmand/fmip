'use client';

import { type ReactNode, useActionState, useEffect, useId, useRef } from 'react';
import type { ActionState } from '@/lib/auth-actions';
import { FormStatus } from '@/components/ui/notice';

/** The controls an API field names: the exact score is two goal boxes (T-2032). */
export function controlNames(field: string): string[] {
  return field === 'score' ? ['score_home', 'score_away'] : [field];
}

/** What tying a control to its error needs of an element, so a test can hand it a stand-in. */
export interface Describable {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/** Marks a control refused and names its error in `aria-describedby`, keeping what it named before. */
export function tie(control: Describable, errorId: string): void {
  const ids = (control.getAttribute('aria-describedby') ?? '').split(' ').filter((id) => id !== '');
  if (!ids.includes(errorId)) ids.push(errorId);
  control.setAttribute('aria-describedby', ids.join(' '));
  control.setAttribute('aria-invalid', 'true');
}

/** Undoes `tie` for every error id of this form (those starting with `prefix`). */
export function untie(control: Describable, prefix: string): void {
  const ids = (control.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter((id) => id !== '' && !id.startsWith(prefix));
  if (ids.length === 0) control.removeAttribute('aria-describedby');
  else control.setAttribute('aria-describedby', ids.join(' '));
  control.removeAttribute('aria-invalid');
}

/**
 * The only client code of the pick control (T-1738, D-359): a `<form>` bound
 * to the prediction's server action, and what the action answered. Every
 * control inside is the server's markup, handed in as `children`; the saved
 * state itself is not kept here -- the action revalidates the page and the
 * server draws the control again from the stored pick.
 *
 * While the action runs the form is `aria-busy`, and the caller's classes dim
 * it and stop a second tap; nothing is `disabled`, so the pressed button
 * keeps the keyboard's focus. Without JavaScript the form posts and the page
 * comes back with the same answer (React's own progressive enhancement).
 *
 * A refused field's error is tied to its control (T-2032, des-2026-12-06-02):
 * the controls are the server's markup, so after each answer the form marks
 * the refused ones `aria-invalid` and names the error in their
 * `aria-describedby`, and clears both from the ones the next answer accepts.
 */
export function PickForm({
  action,
  className,
  testId,
  children,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  className?: string;
  testId?: string;
  children: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const formRef = useRef<HTMLFormElement>(null);
  const prefix = `pick-error${useId().replace(/[^\w-]/g, '')}-`;
  const refused = state !== null && !state.ok ? (state.fields ?? {}) : {};

  useEffect(() => {
    const form = formRef.current;
    if (form === null) return;
    const controls = (name: string) =>
      [...form.querySelectorAll<HTMLElement>(`[name="${name}"]`)].filter(
        (control) => control.getAttribute('type') !== 'hidden',
      );
    for (const control of form.querySelectorAll<HTMLElement>(`[aria-describedby*="${prefix}"]`)) {
      untie(control, prefix);
    }
    const fields = state !== null && !state.ok ? (state.fields ?? {}) : {};
    for (const field of Object.keys(fields)) {
      for (const name of controlNames(field)) {
        for (const control of controls(name)) tie(control, `${prefix}${field}`);
      }
    }
  }, [state, prefix]);

  return (
    <form
      ref={formRef}
      action={formAction}
      aria-busy={pending ? true : undefined}
      className={className}
      data-testid={testId}
    >
      {children}
      {/* A refusal is shown; a success is only announced, because the page
          the action revalidated already says "Saved" in the server's markup. */}
      {state !== null && state.message !== undefined && (
        <FormStatus
          ok={state.ok}
          className={state.ok ? 'sr-only' : undefined}
          data-testid="pick-state"
        >
          {state.message}
        </FormStatus>
      )}
      {/* The API's own word on each refused field (a score that disagrees
          with the outcome, a fourth reason), in the order it gave them. */}
      {Object.entries(refused).map(([name, text]) => (
        <FormStatus key={name} id={`${prefix}${name}`} ok={false} data-field={name}>
          {text}
        </FormStatus>
      ))}
    </form>
  );
}
