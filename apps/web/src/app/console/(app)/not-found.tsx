import { ConsoleLink as Link } from '@/app/console/console-link';
import { Card, PageTitle } from '../ui';

/** A page that is not in the console, inside its frame (T-2206): the menu stays, so the way back is there. */
export default function ConsolePageNotFound() {
  return (
    <>
      <PageTitle>این صفحه در کنسول نیست</PageTitle>
      <Card>
        <p className="text-sm text-muted">
          شاید نشانی اشتباه است، یا آنچه می‌خواهید هنوز در داده‌ی رسیده از رایانه نیست.
        </p>
        <Link
          href="/"
          className="mt-2 inline-flex min-h-touch items-center text-sm text-accent underline underline-offset-4"
        >
          بازگشت به نمای کلی
        </Link>
      </Card>
    </>
  );
}
