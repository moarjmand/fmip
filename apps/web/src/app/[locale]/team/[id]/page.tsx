import { cache } from 'react';
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import type { MatchViewing, TeamPageFixture } from '@fmip/contracts';
import {
  AroundThem,
  ComingUp,
  CompetitionChips,
  RecentResults,
  RecordPanel,
  SquadCard,
  TopScorerCard,
} from '@/components/club-overview';
import {
  ClubBand,
  ClubFacts,
  FixturesPanel,
  NoNextMatch,
  ResultsPanel,
  SplitsPanels,
  SquadPanel,
} from '@/components/club-page';
import { CardFollow, EntityFollow, LiveFreshness } from '@/components/competition-page';
import type { FreshnessWords } from '@/components/freshness-stamp';
import { FounderAnalysisFeed } from '@/components/founder-analysis';
import { JsonLd } from '@/components/json-ld';
import { MatchesFreshness } from '@/components/matches-freshness';
import { NextMatchCard } from '@/components/next-match-card';
import { EntityNews } from '@/components/related-news';
import { TeamSeasonStatsPanel } from '@/components/team-season-stats';
import { TeamTransfersPanel } from '@/components/transfers';
import { Translated } from '@/components/translated';
import { Notice } from '@/components/ui';
import { message } from '@/i18n/messages';
import {
  fetchEntityNews,
  fetchFollowing,
  fetchForecastSummaries,
  fetchFounderFeed,
  fetchMe,
  fetchTeam,
  fetchTeamSeasonStats,
  fetchTeamTransfers,
  fetchViewingBatch,
} from '@/lib/api';
import { pageLocale, say } from '@/lib/competition';
import { type CardForecast, cardForecast } from '@/lib/score-card-products';
import { movedHref } from '@/lib/player';
import {
  notFoundMetadata,
  pageMetadata,
  readUnavailable,
  teamBreadcrumbJsonLd,
  teamJsonLd,
  unavailableMetadata,
} from '@/lib/seo';
import { sessionCookieHeader } from '@/lib/session';
import { type TeamTab, guestFollowHref, readTeamCompetition, readTeamTab } from '@/lib/team';
import { readStatsSeason } from '@/lib/team-season-stats';
import { readTerritoryQuery } from '@/lib/viewing';
import { pageTimeZone } from '@/lib/reader-time-zone-server';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The team, asked once per request: the metadata and the page share the
 * answer, so they never disagree and the API is read once (T-2067, as the
 * match page does since T-1536). Keyed by its arguments, all strings.
 */
const teamRead = cache((id: string, locale: string) => fetchTeam(id, locale));

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}): Promise<Metadata> {
  const { locale, id } = await params;
  const fallback = `${say(locale, 'teamPage.title')} · Stadiomind`;
  if (!UUID.test(id)) return notFoundMetadata(locale);
  const result = await teamRead(id, locale);
  // The club has its own card (`opengraph-image.tsx`, T-1826), never the brand one.
  if (readUnavailable(result)) return unavailableMetadata(fallback);
  // A 404 is titled as the page the reader sees (T-2195).
  if (!result.ok && result.status === 404) return notFoundMetadata(locale);
  if (!result.ok)
    return pageMetadata({ locale, path: `/team/${id}`, title: fallback, card: 'own' });
  const t = result.data.team;
  // The reader's name in the title; the canonical one in the description, so
  // both are on the page and neither pretends to be the other (T-303).
  return pageMetadata({
    locale,
    card: 'own',
    path: `/team/${t.id}`,
    title: `${t.localised_name ?? t.name} · Stadiomind`,
    description: say(locale, 'teamPage.metaDescription', { name: t.name }),
  });
}

/** The model's latest pre-kick-off forecast for the next match; `unreachable` when nobody answered. */
async function nextForecast(fixture: TeamPageFixture | null): Promise<CardForecast> {
  if (fixture === null) return { state: 'none' };
  const answer = await fetchForecastSummaries([fixture.id]);
  if (!answer.ok) return { state: 'unreachable' };
  const entry = answer.data.fixtures.find((e) => e.fixture_id === fixture.id);
  return cardForecast(entry?.pre_kickoff ?? null);
}

/**
 * The team page (blueprint 5.2, T-036), in the Stadiomind Club board
 * (T-1499, D-276; tabs since T-1386, D-204): following Day and Night, under
 * a band filled with the club's colour when one is known (the only place it
 * appears), with where the club stands at its end and follow beside the
 * tabs. It opens on the Overview -- the next match with the model's forecast
 * or "No forecast yet" and who broadcasts it, the recent results, the home
 * and away record, the founder's analysis and the news; beside them the
 * matches coming up, the top scorer, the squad with its coverage and the
 * table around the club -- and the other tabs hold every fixture with where
 * to watch it, every result, the squad by position with minutes, and home
 * and away. An unreachable API is said out loud. Its words come from the
 * catalogue (T-1304).
 *
 * T-1741 (D-362): the next-match card ends in "Make your pick" (to the match
 * page's pick card, until kick-off) and Follow; on a phone the band is one
 * row, so that card is on the first screen, and the ground, followers and
 * coach it leaves out are `ClubFacts` under the card.
 */
