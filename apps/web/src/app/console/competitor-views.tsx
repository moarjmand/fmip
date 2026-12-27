import type { ReactNode } from 'react';
import type {
  Competitor,
  CompetitorComparisonsResponse,
  CompetitorDevice,
  CompetitorNotesResponse,
  CompetitorPage,
  CompetitorsResponse,
} from '@fmip/contracts';
import {
  COMPETITOR_COMPARE_MAX,
  COMPETITOR_DEVICES,
  COMPETITOR_FIELDS,
  COMPETITOR_FRESH_DAYS,
  COMPETITOR_NOTE_KINDS,
  COMPETITOR_TOPICS,
} from '@fmip/contracts/console';
import { useT } from '#console-t';
import {
  archiveCompetitor,
  archiveCompetitorPage,
  removeCompetitorNote,
  removeComparison,
} from '@/lib/console-competitor-actions';
import { plural } from '@/lib/console-lang';
import { ActButton, CompetitorForm, PageForm, RequestFromNote } from './competitor-forms';
import {
  BarePage,
  CompetitorSection,
  FOCUS,
  LINK,
  Name,
  NoteLine,
  OpenPage,
  PageCard,
  Thumb,
} from './competitor-parts';
import { PickThese } from './competitor-picks';
import {
  COVERAGE_WORDS,
  type CompetitorView,
  type CompetitorsQuery,
  DEVICE_WORDS,
  FIELD_WORDS,
  NOTE_WORDS,
  TOPIC_WORDS,
  VIEW_WORDS,
  compareHref,
  competitorsHref,
  duePages,
  firstPages,
  galleryOf,
  megabytes,
  pageHref,
  pageName,
  pictureWords,
  shownPicture,
} from './competitor-words';
import { ConsoleLink as Link } from './console-link';
import { TabStrip } from './tab-strip';
import { Card } from './ui';

/** The views of the page of competitors (T-2376 to T-2378, D-620). */

const chip = (on: boolean): string =>
  `inline-flex min-h-9 items-center gap-1.5 rounded-pill border px-3 text-sm whitespace-nowrap ${FOCUS} ${
    on ? 'border-fg bg-fg text-canvas' : 'border-default text-muted hover:border-strong'
  }`;

/** A row of choices that scrolls sideways on a phone and wraps on a wide page. */
function Chips({ label, children }: { label: string; children: ReactNode }) {
  return (
    <nav aria-label={label}>
      <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 md:mx-0 md:flex-wrap md:overflow-visible md:p-0">
        {children}
      </ul>
    </nav>
  );
}

export function ViewTabs({
  view,
  counts,
}: {
  view: CompetitorView;
  counts: Partial<Record<CompetitorView, number>>;
}) {
  const t = useT();
  return (
    <nav aria-label={t('بخش‌های این صفحه', 'Parts of this page')}>
      <TabStrip className="-mx-4 flex gap-5 overflow-x-auto border-b border-default px-4 md:mx-0 md:px-0">
        {(Object.keys(VIEW_WORDS) as CompetitorView[]).map((one) => {
          const count = counts[one];
          return (
            <li key={one} className="flex-none">
              <Link
                href={competitorsHref({ view: one })}
                aria-current={view === one ? 'page' : undefined}
                className={`inline-flex min-h-touch items-center gap-1.5 border-b-2 text-sm ${FOCUS} ${
                  view === one
                    ? 'border-brand font-bold text-fg'
                    : 'border-transparent text-muted hover:text-fg'
                }`}
              >
                {t(VIEW_WORDS[one])}
                {count !== undefined && count > 0 && (
                  <span className="text-xs font-normal text-muted tabular-nums">{t.n(count)}</span>
                )}
              </Link>
            </li>
          );
        })}
      </TabStrip>
    </nav>
  );
}

