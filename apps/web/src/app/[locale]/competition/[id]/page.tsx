import { cache } from 'react';
import type { Metadata } from 'next';
import Link from '@/components/ui/link';
import { notFound } from 'next/navigation';
import type {
  CompetitionPage as Page,
  Covered,
  KnockoutRoundKey,
  SeasonFixture,
  TableCount,
} from '@fmip/contracts';
import { MAX_FORECAST_FIXTURES } from '@fmip/contracts';
import {
  BOARDS,
  BoardList,
  CompetitionFollow,
  CoveragePanel,
  LeagueNumbersPanel,
  QualifyingNote,
  ProviderTotalsNote,
  ScorerList,
  ZoneLegend,
  hasConferenceZones,
} from '@/components/competition-page';
import type { FreshnessWords } from '@/components/freshness-stamp';
import { FounderAnalysisFeed } from '@/components/founder-analysis';
import { JsonLd } from '@/components/json-ld';
import { KnockoutBracket } from '@/components/knockout-bracket';
import { EntityNews } from '@/components/related-news';
import {
  ConferenceTables,
  GroupTables,
  OverallFold,
  showsLeagueTable,
} from '@/components/standings-table';
import { Translated } from '@/components/translated';
import { Notice } from '@/components/ui';
import { localDigits } from '@/i18n/format';
import { message } from '@/i18n/messages';
import {
  fetchCompetition,
  fetchCompetitionTable,
  fetchEntityNews,
  fetchFollowing,
  fetchForecastSummaries,
  fetchFounderFeed,
  fetchMe,
  fetchModelAccuracy,
} from '@/lib/api';
import {
  competitionQuery,
  leadersHref,
  pageLocale,
  readMinMinutesParam,
  readSeasonParam,
  liveForTable,
  nextMatches,
  say,
  withKnownZones,
} from '@/lib/competition';
import { readStageParam } from '@/lib/bracket';
import {
  type CompetitionTab,
  type LeagueModel,
  availableTabs,
  catchUpsOver,
  currentMatchweek,
  defaultRound,
  hasPartTables,
  partTableOf,
  hasTable,
  lastResultDay,
  leagueModel,
  leagueNumbers,
  matchList,
  readRoundParam,
  readTabParam,
  readTableParam,
  readViewParam,
  resultsBefore,
  roundHref,
  seasonOutlook,
  seasonRounds,
  stageHref,
  stillToCome,
  tabHref,
  tableMissing,
} from '@/lib/competition-overview';
import { type CardForecast, cardForecast } from '@/lib/score-card-products';
import {
  competitionBreadcrumbJsonLd,
  competitionJsonLd,
  notFoundMetadata,
  pageMetadata,
  readUnavailable,
  unavailableMetadata,
} from '@/lib/seo';
import { sessionCookieHeader } from '@/lib/session';
import { pageTimeZone } from '@/lib/reader-time-zone-server';
import {
  Card,
  CatchUpCard,
  CoveredCard,
  Empty,
  MatchesTab,
  MatchweekCard,
  ModelCard,
  ModelMonths,
  ResultsCard,
  SeasonOutlookLine,
  SwitchedTable,
  TableCard,
  TableLiveLine,
  TableMissingCard,
} from './competition-cards';
import { CompetitionHeader } from './competition-header';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The competition with the query the page asks for, asked once per request: the metadata and the page share the
 * answer, so they never disagree and the API is read once (T-2067, as the
 * match page does since T-1536). Keyed by its arguments, all strings.
 */