export default async function TeamPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale, id }, query] = await Promise.all([params, searchParams]);
  if (!UUID.test(id)) notFound();
  const tab: TeamTab = readTeamTab(query);
  const overview = tab === 'overview';
  const cookie = await sessionCookieHeader();
  const [result, me, following, founder, news, seasonStats, transfers] = await Promise.all([
    teamRead(id, locale),
    fetchMe(cookie),
    fetchFollowing(cookie),
    // The Overview's own modules; the other tabs do not ask for them.
    overview ? fetchFounderFeed({ team: id, limit: 3 }) : null,
    overview ? fetchEntityNews('team', id, locale) : null,
    // The provider's season statistics (T-1437): the Stats tab only.
    tab === 'stats' ? fetchTeamSeasonStats(id, readStatsSeason(query)) : null,
    // The provider's arrivals and departures (T-1440): the Squad tab only.
    tab === 'squad' ? fetchTeamTransfers(id, locale) : null,
  ]);
  // A club merged into another (T-2013, D-483): the survivor's page, for good (308).
  if (result.ok && result.data.moved_to !== undefined) {
    permanentRedirect(movedHref(`/${locale}/team/${result.data.moved_to}`, query));
  }
  if (!result.ok) {
    if (result.status === 404) notFound();
    return (
      <main data-mode="data" className="pb-16">
        <div className="page-frame flex flex-col gap-4 pt-8">
          <h1 className="text-2xl font-semibold">
            <Translated locale={locale} message="teamPage.title" />
          </h1>
          <Notice tone="danger" data-testid="team-unreachable">
            <Translated locale={locale} message="teamPage.unreachable" />
          </Notice>
        </div>
      </main>
    );
  }
  const page = result.data;
  const t = page.team;
  // The competition chosen on the chips (T-1764, D-379); an unknown or
  // another club's id is the default, the club's league.
  const chosen = readTeamCompetition(query, page.competitions);
  const { timeZone } = await pageTimeZone(locale, me);
  // Where each match can be watched (T-314): in the member's stored territory
  // or the one a guest carried here on the link. The Overview asks for the
  // next match only (its card); the Fixtures tab for the whole list, at once.
  const territory = readTerritoryQuery(query);
  const guestTerritory = me === null ? territory : undefined;
  const watchIds =
    tab === 'fixtures'
      ? page.fixtures.slice(0, 100).map((f) => f.id)
      : overview && page.next_match !== null
        ? [page.next_match.id]
        : [];
  const [viewing, forecast] = await Promise.all([
    watchIds.length > 0 ? fetchViewingBatch(watchIds, territory, cookie) : null,
    overview ? nextForecast(page.next_match) : null,
  ]);
  const answers = new Map<string, MatchViewing>(
    viewing !== null && viewing.ok ? viewing.data.fixtures.map((v) => [v.fixture_id, v]) : [],
  );
  const l = pageLocale(locale);
  const freshnessWords: FreshnessWords = {
    'freshness.checked': message(l, 'freshness.checked'),
    'freshness.behind': message(l, 'freshness.behind'),
  };
  // The moment this answer is rendered: how old a live list's last change is (rule 4).
  const now = new Date().getTime();
  const liveFreshness = (fixtures: readonly TeamPageFixture[]) => (
    <LiveFreshness
      fixtures={fixtures}
      checkedAt={page.last_updated_at}
      now={now}
      locale={locale}
      words={freshnessWords}
    />
  );

  return (
    <main data-mode="data" className="pb-16" data-testid="team-page" data-tab={tab}>
      <JsonLd data={[teamJsonLd(locale, t), teamBreadcrumbJsonLd(locale, t)]} />
      <ClubBand
        page={page}
        locale={locale}
        timeZone={timeZone}
        tab={tab}
        territory={guestTerritory}
        chosen={chosen}
        // A guest's Follow is on the next-match card (T-1741): on a phone the
        // band leaves its own out. A member keeps the band's, which also
        // holds "stop following" and the push offer.
        followOnCard={overview && page.next_match !== null && me === null}
        follow={
          <EntityFollow
            locale={locale}
            entityType="team"
            entityId={t.id}
            name={t.localised_name ?? t.name}
            signedIn={me !== null}
            following={following}
            followingKey="teamPage.follow.following"
            unreachableKey="teamPage.follow.unreachable"
          />
        }
      />
      <div className="page-frame flex flex-col gap-5 pt-6">
        {overview && (
          // The Club board's two columns (D-263): the main one wraps above the
          // side one on narrow screens, the next match first.
          <div className="flex flex-wrap items-start gap-5">
            <div className="flex min-w-0 flex-[999_1_40rem] flex-col gap-5">
              {page.next_match === null ? (
                <NoNextMatch locale={locale} />
              ) : (
                <NextMatchCard
                  fixture={page.next_match}
                  forecast={forecast ?? { state: 'none' }}
                  viewing={
                    viewing !== null && viewing.ok
                      ? (answers.get(page.next_match.id) ?? null)
                      : null
                  }
                  locale={locale}
                  timeZone={timeZone}
                  now={now}
                  follow={
                    <CardFollow
                      locale={locale}
                      entityType="team"
                      entityId={t.id}
                      signedIn={me !== null}
                      following={following}
                      followingKey="teamPage.follow.following"
                      guestHref={guestFollowHref(locale, t.id)}
                    />
                  }
                />
              )}
              {/* What the phone's one-row band leaves out (T-1741): under the next match. */}
              <ClubFacts page={page} locale={locale} timeZone={timeZone} />
              <RecentResults page={page} locale={locale} timeZone={timeZone} />
              {/* The club's competitions (T-1764, D-379): they switch the band, this card and the top scorer. */}
              <CompetitionChips
                page={page}
                locale={locale}
                chosen={chosen}
                territory={guestTerritory}
              />
              <RecordPanel page={page} locale={locale} chosen={chosen} />
              {founder?.ok === true && founder.data.analyses.length > 0 && (
                <div className="rounded-card border border-default bg-surface p-4 sm:p-5 [&_h2]:text-sm [&_h2]:font-extrabold">
                  <FounderAnalysisFeed
                    analyses={founder.data.analyses}
                    locale={locale}
                    timeZone={timeZone}
                    heading={say(locale, 'teamPage.founderHeading', { name: t.name })}
                  />
                </div>
              )}
              {/* The news module's own heading, set in the cards' style. */}
              <div className="rounded-card border border-default bg-surface p-4 sm:p-5 [&_h2]:text-base [&_h2]:font-extrabold">
                <EntityNews
                  locale={locale}
                  timeZone={timeZone}
                  news={news?.ok === true ? news.data : null}
                />
              </div>
            </div>
            <div className="flex min-w-0 flex-[1_1_21rem] flex-col gap-5">
              <ComingUp
                page={page}
                locale={locale}
                timeZone={timeZone}
                territory={guestTerritory}
                freshness={liveFreshness(
                  page.next_match === null ? page.fixtures : [page.next_match, ...page.fixtures],
                )}
              />
              <TopScorerCard page={page} locale={locale} chosen={chosen} />
              <SquadCard page={page} locale={locale} />
              <AroundThem page={page} locale={locale} />
            </div>
          </div>
        )}
        {tab === 'fixtures' && (
          <FixturesPanel
            page={page}
            locale={locale}
            timeZone={timeZone}
            viewing={answers}
            signedIn={me !== null}
            territory={guestTerritory}
            freshness={liveFreshness(page.fixtures)}
          />
        )}
        {tab === 'results' && <ResultsPanel page={page} locale={locale} timeZone={timeZone} />}
        {tab === 'squad' && <SquadPanel page={page} locale={locale} full />}
        {tab === 'squad' && transfers?.ok === true && (
          <TeamTransfersPanel data={transfers.data} locale={locale} timeZone={timeZone} />
        )}
        {tab === 'stats' && (
          <>
            <SplitsPanels page={page} locale={locale} />
            {seasonStats?.ok === true && (
              <TeamSeasonStatsPanel
                data={seasonStats.data}
                teamId={t.id}
                locale={locale}
                timeZone={timeZone}
              />
            )}
          </>
        )}
        {/* The other tabs: the phone's facts after the tab's own content. */}
        {!overview && <ClubFacts page={page} locale={locale} timeZone={timeZone} />}
        {/* What the time is of: the club's matches, checked and changed (T-1633, D-296). */}
        <p className="text-xs text-muted" data-testid="team-updated">
          {page.last_updated_at === null ? (
            <Translated locale={locale} message="competitionPage.noData" />
          ) : (
            <MatchesFreshness
              changedAt={page.last_updated_at}
              checkedAt={page.last_checked_at}
              locale={locale}
              timeZone={timeZone}
              now={now}
            />
          )}
        </p>
      </div>
    </main>
  );
}