/** What to photograph first, while there is nothing to look at yet. */
function FirstPictures({ competitors }: { competitors: Competitor[] }) {
  const t = useT();
  const first = firstPages(competitors);
  if (first.length === 0) return null;
  return (
    <Card title={t('از این‌ها شروع کنید', 'Start with these')}>
      <p className="mb-2 max-w-measure text-sm text-muted">
        {t(
          'صفحه را باز کنید، از آن عکس بگیرید و با «افزودن عکس» همان‌جا بچسبانید. دو عکس که داشتید، کنار هم می‌گذاریدشان.',
          'Open the page, take a picture of it and paste it under “Add a picture”. With two of them you can set them side by side.',
        )}
      </p>
      <ul>
        {first.map(({ competitor, page }) => (
          <BarePage key={page.id} competitor={competitor} page={page} named />
        ))}
      </ul>
    </Card>
  );
}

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
      {shown.map(({ competitor, pages }) => (
        <CompetitorSection
          key={competitor.id}
          base={base}
          competitor={competitor}
          pages={pages}
          device={query.device}
        />
      ))}
    </>
  );
}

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
              {t('از صفحه‌ی خودمان هنوز عکسی نیست.', 'There is no picture of our own page yet.')}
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

export function NotesView({
  base,
  answer,
  query,
}: {
  base: string;
  answer: CompetitorNotesResponse;
  query: CompetitorsQuery;
}) {
  const t = useT();
  const shown = answer.notes.filter((note) => query.note === null || note.kind === query.note);
  return (
    <>
      <Chips label={t('کدام یادداشت‌ها', 'Which remarks')}>
        <li className="flex-none">
          <Link
            href={competitorsHref({ view: 'notes' })}
            aria-current={query.note === null ? 'true' : undefined}
            className={chip(query.note === null)}
          >
            {t('همه', 'All')}{' '}
            <span className="text-xs tabular-nums">{t.n(answer.notes.length)}</span>
          </Link>
        </li>
        {COMPETITOR_NOTE_KINDS.map((kind) => (
          <li key={kind} className="flex-none">
            <Link
              href={competitorsHref({ view: 'notes', note: kind })}
              aria-current={query.note === kind ? 'true' : undefined}
              className={chip(query.note === kind)}
            >
              <span aria-hidden="true">{NOTE_WORDS[kind].mark}</span> {t(NOTE_WORDS[kind])}{' '}
              <span className="text-xs tabular-nums">
                {t.n(answer.notes.filter((note) => note.kind === kind).length)}
              </span>
            </Link>
          </li>
        ))}
      </Chips>
      {shown.length === 0 ? (
        <Card>
          <p className="text-sm text-muted">
            {t(
              'یادداشتی نیست. هر عکس را باز کنید و بنویسید چه چیزی در آن خوب است یا چه ایده‌ای برای ما دارد.',
              'There is no remark. Open a picture and write what works in it, or what idea it gives us.',
            )}
          </p>
        </Card>
      ) : (
        <ul className="flex flex-col">
          {shown.map((note) => {
            const { picture } = note;
            const seen = pictureWords(picture.competitor, picture.page, picture, t);
            return (
              <li
                key={note.id}
                className="flex gap-4 border-t border-default py-4 first:border-t-0 first:pt-0"
              >
                <Link
                  href={pageHref(picture.page.id, picture.id)}
                  className={`block w-20 flex-none self-start overflow-hidden rounded-control border border-default ${FOCUS}`}
                >
                  {picture.state === 'kept' ? (
                    <Thumb base={base} picture={picture} words={seen} />
                  ) : (
                    <span className="grid aspect-[4/5] place-items-center p-1 text-center text-xs text-muted">
                      {t('عکس پاک شده', 'Picture deleted')}
                    </span>
                  )}
                </Link>
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <NoteLine note={note} />
                  <p className="text-xs text-muted">
                    <Name one={picture.competitor} />
                    {t.comma}
                    <bdi>{pageName(picture.page, t)}</bdi>
                    {t.comma}
                    {t.when(picture.seen_on, false)}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {note.request_id !== null ? (
                      <Link href="/requests" className={`text-sm ${LINK}`}>
                        {t('درخواست شده است', 'It is a request')}
                      </Link>
                    ) : (
                      note.kind === 'idea' && (
                        <RequestFromNote noteId={note.id} body={note.body} seen={seen} />
                      )
                    )}
                    <ActButton
                      act={removeCompetitorNote.bind(null, note.id)}
                      sure={t('پاک شود؟', 'Delete it?')}
                      className={`min-h-8 text-sm text-muted underline underline-offset-4 ${FOCUS}`}
                    >
                      {t('پاک کردن', 'Delete')}
                    </ActButton>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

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
              className={`underline-offset-4 hover:underline ${FOCUS}`}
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
              {t.when(one.updated_at, false)}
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

/** Who is on the list, and which of their pages: the one place both are changed. */
export function ManageView({ data }: { data: CompetitorsResponse }) {
  const t = useT();
  const { storage } = data;
  const share = storage.limit === 0 ? 0 : (storage.bytes / storage.limit) * 100;
  return (
    <>
      <Card title={t('جای عکس‌ها', 'Room for pictures')}>
        <p className="text-sm text-fg">
          {t(
            `${t.n(storage.pictures)} عکس، ${t.n(megabytes(storage.bytes))} از ${t.n(megabytes(storage.limit))} مگابایت`,
            `${plural(storage.pictures, 'picture')}, ${megabytes(storage.bytes)} of ${t.n(megabytes(storage.limit))} MB`,
          )}
        </p>
        <div
          aria-hidden="true"
          className="mt-2 h-1.5 overflow-hidden rounded-pill bg-surface-raised"
        >
          <div
            className={`h-full ${share >= 90 ? 'bg-danger' : 'bg-brand'}`}
            style={{ inlineSize: `${Math.min(100, share)}%` }}
          />
        </div>
      </Card>
      <Card title={t('رقیب تازه', 'A new competitor')}>
        <CompetitorForm />
      </Card>
      {data.competitors.map((one) => (
        <details key={one.id} className="rounded-card border border-default bg-surface">
          <summary
            className={`flex min-h-12 cursor-pointer flex-wrap items-center gap-x-3 px-4 py-2 text-sm marker:content-none ${FOCUS}`}
          >
            <b className="text-base text-fg">
              <Name one={one} />
            </b>
            <span className="text-muted">{t(FIELD_WORDS[one.field])}</span>
            {one.archived && <span className="text-muted">{t('کنار گذاشته شده', 'Put away')}</span>}
            <span className="ms-auto text-xs text-muted">
              {t(
                `${t.n(one.pages.filter((page) => !page.archived).length)} صفحه`,
                plural(one.pages.filter((page) => !page.archived).length, 'page'),
              )}
            </span>
          </summary>
          <div className="flex flex-col gap-6 border-t border-default p-4">
            <CompetitorForm one={one} />
            <div>
              <h3 className="mb-2 text-sm font-bold text-fg">
                {t('صفحه‌ها و حساب‌ها', 'Pages and accounts')}
              </h3>
              <ul>
                {one.pages.map((page) => (
                  <li
                    key={page.id}
                    className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-default py-2 first:border-t-0"
                  >
                    <Link
                      href={pageHref(page.id)}
                      className={`inline-flex min-h-8 min-w-0 flex-1 basis-40 items-center text-sm ${LINK}`}
                    >
                      <bdi>{pageName(page, t)}</bdi>
                    </Link>
                    <span className="text-xs text-muted">
                      <span aria-hidden="true">{COVERAGE_WORDS[page.coverage].shape}</span>{' '}
                      {t(COVERAGE_WORDS[page.coverage])}
                    </span>
                    <OpenPage url={page.url} />
                    <ActButton
                      act={archiveCompetitorPage.bind(null, page.id, !page.archived)}
                      className={`min-h-8 text-sm text-muted underline underline-offset-4 ${FOCUS}`}
                    >
                      {page.archived ? t('برگرداندن', 'Bring back') : t('کنار گذاشتن', 'Put away')}
                    </ActButton>
                  </li>
                ))}
              </ul>
            </div>
            <PageForm competitorId={one.id} />
            {!one.is_us && (
              <ActButton act={archiveCompetitor.bind(null, one.id, !one.archived)}>
                {one.archived
                  ? t('برگرداندن این رقیب', 'Bring this competitor back')
                  : t('کنار گذاشتن این رقیب', 'Put this competitor away')}
              </ActButton>
            )}
          </div>
        </details>
      ))}
    </>
  );
}
