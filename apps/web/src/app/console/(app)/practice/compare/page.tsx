import type { Metadata } from 'next';
import type { PracticeRun } from '@fmip/contracts';
import { ConsoleLink as Link } from '../../../console-link';
import { LINK } from '../../../form-styles';
import { PracticeCompare } from '../../../practice-compare';
import {
  PRACTICE_COMPARE_MAX,
  PRACTICE_PATH,
  PRACTICE_TITLE,
  comparable,
} from '../../../practice-words';
import { Card } from '../../../ui';
import { consolePracticeRun } from '@/lib/console-practice';
import { consoleT } from '@/lib/console-t-server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('اجراهای تمرین کنار هم', 'Practice runs side by side') };
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Two to four runs, which ones in the address (T-2505, D-662). */
export default async function ConsolePracticeComparePage({ searchParams }: Props) {
  const t = await consoleT();
  const { r } = await searchParams;
  const ids = [...new Set(typeof r === 'string' ? r.split(',').filter(Boolean) : [])].slice(
    0,
    PRACTICE_COMPARE_MAX,
  );
  const answers = await Promise.all(ids.map((id) => consolePracticeRun(id)));
  const runs = answers.flatMap((one): PracticeRun[] => (one.ok ? [one.data] : []));
  const why =
    runs.length < 2 || runs.length < ids.length
      ? t(
          `برای مقایسه دو تا ${t.n(PRACTICE_COMPARE_MAX)} اجرا لازم است و همه باید خوانده شوند. در فهرست اجراها آن‌ها را علامت بزنید.`,
          `This needs two to ${t.n(PRACTICE_COMPARE_MAX)} runs, all of them read. Tick them in the list of runs.`,
        )
      : comparable(runs, t);
  return (
    <>
      <nav aria-label={t('بازگشت', 'Back')}>
        <Link href={PRACTICE_PATH} className={LINK}>
          {t(PRACTICE_TITLE)}
        </Link>
      </nav>
      <h1 className="text-xl font-bold text-fg">{t('اجراها کنار هم', 'Runs side by side')}</h1>
      {why === null ? (
        <PracticeCompare runs={[...runs].sort((a, b) => a.number - b.number)} />
      ) : (
        <Card>
          <p className="max-w-measure text-sm text-muted">{why}</p>
        </Card>
      )}
    </>
  );
}
