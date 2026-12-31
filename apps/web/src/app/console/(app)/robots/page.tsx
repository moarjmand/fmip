import type { Metadata } from 'next';
import { consoleRobots } from '@/lib/console-api';
import { consoleT } from '@/lib/console-t-server';
import { ROBOTS_TITLE } from '../../robot-words';
import { RobotsOverview } from '../../robots-page';
import { RobotsTabs } from '../../robots-tabs';
import { Card, PageTitle } from '../../ui';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await consoleT())(ROBOTS_TITLE) };
}

/** The site's robots (T-2363, D-615): their rules, their records, and what stops them. */
export default async function ConsoleRobotsPage() {
  const t = await consoleT();
  const result = await consoleRobots();
  return (
    <>
      <PageTitle
        note={t(
          'هر ربات یک قاعده‌ی ثابت دارد و از روی نتیجه‌های خود ما، یک روز پیش از هر بازی، پیش‌بینی می‌کند. نه مدل پیش‌بینی است، نه تحلیل بنیان‌گذار و نه نظر کاربران.',
          'Each robot has one fixed rule and predicts a match a day ahead, from our own results. It is not the forecast model, nor the founder’s analysis, nor what members think.',
        )}
      >
        {t(ROBOTS_TITLE)}
      </PageTitle>
      <RobotsTabs current="predictors" />
      {result.ok ? (
        <RobotsOverview data={result.data} />
      ) : (
        <Card>
          <p role="alert" className="text-sm text-danger">
            {t(
              'ربات‌ها اکنون خوانده نمی‌شوند؛ کمی بعد صفحه را دوباره باز کنید. کارشان با این خطا عوض نشده است.',
              'The robots cannot be read now; open the page again shortly. This error has not changed what they do.',
            )}
          </p>
        </Card>
      )}
    </>
  );
}
