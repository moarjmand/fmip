'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { consoleBase } from './console-base';
import { CONSOLE_LANG_COOKIE, CONSOLE_LANG_MAX_AGE, consoleLangOf } from './console-lang';

/**
 * The console's language for this browser (T-2299, D-584): a choice of
 * display, so it needs no session and no audit. Next draws the page again with
 * the action's answer, `<html lang dir>` included.
 */
export async function setConsoleLang(form: FormData): Promise<void> {
  (await cookies()).set({
    name: CONSOLE_LANG_COOKIE,
    value: consoleLangOf(form.get('lang')),
    httpOnly: true,
    // Not strict: a page opened from a link in a mail is in the language too.
    sameSite: 'lax',
    path: (await consoleBase()) || '/',
    maxAge: CONSOLE_LANG_MAX_AGE,
    secure: process.env.NODE_ENV === 'production',
  });
  revalidatePath('/console', 'layout');
}
