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
 * (T-2322). The server words an answer once, so after the language button it is
 * taken away, not left in the other language; what was typed stays.
 */
export function useWordedNow(answer: object): boolean {
  const lang = useContext(Lang);
  const [given, setGiven] = useState({ answer, lang });
  if (given.answer !== answer) setGiven({ answer, lang });
  return given.answer !== answer || given.lang === lang;
}
