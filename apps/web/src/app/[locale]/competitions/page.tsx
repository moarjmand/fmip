import type { Metadata } from 'next';
import { loadCompetitionsMenu, menuFrameWords } from '@/components/competitions-menu';
import { CompetitionsMenuBody } from '@/components/competitions-menu-panel';
import { MessageText } from '@/components/message-text';
import { shellReader } from '@/components/site-header';
import { Translated } from '@/components/translated';
import { Notice } from '@/components/ui';
import { say } from '@/lib/competition';
import { directoryFilter } from '@/lib/competitions-directory';
import { readerTimeZone } from '@/lib/reader-time-zone';
import { pageMetadata } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  return pageMetadata({
    locale,
    path: '/competitions',
    title: `${say(locale, 'competitions.title')} · Stadiomind`,
    description: say(locale, 'competitions.metaDescription'),
  });
}

/**
 * All competitions (T-1433): every league and cup we follow, from our own API
 * (`GET /competitions/directory`), by region, each with what it is doing today
 * in the reader's zone -- the list the header's menu opens (T-1643, D-301),
 * with the filter and the All / Today / Live toggles on top. One list at every
 * width since T-2293 (D-579): one column on a phone, where the Leagues tab
 * lands, two from 768px and three from 1280px. `?q=` and the older
 * `?country=` open it filtered, without a script too. An unreachable API is
 * said out loud, never shown as an empty list, and an empty catalogue says
 * that nothing is followed yet (rule 3).
 */
export default async function CompetitionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale }, query, { session, guest }] = await Promise.all([
    params,
    searchParams,
    shellReader(),
  ]);
  // The menu's answers (shared for a few seconds, as the header's are): the
  // directory, and today's scores in the reader's zone.
  const timeZone = readerTimeZone(locale, session?.user ?? null, guest);
  const { directory, view: menu } = await loadCompetitionsMenu(locale, timeZone);
  const frame = menuFrameWords(locale);

  return (
    <main className="page-frame flex flex-col gap-6 py-8">
      <header className="flex flex-col gap-2">
        <h1 className="border-s-4 border-s-accent ps-4 text-2xl font-semibold" data-testid="title">
          <Translated locale={locale} message="competitions.title" />
        </h1>
        <p className="text-muted">
          <Translated locale={locale} message="competitions.lead" />
        </p>
      </header>

      {directory === null ? (
        <Notice tone="danger" data-testid="competitions-unreachable">
          <Translated locale={locale} message="competitions.unreachable" />
        </Notice>
      ) : menu === null ? (
        <p className="text-muted" data-testid="competitions-empty">
          <Translated locale={locale} message="competitions.empty" />
        </p>
      ) : (
        <section data-testid="competitions-list">
          <CompetitionsMenuBody
            view={menu}
            layout="stack"
            filter={frame.filter}
            show={frame.show}
            headingLevel={2}
            page={{
              action: `/${locale}/competitions`,
              filter: directoryFilter(directory, query),
            }}
            head={
              <p className="w-full text-xs text-muted" data-testid="competitions-menu-counts">
                <MessageText message={menu.counts} />
              </p>
            }
          />
          <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
            <p data-testid="competitions-menu-note">
              <MessageText message={menu.note} />
            </p>
            {menu.stamp}
          </div>
        </section>
      )}
    </main>
  );
}
