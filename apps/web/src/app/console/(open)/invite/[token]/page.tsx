import type { Metadata } from 'next';
import { acceptInvitation } from '@/lib/console-actions';
import { consoleInvitation } from '@/lib/console-api';
import { ConsoleForm } from '../../../console-form';
import { inputClass } from '../../../ui';
import { consoleT } from '@/lib/console-t-server';
import { Own } from '../../../own';
import { LangSwitch } from '../../../lang-switch';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  // `no-referrer` makes a browser name no origin with a form it posts itself, and
  // Next refuses such a form: before the page's script had loaded, nothing here
  // worked (T-2322). The address, a key, still reaches no other site.
  return { title: t('دعوت', 'Invitation'), referrer: 'same-origin' };
}
export const dynamic = 'force-dynamic';

/** Opening a console account from a one-time invitation (T-1696, D-340). */
export default async function ConsoleInvitationPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const t = await consoleT();
  const { token } = await params;
  const invitation = await consoleInvitation(token);
  return (
    <main className="page-frame flex min-h-dvh items-center justify-center py-10">
      <div className="w-full max-w-sm rounded-card border border-default bg-surface p-6">
        {!invitation.ok ? (
          <>
            <h1 className="text-lg font-bold">
              {t('این دعوت دیگر باز نیست', 'This invitation is no longer open')}
            </h1>
            <p className="mt-2 text-sm text-muted">
              {t(
                'یا استفاده شده یا وقتش گذشته است. دعوت تازه بخواهید.',
                'It has been used or has expired. Ask for a new one.',
              )}
            </p>
          </>
        ) : (
          <>
            <h1 className="text-lg font-bold">
              {t(
                <>
                  ساخت حساب کنسول برای <Own>{invitation.data.display_name}</Own>
                </>,
                <>
                  Create a console account for <Own>{invitation.data.display_name}</Own>
                </>,
              )}
            </h1>
            <p className="mt-1 mb-5 text-sm text-muted">
              {t(
                <>این لینک یک‌بار مصرف است و تا {t.when(invitation.data.expires_at)} باز است.</>,
                <>This link works once and is open until {t.when(invitation.data.expires_at)}.</>,
              )}
            </p>
            <ConsoleForm
              action={acceptInvitation}
              submit={t('ساخت حساب و ورود', 'Create account and sign in')}
            >
              <input type="hidden" name="token" value={token} />
              <label className="flex flex-col gap-1 text-sm">
                {t(
                  'نام کاربری (۳ تا ۳۲ حرف کوچک انگلیسی، رقم، نقطه، خط تیره)',
                  'Username (3 to 32 lowercase English letters, digits, dot, hyphen)',
                )}
                <input
                  name="username"
                  autoComplete="username"
                  required
                  dir="ltr"
                  pattern="[a-z0-9][a-z0-9_.\-]{2,31}"
                  className={inputClass}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                {t('رمز (دست‌کم ۱۰ نویسه)', 'Password (at least 10 characters)')}
                <input
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={10}
                  required
                  dir="ltr"
                  className={inputClass}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                {t('تکرار رمز', 'Repeat password')}
                <input
                  name="confirm"
                  type="password"
                  autoComplete="new-password"
                  minLength={10}
                  required
                  dir="ltr"
                  className={inputClass}
                />
              </label>
            </ConsoleForm>
          </>
        )}
        <div className="mt-5 flex justify-center border-t border-default pt-4">
          <LangSwitch />
        </div>
      </div>
    </main>
  );
}