const competitionRead = cache((id: string, query: string, locale: string) =>
  fetchCompetition(id, query, locale),
);

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const [{ locale, id }, query] = await Promise.all([params, searchParams]);
  const fallback = `${say(locale, 'competitionPage.title')} · Stadiomind`;
  // A 404 is titled as the page the reader sees (T-2195); Next also applies a page's
  // own metadata in the browser, after the not-found file's head.
  if (!UUID.test(id)) return notFoundMetadata(locale);
  const season = readSeasonParam(query);
  const result = await competitionRead(
    id,
    competitionQuery(season, readMinMinutesParam(query)),
    locale,
  );
  // The competition has its own card (`opengraph-image.tsx`), never the brand one.
  if (readUnavailable(result)) return unavailableMetadata(fallback);
  if (!result.ok && result.status === 404) return notFoundMetadata(locale);
  if (!result.ok) {
    return pageMetadata({ locale, path: `/competition/${id}`, title: fallback, card: 'own' });
  }
  const c = result.data.competition;
  // The current season is the canonical page; an older season is its own URL.
  const path = result.data.season.is_current
    ? `/competition/${c.id}`
    : `/competition/${c.id}?season=${result.data.season.id}`;
  // The season in the page's digits, as the header draws it (D-193).
  const seasonLabel = localDigits(locale, result.data.season.label);
  return pageMetadata({
    locale,
    card: 'own',
    path,
    title: `${c.localised_name ?? c.name} ${seasonLabel} · Stadiomind`,
    description: say(locale, 'competitionPage.metaDescription', {
      name: c.localised_name ?? c.name,
      season: seasonLabel,
    }),
  });
}

/**
 * The model's latest pre-kick-off forecast for each of these matches: one
 * request for all of them (at most `MAX_FORECAST_FIXTURES`), never one per
 * match. A request that fails marks every match `unreachable`, which the row
 * says in words (rule 3).
 */
async function forecastsFor(ids: string[]): Promise<Record<string, CardForecast>> {
  if (ids.length === 0) return {};
  const answer = await fetchForecastSummaries(ids);
  const found = new Map(
    answer.ok ? answer.data.fixtures.map((e) => [e.fixture_id, e.pre_kickoff]) : [],
  );
  return Object.fromEntries(
    ids.map((id) => [
      id,
      answer.ok ? cardForecast(found.get(id) ?? null) : ({ state: 'unreachable' } as const),
    ]),
  );
}

/**
 * The competition page (blueprint 5.1, T-035) in the Stadiomind design
 * (T-1498, D-274): the header with the season menu, follow and the section
 * tabs, then the tab. The Overview is the canvas's: the full table with the
 * form, and beside it the day's matches with the model's percentages, the
 * latest results and the model in this league with its coverage badge; the
 * season's coverage closes it. Table, Matches, Players, the model's months
 * and News are tabs of their own. Every module states its coverage; none is
 * drawn as if it had data it does not (rule 3). An unreachable API is said
 * out loud.
 */
