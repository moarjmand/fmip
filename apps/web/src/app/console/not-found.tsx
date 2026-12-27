import { ConsoleLink as Link } from '@/app/console/console-link';
import { consoleT } from '@/lib/console-t-server';

/**
 * A console page that is not there (T-1725, D-352): an agent the snapshot
 * does not have, or a path the console does not know. In the console's own
 * words, inside its own root layout, instead of the framework's page.
 */
export default async function ConsoleNotFound() {
  const t = await consoleT();
  return (
    <main className="page-frame flex min-h-dvh items-center justify-center py-10">
      <div className="w-full max-w-sm rounded-card border border-default bg-surface p-6">
        <h1 className="text-lg font-bold">
          {t('این صفحه در کنسول نیست', 'This page is not in the console')}
        </h1>
        <p className="mt-2 text-sm text-muted">
          {t(
            'شاید نشانی اشتباه است، یا عاملی با این نام هنوز در داده‌ی رسیده از رایانه نیست.',
            'The address may be wrong, or no agent of this name is in the data from the computer yet.',
          )}
        </p>
        <Link href="/" className="mt-4 inline-block text-sm text-accent">
          {t('بازگشت به نمای کلی', 'Back to the overview')}
        </Link>
      </div>
    </main>
  );
}
