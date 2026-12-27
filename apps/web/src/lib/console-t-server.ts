// Server-side only, like console-api.ts: `next/headers` has no client build.
import { cookies } from 'next/headers';
import { cache, use } from 'react';
import {
  CONSOLE_LANG_COOKIE,
  CONSOLE_T,
  consoleLangOf,
  type ConsoleLang,
  type ConsoleT,
} from './console-lang';

/** The language this browser asked for (T-2299), read once a request. */
export const consoleLang = cache(async (): Promise<ConsoleLang> =>
  consoleLangOf((await cookies()).get(CONSOLE_LANG_COOKIE)?.value),
);

/** The translator for a page, a layout, an action: whatever is `async`. */
export const consoleT = async (): Promise<ConsoleT> => CONSOLE_T[await consoleLang()];

/**
 * The same for a server component that is not `async`: `#console-t` is this
 * file on the server and `lang-context.tsx` in the browser, so a component both
 * of them draw (`ui.tsx`) asks in one way.
 */
export const useT = (): ConsoleT => CONSOLE_T[use(consoleLang())];
