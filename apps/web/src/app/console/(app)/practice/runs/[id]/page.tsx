import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ConsoleLink as Link } from '../../../../console-link';
import { LINK, SECONDARY } from '../../../../form-styles';
import { Own } from '../../../../own';
import { PracticeFreeze } from '../../../../practice-freeze';
import { PracticeAnswerBlock, PracticeDetails } from '../../../../practice-result';
import { PRACTICE_PATH, PRACTICE_TITLE, dialsWords, partWords } from '../../../../practice-words';
import { Card } from '../../../../ui';
import { consoleBase } from '@/lib/console-base';
import { consolePractice, consolePracticeRun } from '@/lib/console-practice';
import { consoleT } from '@/lib/console-t-server';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await consoleT();
  const run = await consolePracticeRun((await params).id);
  return {
    title: run.ok
      ? t(
          `اجرای ${t.n(run.data.number)} · ${PRACTICE_TITLE.fa}`,
          `Run ${t.n(run.data.number)} · ${PRACTICE_TITLE.en}`,
        )
      : t(PRACTICE_TITLE),
  };
}

/** One run as it was stored, whoever asked it (T-2505, D-662). */
export default async function ConsolePracticeRunPage({ params }: Props) {
  const t = await consoleT();
  const [answer, page, base] = await Promise.all([
    consolePracticeRun((await params).id),
    consolePractice(),
    consoleBase(),
  ]);
  if (!answer.ok && answer.status === 404) notFound();
  const back = (
    <nav aria-label={t('بازگشت', 'Back')}>
      <Link href={PRACTICE_PATH} className={LINK}>
        {t(PRACTICE_TITLE)}
      </Link>
    </nav>
  );
  if (!answer.ok || !page.ok || page.data.edition === null)
    return (
      <>
        {back}
        <Card>
          <p role="alert" className="text-sm text-danger">
            {t(
              'این اجرا خوانده نشد؛ کمی بعد صفحه را دوباره باز کنید.',
              'This run could not be read; open the page again shortly.',
            )}
          </p>
        </Card>
      </>
    );
  const run = answer.data;
  const { edition } = page.data;
  return (
    <>
      {back}
      <h1 className="text-xl font-bold text-fg">
        {t(`اجرای ${t.n(run.number)}`, `Run ${t.n(run.number)}`)}
      </h1>
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Card title={t('چه پرسیده شد', 'What was asked')}>
          <p className="text-sm text-fg">{dialsWords(run.dials, t)}</p>
          <p className="text-sm text-muted">{partWords(run, edition, t)}</p>
          {run.note !== null && (
            <p className="mt-2 text-sm text-fg">
              <Own>{run.note}</Own>
            </p>
          )}
          <p className="mt-2 text-xs text-muted">
            <bdi dir="ltr">{run.run_by}</bdi>
            {' · '}
            {t.when(run.run_at)}
          </p>
          <div className="mt-3">
            <Link href={`${PRACTICE_PATH}?from=${run.id}`} className={SECONDARY}>
              {t('با همین درجه‌ها ادامه بده', 'Go on from these dials')}
            </Link>
          </div>
        </Card>
        <Card title={t('نتیجه', 'The result')}>
          <PracticeAnswerBlock run={run} known={false} />
        </Card>
      </div>
      <PracticeFreeze run={run} page={page.data} base={base} />
      <PracticeDetails run={run} edition={edition} />
    </>
  );
}
