import type { Metadata } from 'next';
import { consoleSite } from '@/lib/console-api';
import { siteContactEmail } from '@/lib/feedback';
import { offeredLocales } from '@/lib/language-picker';
import { consoleT } from '@/lib/console-t-server';
import { siteUrl } from '@/lib/seo';
import { isSiteNoindex } from '@/lib/site-noindex';
import { SiteSettings } from '../../site-settings';
import { SITE_TITLE } from '../../site-words';
import { Card, PageTitle } from '../../ui';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await consoleT())(SITE_TITLE) };
}

/**
 * The site's settings (T-2306, D-590): what is changed at once, and what only
 * the server sets, in one word each. Two of the latter are read here, because
 * this app is what they are for; whether a mailbox is set is all that is said
 * of it.
 */
export default async function ConsoleSettingsPage() {
  const t = await consoleT();
  const result = await consoleSite(t.lang);
  return (
    <>
      <PageTitle
        note={t(
          'هر تغییر اینجا برای همه‌ی خواننده‌های سایت است و با نام شما و دلیلش ثبت می‌شود.',
          'Every change here is for all readers of the site and is recorded under your name with its reason.',
        )}
      >
        {t(SITE_TITLE)}
      </PageTitle>
      {result.ok ? (
        <SiteSettings
          data={result.data}
          web={{ noindex: isSiteNoindex(), contact: siteContactEmail() !== null }}
          ready={offeredLocales()}
          site={siteUrl()}
          now={new Date()}
        />
      ) : (
        <Card>
          <p role="alert" className="text-sm text-danger">
            {t(
              'تنظیم‌های سایت اکنون خوانده نمی‌شود؛ کمی بعد صفحه را دوباره باز کنید. چیزی در سایت عوض نشده است.',
              'The site’s settings cannot be read now; open the page again shortly. Nothing on the site has changed.',
            )}
          </p>
        </Card>
      )}
    </>
  );
}