export default async function CompetitionPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale, id }, query] = await Promise.all([params, searchParams]);
  if (!UUID.test(id)) notFound();
  const seasonParam = readSeasonParam(query);
  const minMinutes = readMinMinutesParam(query);
  const requested = readTabParam(query);
  const counts = readTableParam(query);
  const cookie = await sessionCookieHeader();
  const [result, me, following, founder, news, accuracy, part] = await Promise.all([
    competitionRead(id, competitionQuery(seasonParam, minMinutes), locale),
    fetchMe(cookie),
    fetchFollowing(cookie),
    // Each tab asks only for its own modules.
    requested === 'news' ? fetchFounderFeed({ competition: id, limit: 3 }) : null,
    requested === 'news' ? fetchEntityNews('competition', id, locale) : null,
    // The league's own figures only: no calibration is read (T-1751).
    requested === 'overview' || requested === 'model'
      ? fetchModelAccuracy('month', { calibration: false })
      : null,
    requested === 'table' && counts !== 'all'
      ? fetchCompetitionTable(id, locale, { season: seasonParam, counts })
      : null,
  ]);
  if (!result.ok) {
    if (result.status === 404) notFound();
    return (
      <main data-mode="data" className="pb-16">
        <div className="page-frame flex flex-col gap-4 pt-8">
          <h1 className="text-2xl font-extrabold font-stretch-semi-expanded">
            <Translated locale={locale} message="competitionPage.title" />
          </h1>
          <Notice tone="danger" data-testid="competition-unreachable">
            <Translated locale={locale} message="competitionPage.unreachable" />
          </Notice>
        </div>
      </main>
    );
  }
  // A zone kind this web has no words for is dropped, never thrown on (code review, 2026-11-07).
  const page = withKnownZones(result.data);
  const { timeZone } = await pageTimeZone(locale, me);
  const tabs = availableTabs(page);
  const tab: CompetitionTab = tabs.includes(requested) ? requested : 'overview';
  // The moment this answer is rendered: what the round shown and a live list's age count from (rule 4).
  const now = new Date().getTime();
  // The Overview's round (T-1636, D-298): the one being played or played
  // next, or the one `?round=` names; the latest results are the day before
  // the round the page opens on while it has a match to play (`resultsBefore`).
  const rounds =
    tab === 'overview' || tab === 'matches' ? seasonRounds(locale, page, timeZone) : [];
  const opening = defaultRound(rounds);
  const asked = readRoundParam(query, rounds.length);
  const round = asked === null ? opening : (rounds[asked - 1] ?? opening);
  // The Matches tab, one round of one list at a time (T-1762, D-378).
  const list = tab === 'matches' ? matchList(readViewParam(query), rounds, page, asked) : null;
  // The model is asked only about matches being played or still to come
  // (`stillToCome`, T-1710): a postponed, cancelled or awaiting one has no slot.
  const asking = (fixtures: readonly SeasonFixture[]) =>
    forecastsFor(
      fixtures
        .filter(stillToCome)
        .slice(0, MAX_FORECAST_FIXTURES)
        .map((f) => f.id),
    );
  // The matches put off from earlier rounds that come first (T-2393, D-640),
  // beside the round the page opens on.
  const catchUps = catchUpsOver(tab, rounds, round, list);
  const [forecasts, catchUpForecasts] = await Promise.all([
    tab === 'overview' && round !== null
      ? asking(round.fixtures)
      : list !== null && list.view === 'upcoming'
        ? asking(list.fixtures)
        : {},
    asking(catchUps.map((m) => m.fixture)),
  ]);
  // Only the months of the season on the page (T-1556, D-278): an older season
  // never shows this month's record.
  const model = leagueModel(
    accuracy?.ok === true ? accuracy.data : null,
    page.competition.id,
    page.season,
  );
  const l = pageLocale(locale);
  const freshnessWords: FreshnessWords = {
    'freshness.checked': message(l, 'freshness.checked'),
    'freshness.behind': message(l, 'freshness.behind'),
  };
  const ctx = { page, locale, timeZone, now, freshnessWords };
  // A cup with no table has nothing at the top of its Overview (D-378's D12).
  const tables =
    tab === 'overview' ? TableModules({ page, locale, timeZone, now, brief: true }) : null;
  const catchUpCard = <CatchUpCard {...ctx} matches={catchUps} forecasts={catchUpForecasts} />;
  // What comes next when no match is near (T-2009): a stored kick-off further
  // away, that none is scheduled, or that the season is over; nothing when one is.
  const outlook = tab === 'overview' ? seasonOutlook(page, now) : null;

  return (
    <main data-mode="data" className="pb-16" data-testid="competition-page" data-tab={tab}>
      <JsonLd data={[competitionJsonLd(locale, page), competitionBreadcrumbJsonLd(locale, page)]} />
      <CompetitionHeader
        page={page}
        locale={locale}
        tab={tab}
        tabs={tabs}
        minMinutes={minMinutes}
        matchweek={currentMatchweek(locale, page)}
        follow={
          <CompetitionFollow
            locale={locale}
            competitionId={page.competition.id}
            name={page.competition.localised_name ?? page.competition.name}
            signedIn={me !== null}
            following={following}
          />
        }
      />
      <div className="page-frame flex flex-col gap-5 pt-5 sm:pt-6">
        {tab === 'overview' && (
          <>
            <div className="flex flex-wrap items-start gap-5 lg:gap-6">
              {tables !== null && (
                <div className="flex min-w-0 flex-[999_1_40rem] flex-col gap-5">{tables}</div>
              )}
              <div className="flex min-w-0 flex-[1_1_21rem] flex-col gap-5">
                {catchUpCard}
                <MatchweekCard
                  {...ctx}
                  rounds={rounds}
                  round={round}
                  href={(n) => roundHref(locale, page.competition.id, page.season, n)}
                  forecasts={forecasts}
                  intro={
                    outlook === null || outlook.state === 'soon' ? undefined : (
                      <SeasonOutlookLine
                        outlook={outlook}
                        locale={locale}
                        timeZone={timeZone}
                        // The round shown, or the card over it, already heads
                        // the next match's day: the date is said once, there
                        // (review of #1015).
                        dateShown={
                          outlook.state === 'next' &&
                          [...(round?.fixtures ?? []), ...catchUps.map((m) => m.fixture)].some(
                            (f) => f.kickoff_at === outlook.at,
                          )
                        }
                      />
                    )
                  }
                />
                <ResultsCard
                  day={lastResultDay(
                    page,
                    timeZone,
                    resultsBefore(opening, page, timeZone, rounds),
                  )}
                  locale={locale}
                  timeZone={timeZone}
                />
                <ModelCard
                  model={model}
                  locale={locale}
                  timeZone={timeZone}
                  pastSeason={!page.season.is_current}
                  more={{
                    href: tabHref(locale, page.competition.id, page.season, 'model'),
                    label: 'competitionPage.model.more',
                  }}
                />
              </div>
            </div>
            <CoveragePanel page={page} locale={locale} timeZone={timeZone} now={now} />
          </>
        )}
        {tab === 'table' && (
          <TableTab
            {...ctx}
            stage={readStageParam(query, page.bracket)}
            counts={counts}
            part={partTableOf(part?.ok === true ? part.data : null, counts, page.season.id)}
          />
        )}
        {list !== null && (
          <MatchesTab
            {...ctx}
            rounds={rounds}
            list={list}
            forecasts={forecasts}
            before={catchUpCard}
          />
        )}
        {tab === 'players' && <PlayersTab page={page} locale={locale} timeZone={timeZone} />}
        {tab === 'model' && (
          <ModelTab
            model={model}
            locale={locale}
            timeZone={timeZone}
            pastSeason={!page.season.is_current}
          />
        )}
        {tab === 'news' && (
          <NewsTab
            page={page}
            locale={locale}
            timeZone={timeZone}
            founder={founder?.ok === true ? founder.data.analyses : []}
            news={news?.ok === true ? news.data : null}
          />
        )}
      </div>
    </main>
  );
}

