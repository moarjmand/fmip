import type { CompetitorsResponse } from '@fmip/contracts';
import { COMPETITOR_DEVICES, COMPETITOR_FIELDS } from '@fmip/contracts/console';
import { useT } from '#console-t';
import { Chips, chip } from './competitor-chips';
import { FirstPictures } from './competitor-first';
import { CompetitorSection, WithoutPictures } from './competitor-parts';
import {
  type CompetitorsQuery,
  DEVICE_WORDS,
  FIELD_WORDS,
  LINK,
  competitorsHref,
  galleryOf,
  shownPicture,
} from './competitor-words';
import { ConsoleLink as Link } from './console-link';
import { Card } from './ui';

/** Every competitor with its newest pictures, as the chips narrow them (T-2376, D-620). */
export function GalleryView({
  base,
  data,
  query,
}: {
  base: string;
  data: CompetitorsResponse;
  query: CompetitorsQuery;
}) {
  const t = useT();
  const open = data.competitors.filter((one) => !one.archived);
  const shown = galleryOf(data.competitors, query);
  const pictured = (row: (typeof shown)[number]): boolean =>
    row.pages.some((page) => shownPicture(page, query.device) !== null);
  const without = shown.filter((row) => !pictured(row));
  const none = data.storage.pictures === 0;
  const href = (change: Partial<CompetitorsQuery>): string =>
    competitorsHref({ field: query.field, device: query.device, held: query.held, ...change });
  return (
    <>
      {none ? (
        <FirstPictures competitors={data.competitors} />
      ) : (
        <div className="flex flex-col gap-2">
          <Chips label={t('کدام گروه', 'Which group')}>
            <li className="flex-none">
              <Link
                href={href({ field: null })}
                aria-current={query.field === null ? 'true' : undefined}
                className={chip(query.field === null)}
              >
                {t('همه', 'All')} <span className="text-xs tabular-nums">{t.n(open.length)}</span>
              </Link>
            </li>
            {COMPETITOR_FIELDS.map((field) => (
              <li key={field} className="flex-none">
                <Link
                  href={href({ field })}
                  aria-current={query.field === field ? 'true' : undefined}
                  className={chip(query.field === field)}
                >
                  {t(FIELD_WORDS[field])}{' '}
                  <span className="text-xs tabular-nums">
                    {t.n(open.filter((one) => one.field === field).length)}
                  </span>
                </Link>
              </li>
            ))}
          </Chips>
          <Chips label={t('چه عکس‌هایی', 'Which pictures')}>
            {COMPETITOR_DEVICES.map((device) => (
              <li key={device} className="flex-none">
                <Link
                  href={href({ device: query.device === device ? null : device })}
                  aria-current={query.device === device ? 'true' : undefined}
                  className={chip(query.device === device)}
                >
                  {t(DEVICE_WORDS[device])}
                </Link>
              </li>
            ))}
            <li className="flex-none">
              <Link
                href={href({ held: !query.held })}
                aria-current={query.held ? 'true' : undefined}
                className={chip(query.held)}
              >
                {t('فقط آنچه عکس دارد', 'Only what has a picture')}
              </Link>
            </li>
          </Chips>
        </div>
      )}
      {shown.length === 0 && (
        <Card>
          <p className="text-sm text-muted">
            {t('با این انتخاب، عکسی نداریم.', 'We hold no picture for this choice.')}{' '}
            <Link href={competitorsHref()} className={LINK}>
              {t('همه را نشان بده', 'Show all')}
            </Link>
          </p>
        </Card>
      )}
      {shown.filter(pictured).map(({ competitor, pages }) => (
        <CompetitorSection
          key={competitor.id}
          base={base}
          competitor={competitor}
          pages={pages}
          device={query.device}
        />
      ))}
      {without.length > 0 && <WithoutPictures rows={without} device={query.device} />}
    </>
  );
}
