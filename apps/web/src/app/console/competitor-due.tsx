import type { ReactNode } from 'react';
import type { CompetitorPage, CompetitorsResponse } from '@fmip/contracts';
import { COMPETITOR_FRESH_DAYS } from '@fmip/contracts/console';
import { useT } from '#console-t';
import { FirstPictures } from './competitor-first';
import { BarePage } from './competitor-parts';
import { duePages, shownPicture } from './competitor-words';
import { Card } from './ui';

/** The pages wanting a new picture, and which to take first (T-2378, D-620). */
export function DueView({ data }: { data: CompetitorsResponse }) {
  const t = useT();
  const due = duePages(data.competitors);
  const reason = (page: CompetitorPage): ReactNode => {
    if (page.due?.why === 'asked')
      return t(
        <>
          <bdi>{page.due.asked_by}</bdi> عکس تازه خواسته، {t.when(page.due.asked_at, false)}
        </>,
        <>
          <bdi>{page.due.asked_by}</bdi> asked for a new one, {t.when(page.due.asked_at, false)}
        </>,
      );
    const last = shownPicture(page, null);
    return last === null
      ? t('هیچ عکسی از آن نمانده است', 'No picture of it is left')
      : t(
          `آخرین عکس ${t.when(last.seen_on, false)} است`,
          `The last picture is of ${t.when(last.seen_on, false)}`,
        );
  };
  return (
    <>
      <Card title={t('عکس تازه می‌خواهند', 'They want a new picture')}>
        {due.length === 0 ? (
          <p className="text-sm text-muted">
            {t(
              `هیچ صفحه‌ای عکس قدیمی‌تر از ${t.n(COMPETITOR_FRESH_DAYS)} روز یا درخواست بی‌پاسخ ندارد.`,
              `No page has a picture older than ${COMPETITOR_FRESH_DAYS} days or an unanswered ask.`,
            )}
          </p>
        ) : (
          <ul>
            {due.map(({ competitor, page }) => (
              <BarePage key={page.id} competitor={competitor} page={page} named>
                {reason(page)}
              </BarePage>
            ))}
          </ul>
        )}
      </Card>
      <FirstPictures competitors={data.competitors} />
    </>
  );
}