interface TabProps {
  page: Page;
  locale: string;
  timeZone: string;
  now: number;
  freshnessWords: FreshnessWords;
}

/**
 * The season's tables (T-1336): the league table when it has rows or no
 * group stage, every group's table when there is one. A league split into
 * conferences (T-1672, D-319) shows its conference tables first and the
 * overall table below them. A cup played only in knockout rounds has no
 * table and nothing is drawn for one (D-378's D12: no table is not data we
 * lack); a continental cup whose league-phase or group table we do not hold
 * says so in a line (D13); friendlies keep their sentence (T-1559).
 */
function TableModules({
  page,
  locale,
  timeZone,
  now,
  brief = false,
}: {
  page: Page;
  locale: string;
  timeZone: string;
  now: number;
  /** The overview's copy: a phone shows the ranking columns and links to the Table tab (T-2272). */
  brief?: boolean;
}) {
  const fullTableHref = brief
    ? tabHref(locale, page.competition.id, page.season, 'table')
    : undefined;
  if (!hasTable(page)) {
    if (tableMissing(page)) return <TableMissingCard locale={locale} />;
    if (page.competition.kind !== 'friendly') return null;
    return (
      <Card testId="no-table" title={say(locale, 'competitionPage.tab.table')}>
        <Empty testId="no-table" locale={locale}>
          <Translated locale={locale} message="competitionPage.noTableFriendly" />
        </Empty>
      </Card>
    );
  }
  const conferences = page.conference_tables;
  return (
    <>
      {conferences !== null && (
        <CoveredCard
          testId="conference-tables"
          title={<Translated locale={locale} message="competitionPage.conferenceTables" />}
          module={conferences}
          locale={locale}
          timeZone={timeZone}
          footer={
            (conferences.data ?? []).some((c) => c.rows.length > 0) &&
            (hasConferenceZones(page.zones) || liveForTable(page, now) > 0) ? (
              <>
                <TableLiveLine page={page} locale={locale} now={now} />
                {hasConferenceZones(page.zones) && (
                  <ZoneLegend locale={locale} zones={page.zones} tables="conferences" />
                )}
              </>
            ) : undefined
          }
        >
          {(data) => (
            <ConferenceTables
              conferences={data}
              locale={locale}
              zones={page.zones}
              next={{ of: nextMatches(page.fixtures, now), timeZone }}
            />
          )}
        </CoveredCard>
      )}
      {showsLeagueTable(page) &&
        (conferences === null ? (
          <TableCard
            page={page}
            locale={locale}
            timeZone={timeZone}
            now={now}
            fullTableHref={fullTableHref}
          />
        ) : (
          // Beside the conference tables the overall table folds (T-1760, D-377).
          <OverallFold locale={locale} clubs={(page.table.data ?? []).length}>
            <TableCard page={page} locale={locale} timeZone={timeZone} now={now} overall />
          </OverallFold>
        ))}
      {page.group_tables !== null && (
        <CoveredCard
          testId="group-tables"
          title={<Translated locale={locale} message="competitionPage.groupTables" />}
          module={page.group_tables}
          locale={locale}
          timeZone={timeZone}
        >
          {(groups) => <GroupTables groups={groups} locale={locale} />}
        </CoveredCard>
      )}
    </>
  );
}

