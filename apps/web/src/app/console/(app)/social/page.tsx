import type { Metadata } from 'next';
import { consoleSocial } from '@/lib/console-api';
import { consoleBase } from '@/lib/console-base';
import { SocialTab, socialTabOf } from '../../social';
import { usageRange } from '../../social-usage';
import { Card, PageTitle } from '../../ui';
import { consoleT } from '@/lib/console-t-server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('شبکه‌های اجتماعی', 'Social media') };
}

/**
 * «شبکه‌های اجتماعی» (T-1836, D-427): the social posts' queue and controls,
 * one read of `GET /console/social`. When the API cannot be read, the page
 * says so rather than drawing an empty queue that looks real (rule 3).
 */
export default async function ConsoleSocialPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await consoleT();
  const query = await searchParams;
  const one = (key: string): string | undefined => {
    const value = query[key];
    return typeof value === 'string' ? value : undefined;
  };
  const result = await consoleSocial();
  if (!result.ok) {
    return (
      <>
        <PageTitle>{t('شبکه‌های اجتماعی', 'Social media')}</PageTitle>
        <Card>
          <p role="alert" className="text-sm text-danger">
            {t(
              'وضعیت پست‌ها اکنون خوانده نمی‌شود؛ کمی بعد صفحه را دوباره باز کنید.',
              'The posts’ status cannot be read right now; open the page again a little later.',
            )}
          </p>
        </Card>
      </>
    );
  }
  // T-2147: one tab at a time (`?tab=`), the usage range by `?range=`.
  return (
    <SocialTab
      view={result.data}
      base={await consoleBase()}
      tab={socialTabOf(one('tab'))}
      range={usageRange(one('range'))}
      item={one('item')}
      show={one('show')}
    />
  );
}
