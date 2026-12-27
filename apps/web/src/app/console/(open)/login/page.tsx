import type { Metadata } from 'next';
import { signIn } from '@/lib/console-actions';
import { consoleT } from '@/lib/console-t-server';
import { ConsoleForm } from '../../console-form';
import { LangSwitch } from '../../lang-switch';
import { inputClass } from '../../ui';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await consoleT())('ورود', 'Sign in') };
}

/** Signing in to the console (T-1696, D-340): the console's own name and password. */
export default async function ConsoleSignInPage() {
  const t = await consoleT();
  return (
    <main className="page-frame flex min-h-dvh items-center justify-center py-10">
      <div className="w-full max-w-sm rounded-card border border-default bg-surface p-6">
        <h1 className="text-lg font-bold">
          {t('ورود به کنسول عامل‌ها', 'Sign in to the agents console')}
        </h1>
        <p className="mt-1 mb-5 text-sm text-muted">
          {t(
            'حساب کنسول جدا از حساب سایت است.',
            'A console account is separate from a site account.',
          )}
        </p>
        <ConsoleForm action={signIn} submit={t('ورود', 'Sign in')}>
          <label className="flex flex-col gap-1 text-sm">
            {t('نام کاربری', 'Username')}
            <input
              name="username"
              autoComplete="username"
              required
              dir="ltr"
              className={inputClass}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {t('رمز', 'Password')}
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
              dir="ltr"
              className={inputClass}
            />
          </label>
        </ConsoleForm>
        <div className="mt-5 flex justify-center border-t border-default pt-4">
          <LangSwitch />
        </div>
      </div>
    </main>
  );
}
