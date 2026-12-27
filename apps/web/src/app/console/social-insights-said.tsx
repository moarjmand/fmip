'use client';

import { type ComponentProps, type ReactNode, createContext, useContext, useState } from 'react';
import type { ConsoleFormState } from '@/lib/console-actions';
import { ConsoleForm } from './console-form';

/**
 * What a form did, said after the form itself is gone (T-2336): deleting the
 * counts, taking a mark back and ending an experiment each remove the form
 * that was sent, and its answer with it. `SaidHere` stays, and says it.
 */
const Say = createContext<(words: string) => void>(() => undefined);

export function SaidHere({ children, className }: { children: ReactNode; className?: string }) {
  const [words, say] = useState('');
  return (
    <Say.Provider value={say}>
      <div className={className}>
        {children}
        <p role="status" aria-live="polite" className="text-sm text-success empty:hidden">
          {words}
        </p>
      </div>
    </Say.Provider>
  );
}

/** A `ConsoleForm` that its own success removes; it stands inside a `SaidHere`. */
export function LastingForm({ action, ...rest }: ComponentProps<typeof ConsoleForm>) {
  const say = useContext(Say);
  return (
    <ConsoleForm
      {...rest}
      action={async (before: ConsoleFormState, form: FormData) => {
        say('');
        const after = await action(before, form);
        if (after.done === null) return after;
        say(after.done);
        return { error: null, done: null };
      }}
    />
  );
}
