'use client';

import {
  type ComponentProps,
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useState,
} from 'react';
import type { ConsoleFormState } from '@/lib/console-actions';
import { ConsoleForm } from './console-form';
import { useWordedNow } from './lang-context';

/**
 * What a form did, said after the form itself is gone (T-2336): deleting the
 * counts, taking a mark back and ending an experiment each remove the form
 * that was sent, and its answer with it. `SaidHere` stays, and says it: one
 * line for the forms inside it, so that only the last act is on the screen.
 * As in any console form, a change of language takes it away (T-2322).
 */
const Say = createContext<(words: string) => void>(() => undefined);

export function SaidHere({ children, className }: { children: ReactNode; className?: string }) {
  const [last, setLast] = useState({ words: '' });
  const say = useCallback((words: string) => setLast({ words }), []);
  const worded = useWordedNow(last);
  return (
    <Say.Provider value={say}>
      <div className={className}>
        {children}
        <p role="status" aria-live="polite" className="text-sm text-success">
          {worded && last.words}
        </p>
      </div>
    </Say.Provider>
  );
}

type Action = ComponentProps<typeof ConsoleForm>['action'];

/** The same action, its success given to `say`; what it says of a refusal stays with the form. */
export const saidBy =
  (action: Action, say: (words: string) => void): Action =>
  async (before: ConsoleFormState, form: FormData) => {
    say('');
    const after = await action(before, form);
    if (after.done === null) return after;
    say(after.done);
    // Done, and said elsewhere: `ConsoleForm` still empties what was typed, so
    // that the reason of one act never stands in the form of the next.
    return { error: null, done: '' };
  };

/** A `ConsoleForm` whose success may remove it; it stands inside a `SaidHere`. */
export function LastingForm({ action, ...rest }: ComponentProps<typeof ConsoleForm>) {
  const say = useContext(Say);
  return <ConsoleForm {...rest} action={saidBy(action, say)} />;
}
