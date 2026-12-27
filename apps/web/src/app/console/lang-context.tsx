'use client';

import { createContext, useContext, type ReactNode } from 'react';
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
