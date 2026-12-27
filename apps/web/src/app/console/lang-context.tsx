'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { CONSOLE_T, type ConsoleLang, type ConsoleT } from '@/lib/console-lang';

/** The page's language for its client components (T-2299); the root layout provides it. */
const Lang = createContext<ConsoleLang>('fa');

export const ConsoleLangProvider = ({
  lang,
  children,
}: {
  lang: ConsoleLang;
  children: ReactNode;
}) => <Lang.Provider value={lang}>{children}</Lang.Provider>;

export const useT = (): ConsoleT => CONSOLE_T[useContext(Lang)];

/**
 * Whether a form's last answer was worded in the language the page has now
 * (T-2322). An answer is worded once, so after the language button it is taken
 * away, not left in the other language, and it does not come back with the
 * first one: it was read. What was typed stays.
 */
export function useWordedNow(answer: unknown): boolean {
  const lang = useContext(Lang);
  const [given, setGiven] = useState<{ answer: unknown; lang: ConsoleLang | null }>({
    answer,
    lang,
  });
  const fresh = given.answer !== answer;
  if (fresh) setGiven({ answer, lang });
  else if (given.lang !== null && given.lang !== lang) setGiven({ answer, lang: null });
  return fresh || given.lang === lang;
}
