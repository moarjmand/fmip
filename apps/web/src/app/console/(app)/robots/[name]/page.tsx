import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ConsoleRobotOutcome } from '@fmip/contracts';
import { CONSOLE_ROBOT_OUTCOMES, CONSOLE_ROBOT_PAGES } from '@fmip/contracts/console';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { consoleRobot } from '@/lib/console-api';
import { consoleT } from '@/lib/console-t-server';
import { LINK } from '../../../form-styles';
import { ROBOTS_PATH, ROBOTS_TITLE, robotName } from '../../../robot-words';
import { RobotPage } from '../../../robots-page';
import { Card, PageTitle } from '../../../ui';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('یک ربات سایت', 'One of the site’s robots') };
}

type Props = {
  params: Promise<{ name: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** One robot of the site (T-2363, D-615), with a page of its answers. */
export default async function ConsoleRobotPage({ params, searchParams }: Props) {
  const t = await consoleT();
  const [{ name }, asked] = await Promise.all([params, searchParams]);
  const outcome: ConsoleRobotOutcome | null =
    CONSOLE_ROBOT_OUTCOMES.find((one) => one === asked.outcome) ?? null;
  // As far as the API goes; anything else is the first page.
  const page =
    typeof asked.page === 'string' &&
    /^[1-9]\d{0,2}$/.test(asked.page) &&
    Number(asked.page) <= CONSOLE_ROBOT_PAGES
      ? asked.page
      : '1';
  const query = new URLSearchParams({ ...(outcome === null ? {} : { outcome }), page });
  const result = await consoleRobot(name, query.toString(), t.lang);
  if (!result.ok && result.status === 404) notFound();
  return (
    <>
      <Link href={ROBOTS_PATH} className={LINK}>
        {t('همه‌ی ربات‌ها', 'All the robots')}
      </Link>
      <PageTitle note={result.ok ? <bdi dir="ltr">@{result.data.robot.username}</bdi> : undefined}>
        {result.ok ? robotName(result.data.robot, t) : t(ROBOTS_TITLE)}
      </PageTitle>
      {result.ok ? (
        <RobotPage data={result.data} outcome={outcome} />
      ) : (
        <Card>
          <p role="alert" className="text-sm text-danger">
            {t(
              'این ربات اکنون خوانده نمی‌شود؛ کمی بعد صفحه را دوباره باز کنید. کارش با این خطا عوض نشده است.',
              'This robot cannot be read now; open the page again shortly. This error has not changed what it does.',
            )}
          </p>
        </Card>
      )}
    </>
  );
}
