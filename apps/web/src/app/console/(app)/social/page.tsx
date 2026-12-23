import type { Metadata } from 'next';
import { consoleSocial } from '@/lib/console-api';
import { consoleBase } from '@/lib/console-base';
import { SocialTab, socialTabOf } from '../../social';
import { usageRange } from '../../social-usage';
import { Card, PageTitle } from '../../ui';

export const metadata: Metadata = { title: 'شبکه‌های اجتماعی' };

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
  const query = await searchParams;
  const one = (key: string): string | undefined => {
    const value = query[key];
    return typeof value === 'string' ? value : undefined;
  };
  const result = await consoleSocial();
  if (!result.ok) {
    return (
      <>
        <PageTitle>شبکه‌های اجتماعی</PageTitle>
        <Card>
          <p role="alert" className="text-sm text-danger">
            وضعیت پست‌ها اکنون خوانده نمی‌شود؛ کمی بعد صفحه را دوباره باز کنید.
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
      network={one('net')}
      show={one('show')}
    />
  );
}