/**
 * The Table tab: every table (or the line that a cup's is not held), a
 * continental cup's knockout rounds (T-630; one round at a time on a phone,
 * `?stage=`, T-1763), and the season in figures.
 */
function TableTab({
  page,
  locale,
  timeZone,
  now,
  stage,
  counts,
  part,
}: TabProps & {
  stage: KnockoutRoundKey | null;
  counts: TableCount;
  part: Page['table'] | null;
}) {
  const bracket = page.bracket;
  return (
    <>
      {hasPartTables(page) ? (
        <SwitchedTable
          page={page}
          locale={locale}
          timeZone={timeZone}
          now={now}
          counts={counts}
          table={part}
        />
      ) : (
        <TableModules page={page} locale={locale} timeZone={timeZone} now={now} />
      )}
      {bracket !== null && (
        <div className="min-w-0 rounded-tile border border-default bg-surface p-4 sm:p-4.5 [&_h2]:text-lg [&_h2]:font-extrabold">
          <KnockoutBracket
            bracket={bracket}
            locale={locale}
            timeZone={timeZone}
            stage={stage}
            href={(key) => stageHref(locale, page.competition.id, page.season, key)}
            competition={page.competition.localised_name ?? page.competition.name}
            season={localDigits(locale, page.season.label)}
          />
        </div>
      )}
      <LeagueNumbersPanel numbers={leagueNumbers(page.results)} locale={locale} />
    </>
  );
}

/** The Model tab: the model in this league, then month by month (T-1498). */
function ModelTab({
  model,
  locale,
  timeZone,
  pastSeason,
}: {
  model: LeagueModel;
  locale: string;
  timeZone: string;
  pastSeason: boolean;
}) {
  return (
    <div className="flex flex-wrap items-start gap-5">
      <div className="flex min-w-0 flex-[1_1_21rem] flex-col gap-5">
        <ModelCard
          model={model}
          locale={locale}
          timeZone={timeZone}
          pastSeason={pastSeason}
          more={{ href: `/${locale}/model-accuracy`, label: 'competitionPage.model.record' }}
        />
      </div>
      <div className="flex min-w-0 flex-[999_1_36rem] flex-col gap-5">
        <ModelMonths model={model} locale={locale} />
      </div>
    </div>
  );
}

