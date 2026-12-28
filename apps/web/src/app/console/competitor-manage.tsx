import type { CompetitorsResponse } from '@fmip/contracts';
import { useT } from '#console-t';
import { archiveCompetitor, archiveCompetitorPage } from '@/lib/console-competitor-actions';
import { plural } from '@/lib/console-lang';
import { ActButton, CompetitorForm, PageForm } from './competitor-forms';
import { Name, OpenPage } from './competitor-parts';
import {
  COVERAGE_WORDS,
  FIELD_WORDS,
  FOCUS,
  LINK,
  megabytes,
  pageHref,
  pageName,
} from './competitor-words';
import { ConsoleLink as Link } from './console-link';
import { Card } from './ui';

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
