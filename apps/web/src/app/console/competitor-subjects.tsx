import type { CompetitorDevice, CompetitorsResponse } from '@fmip/contracts';
import {
  COMPETITOR_COMPARE_MAX,
  COMPETITOR_DEVICES,
  COMPETITOR_TOPICS,
} from '@fmip/contracts/console';
import { useT } from '#console-t';
import { Chips, chip } from './competitor-chips';
import { Name, PageCard } from './competitor-parts';
import { PickThese } from './competitor-picks';
import {
  type CompetitorsQuery,
  DEVICE_WORDS,
  LINK,
  TOPIC_WORDS,
  competitorsHref,
  pictureWords,
} from './competitor-words';
import { ConsoleLink as Link } from './console-link';
import { Card } from './ui';

/** One subject at a time, our own page first: what a reader sees there and here. */
export function SubjectsView({
  base,
  data,
  query,
}: {
  base: string;
  data: CompetitorsResponse;
  query: CompetitorsQuery;
}) {
  const t = useT();
  const device: CompetitorDevice = query.device ?? 'phone';
  const open = data.competitors.filter((one) => !one.archived);
  const rows = COMPETITOR_TOPICS.filter((topic) => query.topic === null || topic === query.topic)
    .map((topic) => ({
      topic,
      cells: open
        .flatMap((competitor) =>
          competitor.pages
            .filter((page) => page.topic === topic && !page.archived)
            .flatMap((page) => {
              const picture = page.latest[device];
              return picture === null ? [] : [{ competitor, page, picture }];
            }),
        )
        .sort((a, b) => Number(b.competitor.is_us) - Number(a.competitor.is_us)),
    }))
    .filter(({ cells }) => cells.length > 0);
  const href = (change: Partial<CompetitorsQuery>): string =>
    competitorsHref({ view: 'subjects', topic: query.topic, device: query.device, ...change });
  return (
    <>
      <div className="flex flex-col gap-2">
        <Chips label={t('روی چه دستگاهی', 'Seen on')}>
          {COMPETITOR_DEVICES.map((one) => (
            <li key={one} className="flex-none">
              <Link
                href={href({ device: one === 'phone' ? null : one })}
                aria-current={device === one ? 'true' : undefined}
                className={chip(device === one)}
              >
                {t(DEVICE_WORDS[one])}
              </Link>
            </li>
          ))}
        </Chips>
        <Chips label={t('کدام موضوع', 'Which subject')}>
          <li className="flex-none">
            <Link
              href={href({ topic: null })}
              aria-current={query.topic === null ? 'true' : undefined}
              className={chip(query.topic === null)}
            >
              {t('همه‌ی موضوع‌ها', 'Every subject')}
            </Link>
          </li>
          {COMPETITOR_TOPICS.map((topic) => (
            <li key={topic} className="flex-none">
              <Link
                href={href({ topic })}
                aria-current={query.topic === topic ? 'true' : undefined}
                className={chip(query.topic === topic)}
              >
                {t(TOPIC_WORDS[topic])}
              </Link>
            </li>
          ))}
        </Chips>
      </div>
      {rows.length === 0 && (
        <Card>
          <p className="text-sm text-muted">
            {t(
              `هنوز عکسی از این موضوع روی ${t(DEVICE_WORDS[device])} نداریم.`,
              `We hold no picture of this subject on a ${t(DEVICE_WORDS[device]).toLowerCase()} yet.`,
            )}{' '}
            <Link href={competitorsHref({ view: 'due' })} className={LINK}>
              {t('از کجا شروع کنیم؟', 'Where to start?')}
            </Link>
          </p>
        </Card>
      )}
      {rows.map(({ topic, cells }) => (
        <section
          key={topic}
          aria-labelledby={`topic-${topic}`}
          className="flex flex-col gap-3 border-t border-default pt-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id={`topic-${topic}`} className="text-lg font-bold text-fg">
              {t(TOPIC_WORDS[topic])}
            </h2>
            <PickThese
              picks={cells
                .slice(0, COMPETITOR_COMPARE_MAX)
                .map(({ competitor, page, picture }) => ({
                  id: picture.id,
                  words: pictureWords(competitor, page, picture, t),
                }))}
            >
              {t(
                `انتخاب ${t.n(Math.min(cells.length, COMPETITOR_COMPARE_MAX))} تای اول`,
                `Choose the first ${Math.min(cells.length, COMPETITOR_COMPARE_MAX)}`,
              )}
            </PickThese>
          </div>
          {!cells.some(({ competitor }) => competitor.is_us) && (
            <p className="text-sm text-muted">
              {t(
                `از صفحه‌ی خودمان روی ${t(DEVICE_WORDS[device])} هنوز عکسی نیست.`,
                `There is no picture of our own page on a ${t(DEVICE_WORDS[device]).toLowerCase()} yet.`,
              )}
            </p>
          )}
          <ul className="-mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-2 md:mx-0 md:px-0">
            {cells.map(({ competitor, page, picture }) => (
              <li key={page.id} className="w-40 flex-none snap-start md:w-52">
                <PageCard
                  base={base}
                  competitor={competitor}
                  page={page}
                  picture={picture}
                  heading={<Name one={competitor} />}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
