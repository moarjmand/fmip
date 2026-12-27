import type { Metadata } from 'next';
import { consoleSocialInsights } from '@/lib/console-api';
import { consoleBase } from '@/lib/console-base';
import { consoleT } from '@/lib/console-t-server';
import { SocialInsights } from '../../../social-insights';
import { Experiments, Followers, PostMarks, ReadingControl } from '../../../social-insights-forms';
import { NETWORK_ORDER } from '../../../social-insights-words';
import { Card, PageTitle } from '../../../ui';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('بازخورد پست‌ها', 'How the posts were received') };
}

/**
 * «بازخورد پست‌ها» (T-2334, D-603): one read of
 * `GET /console/social/insights`. When the API cannot be read, the page says
 * so rather than drawing zeros that look real (rule 3).
 */
export default async function ConsoleSocialInsightsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await consoleT();
  const asked = await searchParams;
  const result = await consoleSocialInsights();
  if (!result.ok) {
    return (
      <>
        <PageTitle>{t('بازخورد پست‌ها', 'How the posts were received')}</PageTitle>
        <Card>
          <p role="alert" className="text-sm text-danger">
            {t(
              'بازخورد پست‌ها اکنون خوانده نمی‌شود؛ کمی بعد صفحه را دوباره باز کنید.',
              'How the posts were received cannot be read right now; open the page again a little later.',
            )}
          </p>
        </Card>
      </>
    );
  }
  return (
    <SocialInsights
      view={result.data}
      base={await consoleBase()}
      query={{
        net: NETWORK_ORDER.find((n) => n === asked.net) ?? null,
        post: typeof asked.post === 'string' ? asked.post : null,
        all: asked.show === 'all',
      }}
      control={<ReadingControl view={result.data} />}
      mark={(post) => <PostMarks post={post} />}
    >
      <Experiments view={result.data} />
      <Followers view={result.data} />
    </SocialInsights>
  );
}
