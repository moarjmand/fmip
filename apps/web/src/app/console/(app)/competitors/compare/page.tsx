import type { Metadata } from 'next';
import { COMPETITOR_COMPARE_MIN } from '@fmip/contracts/console';
import { CompareBoard } from '../../../competitor-compare';
import { ComparisonForm } from '../../../competitor-forms';
import { LINK } from '../../../competitor-parts';
import { comparedIds, competitorsHref } from '../../../competitor-words';
import { ConsoleLink as Link } from '../../../console-link';
import { Card } from '../../../ui';
import { consoleBase } from '@/lib/console-base';
import { consoleCompetitorComparisons, consoleCompetitorPictures } from '@/lib/console-competitors';
import { consoleT } from '@/lib/console-t-server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('مقایسه‌ی رقیب‌ها', 'Competitors compared') };
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Two to four pictures beside each other (T-2377, D-620); which ones is in the address. */
export default async function ConsoleComparePage({ searchParams }: Props) {
  const t = await consoleT();
  const query = await searchParams;
  const ids = comparedIds(query['p']);
  const wanted = typeof query['saved'] === 'string' ? query['saved'] : null;
  const [answer, saved, base] = await Promise.all([
    ids.length === 0 ? null : consoleCompetitorPictures(ids),
    wanted === null ? null : consoleCompetitorComparisons(),
    consoleBase(),
  ]);
  const kept =
    saved?.ok === true ? saved.data.comparisons.find((one) => one.id === wanted) : undefined;
  const pictures = answer?.ok === true ? answer.data.pictures : [];
  const missing = ids.length - pictures.length;
  const back = (
    <nav aria-label={t('بازگشت', 'Back')}>
      <Link
        href={competitorsHref(wanted === null ? {} : { view: 'saved' })}
        className={`inline-flex min-h-8 items-center text-sm ${LINK}`}
      >
        {wanted === null
          ? t('همه‌ی رقیب‌ها', 'All competitors')
          : t('مقایسه‌های ذخیره‌شده', 'Saved comparisons')}
      </Link>
    </nav>
  );
  if (answer?.ok === false || pictures.length < COMPETITOR_COMPARE_MIN)
    return (
      <>
        {back}
        <h1 className="text-xl font-bold text-fg">{t('مقایسه', 'Side by side')}</h1>
        <Card>
          <p role={answer?.ok === false ? 'alert' : undefined} className="text-sm text-muted">
            {answer?.ok === false
              ? t(
                  'عکس‌ها خوانده نشدند؛ کمی بعد دوباره باز کنید.',
                  'The pictures could not be read; open this again shortly.',
                )
              : t(
                  'برای مقایسه دو تا چهار عکس لازم است. در گالری دکمه‌ی «مقایسه» را زیر عکس‌ها بزنید.',
                  'A comparison needs two to four pictures. Press “Compare” under the pictures in the gallery.',
                )}
          </p>
        </Card>
      </>
    );
  return (
    <>
      {back}
      <h1 className="text-xl font-bold text-fg">
        {kept === undefined ? t('مقایسه', 'Side by side') : <bdi>{kept.title}</bdi>}
      </h1>
      {missing > 0 && (
        <p className="text-sm text-muted">
          {t(
            `${t.n(missing)} عکس این نشانی دیگر اینجا نیست.`,
            `${missing} of this address’s pictures ${missing === 1 ? 'is' : 'are'} no longer here.`,
          )}
        </p>
      )}
      {kept?.conclusion != null && (
        <p className="max-w-measure text-sm break-words text-fg" dir="auto">
          {kept.conclusion}
        </p>
      )}
      <CompareBoard base={base} pictures={pictures} />
      <Card
        title={
          kept === undefined
            ? t('از این مقایسه چه می‌آموزیم؟', 'What does it teach us?')
            : t('تغییر عنوان و نتیجه', 'Change the title and conclusion')
        }
      >
        <ComparisonForm
          key={kept?.id ?? 'new'}
          pictures={pictures.map((one) => one.id)}
          {...(kept === undefined
            ? {}
            : { id: kept.id, title: kept.title, conclusion: kept.conclusion })}
        />
      </Card>
    </>
  );
}
