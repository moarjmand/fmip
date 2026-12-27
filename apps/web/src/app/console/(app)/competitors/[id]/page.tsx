import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { CompetitorPicture } from '@fmip/contracts';
import { competitorKeepDays } from '@fmip/contracts/console';
import { AddPicture } from '../../../competitor-add';
import { ActButton, PageEditForm, RemovePictureForm } from '../../../competitor-forms';
import { NoteLine } from '../../../competitor-note-line';
import { Coverage } from '../../../competitor-coverage';
import { Name, OpenPage, Thumb, kindWords } from '../../../competitor-parts';
import { PickButton, PickThese, PickTray } from '../../../competitor-picks';
import { PictureViewer } from '../../../competitor-viewer';
import {
  ADD_FORM,
  DEVICE_WORDS,
  FOCUS,
  LINK,
  competitorsHref,
  dayWithYear,
  nameOf,
  pageHref,
  pageName,
  pictureWords,
  tehranDay,
} from '../../../competitor-words';
import { ConsoleLink as Link } from '../../../console-link';
import { Card, PageTitle } from '../../../ui';
import { archiveCompetitorPage, askForPicture } from '@/lib/console-competitor-actions';
import { consoleBase } from '@/lib/console-base';
import { consoleCompetitorPage } from '@/lib/console-competitors';
import { consoleT } from '@/lib/console-t-server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('رقیب‌ها', 'Competitors') };
}

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** One page of a competitor (T-2376, D-620): its pictures in time, and what was noted on them. */
export default async function ConsoleCompetitorPage({ params, searchParams }: Props) {
  const t = await consoleT();
  const [{ id }, query, base] = await Promise.all([params, searchParams, consoleBase()]);
  const answer = await consoleCompetitorPage(id);
  if (!answer.ok && answer.status === 404) notFound();
  if (!answer.ok)
    return (
      <>
        <PageTitle>{t('رقیب‌ها', 'Competitors')}</PageTitle>
        <Card>
          <p role="alert" className="text-sm text-danger">
            {t(
              'این صفحه خوانده نشد؛ کمی بعد دوباره باز کنید.',
              'This page could not be read; open it again shortly.',
            )}
          </p>
        </Card>
      </>
    );
  const { competitor, page, pictures } = answer.data;
  const kept = pictures.filter((one) => one.state === 'kept');
  const gone = pictures.filter((one) => one.state !== 'kept');
  const shown = kept.find((one) => one.id === query['picture']) ?? kept[0] ?? null;
  // A link to one that is gone never passes another off as it.
  const asked = gone.some((one) => one.id === query['picture']);
  const say = (one: CompetitorPicture): string => pictureWords(competitor, page, one, t);
  // The two newest of one width: what changed since last time, in one press.
  const twins = kept.filter((one) => one.device === (shown ?? kept[0])?.device).slice(0, 2);
  const canAdd = page.mode === 'by_hand' && !page.archived;
  return (
    <>
      <nav aria-label={t('بازگشت', 'Back')}>
        <Link
          href={competitorsHref()}
          className={`inline-flex min-h-8 items-center text-sm ${LINK}`}
        >
          {t('همه‌ی رقیب‌ها', 'All competitors')}
        </Link>
      </nav>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-bold text-fg">
          <Name one={competitor} />
          {t.comma}
          <bdi>{pageName(page, t)}</bdi>
        </h1>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <OpenPage url={page.url} />
          <span className="text-xs text-muted">{t(kindWords(page))}</span>
          <Coverage page={page} picture={shown} />
        </div>
        {page.archived && (
          <p className="text-sm text-muted">
            {t('این صفحه کنار گذاشته شده است.', 'This page is put away.')}
          </p>
        )}
      </div>

      {asked && (
        <p className="text-sm text-muted">
          {shown === null
            ? t(
                'عکسی که باز کردید دیگر نیست؛ توضیح و یادداشت‌هایش پایین همین صفحه مانده است.',
                'The picture you opened is gone; its note and remarks are still further down this page.',
              )
            : t(
                'عکسی که باز کردید دیگر نیست؛ توضیح و یادداشت‌هایش پایین همین صفحه مانده است. این تازه‌ترین عکس صفحه است.',
                'The picture you opened is gone; its note and remarks are still further down this page. This is the newest one.',
              )}
        </p>
      )}
      {shown !== null && (
        <PictureViewer
          key={shown.id}
          base={base}
          picture={shown}
          words={say(shown)}
          seen={say(shown)}
          tools={
            <>
              <PickButton id={shown.id} words={say(shown)} className="min-h-touch px-3" />
              {canAdd && (
                <a
                  href={`#${ADD_FORM}`}
                  className={`inline-flex min-h-touch items-center rounded-control border border-strong bg-surface px-3 text-xs font-bold text-fg hover:bg-surface-raised ${FOCUS}`}
                >
                  {t('عکس تازه', 'New picture')} <span aria-hidden="true">&nbsp;↓</span>
                </a>
              )}
            </>
          }
        />
      )}

      {kept.length > 1 && (
        <section aria-labelledby="in-time" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="in-time" className="text-base font-bold text-fg">
              {t('در گذر زمان', 'In time')}
            </h2>
            <PickThese picks={twins.map((one) => ({ id: one.id, words: say(one) }))}>
              {t('انتخاب دو عکس آخر', 'Choose the last two')}
            </PickThese>
          </div>
          <ol className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-2 md:mx-0 md:px-0">
            {kept.map((one) => (
              <li key={one.id} className="flex w-28 flex-none flex-col gap-1.5">
                <Link
                  href={pageHref(page.id, one.id)}
                  scroll={false}
                  aria-current={one.id === shown?.id ? 'true' : undefined}
                  className={`block overflow-hidden rounded-control border-2 ${FOCUS} ${one.id === shown?.id ? 'border-brand' : 'border-default hover:border-strong'}`}
                >
                  <Thumb base={base} picture={one} words={say(one)} />
                </Link>
                <span className="text-xs text-muted">
                  {t.when(one.seen_on, false)}
                  {t.comma}
                  {t(DEVICE_WORDS[one.device])}
                </span>
                <PickButton id={one.id} words={say(one)} className="self-start" />
              </li>
            ))}
          </ol>
        </section>
      )}

      {canAdd ? (
        <div id={ADD_FORM} className="scroll-mt-20">
          <Card
            title={
              shown === null
                ? t('اولین عکس این صفحه', 'The first picture of this page')
                : t('افزودن عکس تازه', 'Add a new picture')
            }
          >
            <AddPicture
              key={page.id}
              base={base}
              pageId={page.id}
              url={page.url}
              today={tehranDay(answer.data.generated_at)}
              keepDays={competitorKeepDays(page.kind)}
              showing={shown?.id ?? null}
              account={page.topic === 'account'}
            />
          </Card>
        </div>
      ) : (
        !page.archived && (
          <Card>
            <p className="text-sm text-muted">
              {t(
                'از این صفحه فقط لینک نگه می‌داریم، چون شرط‌های خودش نگه داشتن عکس را روشن اجازه نمی‌دهد.',
                'We keep the link alone, since the page’s own terms do not clearly allow keeping a picture.',
              )}{' '}
              {page.terms_note !== null && <bdi>{page.terms_note}</bdi>}
            </p>
          </Card>
        )
      )}

      <div className="flex flex-col gap-3">
        {canAdd && (
          <ActButton act={askForPicture.bind(null, page.id, page.due?.why !== 'asked')}>
            {page.due?.why === 'asked'
              ? t('عکس تازه لازم نیست', 'No new picture is needed')
              : t('عکس تازه لازم است', 'Ask for a new picture')}
          </ActButton>
        )}
        {gone.length > 0 && (
          <details open={asked} className="rounded-card border border-default bg-surface">
            <summary
              className={`flex min-h-12 cursor-pointer items-center px-4 text-sm text-fg marker:content-none ${FOCUS}`}
            >
              {t(
                `${t.n(gone.length)} عکس قدیمی که دیگر نیست`,
                `${gone.length} older, no longer kept`,
              )}
            </summary>
            <ul className="flex flex-col gap-4 border-t border-default p-4">
              {gone.map((one) => (
                <li key={one.id} className="flex flex-col gap-2 text-sm">
                  <p className="text-muted">
                    {dayWithYear(one.seen_on, t)}
                    {t.comma}
                    {t(DEVICE_WORDS[one.device])}
                    {t.comma}
                    {one.state === 'expired'
                      ? t('مدت نگهداری تمام شد', 'kept as long as it may be')
                      : t(
                          <>
                            <bdi>{one.removed_by}</bdi> برداشت: <bdi>{one.removed_why}</bdi>
                          </>,
                          <>
                            taken away by <bdi>{one.removed_by}</bdi>: <bdi>{one.removed_why}</bdi>
                          </>,
                        )}
                  </p>
                  <p className="break-words text-fg" dir="auto">
                    {one.note}
                  </p>
                  {one.notes.map((note) => (
                    <NoteLine key={note.id} note={note} />
                  ))}
                </li>
              ))}
            </ul>
          </details>
        )}
        <details className="rounded-card border border-default bg-surface">
          <summary
            className={`flex min-h-12 cursor-pointer items-center px-4 text-sm text-fg marker:content-none ${FOCUS}`}
          >
            {t('تنظیم این صفحه', 'Settings of this page')}
          </summary>
          <div className="flex flex-col gap-6 border-t border-default p-4">
            <PageEditForm page={page} />
            {page.terms_read_on !== null && (
              <p className="text-xs text-muted">
                {t(
                  <>
                    شرط‌ها را <bdi>{page.terms_read_by}</bdi> در {t.when(page.terms_read_on, false)}{' '}
                    خوانده است.
                  </>,
                  <>
                    <bdi>{page.terms_read_by}</bdi> read the terms on{' '}
                    {t.when(page.terms_read_on, false)}.
                  </>,
                )}
              </p>
            )}
            {shown !== null && <RemovePictureForm picture={shown} />}
            <ActButton act={archiveCompetitorPage.bind(null, page.id, !page.archived)}>
              {page.archived
                ? t('برگرداندن این صفحه', 'Bring this page back')
                : t(`کنار گذاشتن این صفحه‌ی ${nameOf(competitor, t)}`, 'Put this page away')}
            </ActButton>
          </div>
        </details>
      </div>
      <PickTray base={base} />
    </>
  );
}