/** The News tab: related news, then the founder's analysis of this competition in its own box (rule 6). */
function NewsTab({
  page,
  locale,
  timeZone,
  founder,
  news,
}: {
  page: Page;
  locale: string;
  timeZone: string;
  founder: Parameters<typeof FounderAnalysisFeed>[0]['analyses'];
  news: Parameters<typeof EntityNews>[0]['news'];
}) {
  const box =
    'rounded-tile border border-default bg-surface p-4 sm:p-4.5 [&_h2]:text-lg [&_h2]:font-extrabold';
  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
      <div className={box}>
        <EntityNews locale={locale} timeZone={timeZone} news={news} />
      </div>
      {founder.length > 0 && (
        <div className={box}>
          <FounderAnalysisFeed
            analyses={founder}
            locale={locale}
            timeZone={timeZone}
            heading={say(locale, 'competitionPage.founderHeading', {
              name: page.competition.localised_name ?? page.competition.name,
            })}
          />
        </div>
      )}
    </div>
  );
}

/** The Players tab: the scorers under the minutes floor (T-824), then the other boards (T-943). */
function PlayersTab({ page, locale, timeZone }: { page: Page; locale: string; timeZone: string }) {
  const c = page.competition;
  const floor = page.leaders_filter.min_minutes;
  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
      {page.leaders_source === 'provider_totals' && <ProviderTotalsNote locale={locale} />}
      <CoveredCard
        locale={locale}
        timeZone={timeZone}
        title={<Translated locale={locale} message="competitionPage.topScorers" />}
        module={page.leaders}
        testId="leaders"
        empty={
          floor !== null && page.leaders.data !== null ? (
            <Translated locale={locale} message="competition.leaders.noneReach" />
          ) : undefined
        }
        intro={
          <>
            <nav
              aria-labelledby="leaders-filter"
              className="flex flex-wrap items-center gap-1 text-sm"
              data-testid="leaders-filter"
            >
              <span id="leaders-filter" className="me-1 text-xs font-bold text-muted">
                <Translated locale={locale} message="competition.leaders.filter" />
              </span>
              {[null, ...page.leaders_filter.presets].map((preset) => {
                const current = preset === floor;
                return (
                  <Link
                    key={preset ?? 'any'}
                    href={leadersHref(locale, c.id, page.season, preset)}
                    aria-current={current ? 'true' : undefined}
                    className={
                      current
                        ? 'inline-flex min-h-touch items-center rounded-pill bg-fg px-3 font-bold text-canvas sm:min-h-8'
                        : 'inline-flex min-h-touch items-center rounded-pill border border-default px-3 text-muted hover:text-fg sm:min-h-8'
                    }
                  >
                    {preset === null ? (
                      <Translated locale={locale} message="competition.leaders.anyMinutes" />
                    ) : (
                      <Translated locale={locale} message="minutes.total" count={preset} />
                    )}
                  </Link>
                );
              })}
            </nav>
            <QualifyingNote results={page.results} locale={locale} />
            {floor !== null && (
              <p className="text-sm text-muted" data-testid="leaders-floor">
                <Translated locale={locale} message="competition.leaders.floor" count={floor} />
                {page.leaders_filter.unproven > 0 && (
                  <>
                    {' '}
                    <Translated
                      locale={locale}
                      message="competition.leaders.unproven"
                      count={page.leaders_filter.unproven}
                    />
                  </>
                )}
              </p>
            )}
          </>
        }
      >
        {(leaders) => <ScorerList leaders={leaders} locale={locale} />}
      </CoveredCard>
      {BOARDS.map((board) => {
        const boardModule = page.boards[board.key] as Covered<
          Parameters<typeof BoardList>[0]['rows']
        >;
        const unproven = page.boards.unproven[board.key];
        return (
          <CoveredCard
            locale={locale}
            timeZone={timeZone}
            key={board.key}
            title={<Translated locale={locale} message={board.title} />}
            module={boardModule}
            testId={board.testId}
            empty={
              boardModule.data === null ? undefined : floor !== null ? (
                <Translated locale={locale} message="competition.boards.noneReach" />
              ) : (
                <Translated locale={locale} message={board.none} />
              )
            }
            intro={
              floor !== null && unproven > 0 ? (
                <p className="text-sm text-muted" data-testid={`${board.testId}-unproven`}>
                  <Translated
                    locale={locale}
                    message="competition.boards.unproven"
                    count={unproven}
                  />
                </p>
              ) : undefined
            }
          >
            {(rows) => <BoardList rows={rows} board={board.key} locale={locale} />}
          </CoveredCard>
        );
      })}
    </div>
  );
}
