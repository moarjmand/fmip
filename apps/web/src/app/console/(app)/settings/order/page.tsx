import type { Metadata } from 'next';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { consoleSite, consoleSiteOrder } from '@/lib/console-api';
import { consoleT } from '@/lib/console-t-server';
import { plural } from '@/lib/console-lang';
import { LINK } from '../../../form-styles';
import { OrderEditor } from '../../../site-order';
import { Mark } from '../../../site-mark';
import { SITE_ACTING_WORDS, SITE_PATH, SITE_TITLE } from '../../../site-words';
import { Card, PageTitle } from '../../../ui';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await consoleT())(TITLE) };
}

const TITLE = { fa: 'ترتیب رقابت‌ها', en: 'Competition order' };

type Props = { searchParams: Promise<{ for?: string | string[] }> };

const ORDERS = [
  {
    of: null,
    href: `${SITE_PATH}/order`,
    words: { fa: 'پیش‌فرض (فارسی و زبان‌های دیگر)', en: 'Default (Persian and other languages)' },
  },
  {
    of: 'en',
    href: `${SITE_PATH}/order?for=en`,
    words: { fa: 'سایت انگلیسی', en: 'English site' },
  },
] as const;

/**
 * The competitions' order (T-2307, D-590): the default one, and English's own.
 * Who may change it comes from the settings' answer; when that is not known
 * the page only reads.
 */
export default async function ConsoleOrderPage({ searchParams }: Props) {
  const t = await consoleT();
  const of = (await searchParams).for === 'en' ? 'en' : null;
  const [result, site] = await Promise.all([consoleSiteOrder(of, t.lang), consoleSite(t.lang)]);
  const acting = site.ok ? site.data.acting : null;
  return (
    <>
      <Link href={SITE_PATH} className={`${LINK} self-start`}>
        {t(SITE_TITLE)}
      </Link>
      <PageTitle
        note={t(
          'رقابت‌های جای‌دار اول می‌آیند و بقیه بعد از آن‌ها، به ترتیب کشور و نام؛ در صفحه‌ی بازی‌ها، صفحه‌ی اول و فهرست‌ها.',
          'Competitions with a place come first and the rest after them, by country and name; on the matches page, the home page and the lists.',
        )}
      >
        {t(TITLE)}
      </PageTitle>
      <nav aria-label={t('کدام ترتیب', 'Which order')}>
        <ul className="flex flex-wrap gap-2">
          {ORDERS.map((order) => (
            <li key={order.href}>
              <Link
                href={order.href}
                aria-current={order.of === of ? 'page' : undefined}
                className="inline-flex min-h-touch items-center rounded-control border border-strong px-4 text-sm text-fg aria-[current=page]:border-brand aria-[current=page]:font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                {t(order.words)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {acting !== 'ready' && (
        <p className="rounded-card border border-warning bg-surface p-4 text-sm text-fg">
          {acting === null
            ? t(
                'خوانده نشد که شما می‌توانید ترتیب را عوض کنید یا نه؛ تا آن وقت صفحه فقط خواندنی است.',
                'Whether you may change the order could not be read; until then the page can only be read.',
              )
            : t(SITE_ACTING_WORDS[acting])}
        </p>
      )}
      {result.ok ? (
        <>
          <p className="text-xs text-muted">
            {result.data.last === null ? (
              t(
                'هنوز تغییری در این ترتیب ثبت نشده است.',
                'No change of this order has been recorded yet.',
              )
            ) : (
              <Mark mark={result.data.last} lead={t('آخرین تغییر', 'Last change')}>
                {result.data.last.count > 1 &&
                  t.comma +
                    t(
                      `${t.n(result.data.last.count)} رقابت`,
                      plural(result.data.last.count, 'competition'),
                    )}
              </Mark>
            )}
          </p>
          <OrderEditor key={of ?? 'default'} data={result.data} may={acting === 'ready'} />
        </>
      ) : (
        <Card>
          <p role="alert" className="text-sm text-danger">
            {t(
              'ترتیب رقابت‌ها اکنون خوانده نمی‌شود؛ کمی بعد صفحه را دوباره باز کنید.',
              'The competitions’ order cannot be read now; open the page again shortly.',
            )}
          </p>
        </Card>
      )}
    </>
  );
}
