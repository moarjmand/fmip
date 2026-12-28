import type { CompetitorComparisonsResponse } from '@fmip/contracts';
import { useT } from '#console-t';
import { removeComparison } from '@/lib/console-competitor-actions';
import { ActButton } from './competitor-forms';
import { Thumb } from './competitor-parts';
import { FOCUS, compareHref, dayWithYear, pictureWords } from './competitor-words';
import { ConsoleLink as Link } from './console-link';
import { Card } from './ui';

/** The comparisons somebody kept, with what each one taught (T-2377, D-620). */
export function SavedView({
  base,
  answer,
}: {
  base: string;
  answer: CompetitorComparisonsResponse;
}) {
  const t = useT();
  if (answer.comparisons.length === 0)
    return (
      <Card>
        <p className="text-sm text-muted">
          {t(
            'هنوز مقایسه‌ای ذخیره نشده. در گالری دو تا چهار عکس را انتخاب کنید، کنار هم ببینید و نتیجه را بنویسید.',
            'No comparison is saved yet. Choose two to four pictures in the gallery, see them side by side and write what you conclude.',
          )}
        </p>
      </Card>
    );
  return (
    <ul className="grid gap-4 lg:grid-cols-2">
      {answer.comparisons.map((one) => (
        <li
          key={one.id}
          className="flex flex-col gap-3 rounded-card border border-default bg-surface p-4"
        >
          <h2 className="text-base font-bold text-fg">
            <Link
              href={compareHref(
                one.pictures.map((picture) => picture.id),
                one.id,
              )}
              className={`inline-flex min-h-8 items-center underline-offset-4 hover:underline ${FOCUS}`}
            >
              <bdi>{one.title}</bdi>
            </Link>
          </h2>
          <ul className="flex gap-2">
            {one.pictures.map((picture) => (
              <li
                key={picture.id}
                className="w-16 overflow-hidden rounded-control border border-default"
              >
                {picture.state === 'kept' ? (
                  <Thumb
                    base={base}
                    picture={picture}
                    words={pictureWords(picture.competitor, picture.page, picture, t)}
                  />
                ) : (
                  <span className="grid aspect-[4/5] place-items-center p-1 text-center text-xs text-muted">
                    {t('پاک شده', 'Deleted')}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {one.conclusion !== null && (
            <p className="text-sm break-words text-fg" dir="auto">
              {one.conclusion}
            </p>
          )}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted">
              <bdi>{one.created_by}</bdi>
              {t.comma}
              {dayWithYear(one.updated_at, t)}
            </p>
            <ActButton
              act={removeComparison.bind(null, one.id)}
              sure={t('پاک شود؟', 'Delete it?')}
              className={`min-h-8 text-sm text-muted underline underline-offset-4 ${FOCUS}`}
            >
              {t('پاک کردن', 'Delete')}
            </ActButton>
          </div>
        </li>
      ))}
    </ul>
  );
}
