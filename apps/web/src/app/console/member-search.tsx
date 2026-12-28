'use client';

import { useActionState } from 'react';
import { type ConsoleFormState, searchMembers } from '@/lib/console-actions';
import { useT } from '#console-t';
import { useWordedNow } from './lang-context';

/**
 * The members' search (T-2288): one box for a name or a whole e-mail address.
 * It is posted, never put in the page's address by the browser, so that an
 * e-mail address reaches no URL and no log.
 */
export function MemberSearch({ query }: { query: string }) {
  const t = useT();
  const [state, run, pending] = useActionState<ConsoleFormState, FormData>(searchMembers, {
    error: null,
    done: null,
  });
  const worded = useWordedNow(state);
  return (
    <form action={run} role="search" className="flex flex-col gap-1.5">
      <div className="flex items-end gap-2">
        <label className="min-w-0 flex-1 md:max-w-md">
          <span className="mb-1 block text-xs text-muted">
            {t('نام، نام کاربری یا ایمیل کامل', 'Name, username or full e-mail')}
          </span>
          <input
            key={query}
            type="search"
            name="q"
            defaultValue={query}
            maxLength={254}
            dir="auto"
            autoComplete="off"
            spellCheck={false}
            aria-describedby="member-search-said"
            className="min-h-touch w-full rounded-control border border-strong bg-canvas px-3 text-sm text-fg focus:outline-2 focus:outline-focus"
          />
        </label>
        <button
          type="submit"
          disabled={pending}
          className="min-h-touch rounded-control border border-strong px-4 text-sm font-bold text-fg hover:bg-surface-raised disabled:opacity-60"
        >
          {t('جست‌وجو', 'Search')}
        </button>
      </div>
      <p id="member-search-said" role="status" className="text-sm text-danger empty:hidden">
        {worded && state.error}
      </p>
    </form>
  );
}
