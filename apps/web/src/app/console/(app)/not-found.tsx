import { ConsoleLink as Link } from '@/app/console/console-link';
import { consoleT } from '@/lib/console-t-server';
import { Card, PageTitle } from '../ui';

/** A page that is not in the console, inside its frame (T-2206): the menu stays, so the way back is there. */
export default async function ConsolePageNotFound() {
  const t = await consoleT();
  return (
    <>
      <PageTitle>{t('این صفحه در کنسول نیست', 'This page is not in the console')}</PageTitle>
      <Card>
        <p className="text-sm text-muted">
          {t(
            'شاید نشانی اشتباه است، یا آنچه می‌خواهید هنوز در داده‌ی رسیده از رایانه نیست.',
            'The address may be wrong, or what you want is not in the data from the computer yet.',
          )}
        </p>
        <Link
          href="/"
          className="mt-2 inline-flex min-h-touch items-center text-sm text-accent underline underline-offset-4"
        >
          {t('بازگشت به نمای کلی', 'Back to the overview')}
        </Link>
      </Card>
    </>
  );
}
