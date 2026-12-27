import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import {
  MAX_CONSENSUS_FIXTURES,
  type CommunityConsensusResponse,
  type Prediction,
  type ScoreCard,
  type ScoresResponse,
} from '@fmip/contracts';
import Link from '@/components/ui/link';
import { DayStrip } from '@/components/day-strip';
import { LiveScores } from '@/components/live-scores';
import {
  fetchConsensusList,
  fetchForecastSummaries,
  fetchFounderFeed,
  fetchIngestionHealth,
  fetchMe,
  fetchMyPredictions,
  fetchOwnPrediction,
  fetchPendingPick,
  fetchScores,
  fetchViewingBatch,
} from '@/lib/api';
import { DEFAULT_LOCALE, isLocale } from '@/i18n/locales';
import { attribute, message, t, type MessageKey } from '@/i18n/messages';
import { readGuestChoices } from '@/lib/first-run-cookie';
import { feedTrouble } from '@/lib/live';
import {
  apiQuery,
  dayStrip,
  firstMatchDay,
  NEXT_DAY_WINDOWS,
  pageHref,
  readScoresQuery,
  scoresView,
  shiftDate,
  viewFlags,
  type ScoresView,
} from '@/lib/scores';
import { formatDate, formatNumber } from '@/i18n/format';
import {
  applyFilters,
  filterOptions,
  filterParams,
  isFiltered,
  isOpenForPick,
  NO_FILTERS,
  nothingToPick,
  withSelected,
  type FilterWords,
  type FilterOption,
} from '@/lib/scores-filters';
import { pendingPickReadable } from '@/lib/prediction-form';
import { ownPredictions } from '@/lib/predictions-days';
import {
  cardIds,
  loadCardForecasts,
  loadScoreCardProducts,
  NO_PRODUCTS,
} from '@/lib/score-card-products';
import { pageMetadata } from '@/lib/seo';
import { sessionCookieHeader } from '@/lib/session';
import { forecastBarWords, scoresWords } from '@/lib/words-server';
import { FilledMessage } from '@/components/filled-message';
import { FounderFacesPreload } from '@/components/founder-faces';
import { GateCard } from '@/components/gate-card';
import { Translated } from '@/components/translated';
import { Button, ButtonLink, Notice, controlClasses } from '@/components/ui';
import { pageTimeZone } from '@/lib/reader-time-zone-server';
import { readLite } from '@/lib/theme-cookie';
import { zoneWords } from '@/lib/reader-time-zone';
import { LiveNext, nextKickoff } from './live-next';
import { FirstPick, showsFirstPick } from './first-pick';
import { MatchPreview, NoPreview } from './match-preview';
import { MatchesAnalysis } from './matches-analysis';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved = isLocale(locale) ? locale : DEFAULT_LOCALE;
  return pageMetadata({
    locale,
    path: '/scores',
    title: `${t(resolved, 'scores.title')} · Stadiomind`,
    description: t(resolved, 'scores.metaDescription'),
  });
}

/** Every card of the day, pinned and grouped, once each. */
function allCards(res: ScoresResponse): ScoreCard[] {
  return [...res.pinned, ...res.groups.flatMap((group) => group.fixtures)];
}

/** The founder's newest analyses under the list (T-1519). */
const ANALYSES = 5;

/**
 * Matches and predictions on one page (T-1496, D-268; blueprint 4.1 and 2.1):
 * one day at a time in the viewer's zone, the day strip, four views (All,
 * Live, Not picked yet, My teams), the day's competitions as cards whose rows
 * carry the model's three percentages and a Pick action, and the preview of
 * one match with the pick form -- the side column on a desktop, above the
 * list on a phone once a Pick was pressed. Data comes from `GET /scores`,
 * then stays current over the web app's own SSE proxy (T-032); when the API
 * cannot be reached the page says so instead of rendering a quiet day.
 *
 * T-633: any date through a native date picker, previous / next day, and
 * country, competition and stage filters offering only what the day holds.
 * Both are plain GET forms, and every view, filter and open preview is an
 * address, so all of it works without JavaScript and can be shared.
 *
 * T-1519 (D-269): the old Predictions page's other content lands here, under
 * the list: the founder's analysis (`#analysis`) and the links to the
 * prediction league and the model's record.
 */
export default async function ScoresPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  const resolved = isLocale(locale) ? locale : DEFAULT_LOCALE;
  const say = (key: MessageKey): string => t(resolved, key);
  const cookie = await sessionCookieHeader();
  const me = await fetchMe(cookie);
  const zone = await pageTimeZone(locale, me);
  // A guest has no picks and no teams: those two views are a member's.
  const asked = readScoresQuery(query, zone.timeZone);
  const q = me === null ? { ...asked, unpicked: false } : asked;
  const view = scoresView(q);
  // The teams a guest chose in the first run, from their own browser (T-2271).
  const guestTeams = me === null ? ((await readGuestChoices()).teams ?? []) : [];
  const [result, ingestion, founder] = await Promise.all([
    fetchScores(apiQuery(q), cookie),
    fetchIngestionHealth(),
    // The founder's analysis, its own product in its own section (T-1519).
    fetchFounderFeed({ limit: ANALYSES }),
  ]);
  const filters = q.filters ?? NO_FILTERS;
  // The Live view with nothing in play (T-1779, D-386) asks for the whole
  // day once more: its next kick-off and how many matches it holds.
  const liveNone = view === 'live' && result.ok && result.data.total === 0;
  const wholeDay = liveNone
    ? await fetchScores(apiQuery({ ...q, ...viewFlags('all') }), cookie)
    : null;
  const dayListed = wholeDay?.ok === true ? applyFilters(wholeDay.data, filters) : null;
  const dayCards = dayListed === null ? [] : allCards(dayListed);
  const isToday = q.date === q.today;
  // One clock for the page: what is "next" and how each row reads.
  const now = Date.now();
  const next = isToday ? nextKickoff(dayCards, now) : null;
  // An empty day (an international break, a winter pause) points at the next
  // day with a match rather than leaving the reader to step through blanks
  // (T-1331); so does "Not picked yet" on a day with no match still open, where
  // a new member lands after /welcome (T-1964).
  let nextDay: string | null = null;
  if (
    result.ok &&
    ((result.data.total === 0 && view === 'all') ||
      (view === 'unpicked' && nothingToPick(allCards(result.data), now)) ||
      (liveNone && wholeDay?.ok === true && wholeDay.data.total === 0))
  ) {
    for (const [start, end] of NEXT_DAY_WINDOWS) {
      const ahead = await fetchScores(
        apiQuery(
          { ...q, ...viewFlags('all'), date: shiftDate(q.date, start) },
          shiftDate(q.date, end),
        ),
        cookie,
      );
      nextDay = ahead.ok ? firstMatchDay(ahead.data, q.timezone) : null;
      if (nextDay !== null || !ahead.ok) break;
    }
  }

  const listed = result.ok ? applyFilters(result.data, filters) : null;
  const cards = listed === null ? [] : allCards(listed);
  const words = scoresWords(locale);
  // The preview: the match whose Pick was pressed, else on a desktop the
  // first match still open for a pick, so the side column is never blank.
  const day = result.ok ? allCards(result.data) : [];
  // The Live view's next kick-off is a row of this page too (T-1779): its Pick opens it.
  const pickable = next === null ? day : [...day, next];
  const chosen =
    q.pick === null || q.pick === undefined
      ? null
      : (pickable.find((c) => c.id === q.pick) ?? null);
  const previewCard =
    chosen ??
    cards.find((card) => isOpenForPick(card, now)) ??
    (next !== null && isOpenForPick(next, now) ? next : null);
  // The rows whose model line and picks the page loads.
  const rowCards = next === null ? cards : [...cards, next];

  // T-940 (D-114): the model's line for every row, one request per 50
  // matches; the member's picks from one page of their own history (D-201's
  // way), so a row can say "Picked" and "Not picked yet" can leave it out.
  let consensus: CommunityConsensusResponse | null = null;
  const [forecasts, mine, previewLines] = await Promise.all([
    listed === null
      ? Promise.resolve<Awaited<ReturnType<typeof loadCardForecasts>>>({})
      : loadCardForecasts(
          next === null ? cardIds(listed) : [...cardIds(listed), next.id],
          fetchForecastSummaries,
        ),
    me === null || cookie === undefined || rowCards.length === 0
      ? Promise.resolve(null)
      : fetchMyPredictions(cookie, MAX_CONSENSUS_FIXTURES),
    previewCard === null
      ? Promise.resolve(NO_PRODUCTS)
      : loadScoreCardProducts(
          [previewCard.id],
          {
            forecasts: fetchForecastSummaries,
            // The raw consensus is kept for the pick form's split (D-206).
            consensus: async (ids) => {
              const answer = await fetchConsensusList(ids);
              if (answer.ok) {
                consensus =
                  answer.data.fixtures.find((e) => e.fixture_id === previewCard.id)?.consensus ??
                  null;
              }
              return answer;
            },
            viewing: me === null ? null : (ids) => fetchViewingBatch(ids, undefined, cookie),
          },
          locale,
        ),
  ]);
  const own =
    mine !== null && mine.ok && mine.data.kind === 'visible'
      ? ownPredictions(mine.data.items, mine.data.items.length >= MAX_CONSENSUS_FIXTURES, rowCards)
          .found
      : new Map<string, Prediction>();
  // The pick the reader saved on the previewed match before their email
  // address was confirmed (T-1740, D-361), asked beside the read below and
  // only where one can stand: no prediction on the match, and a member not
  // confirmed yet or a match whose picks are locked (ever in play counts,
  // T-2047). A read; nothing is written.
  const pendingRead =
    previewCard !== null &&
    me !== null &&
    !own.has(previewCard.id) &&
    pendingPickReadable(me.email_verified, previewCard, now)
      ? fetchPendingPick(previewCard.id, cookie)
      : Promise.resolve(null);
  // The previewed match's own pick is read directly when the page could not answer.
  const current: Prediction | null =
    previewCard === null
      ? null
      : (own.get(previewCard.id) ??
        (me === null ? null : await fetchOwnPrediction(previewCard.id, cookie)));
  if (previewCard !== null && current !== null) own.set(previewCard.id, current);
  const pendingPick = await pendingRead;
  // A member's first prediction (T-1964, D-467): one clear action above
  // "Not picked yet", where a new account lands after /welcome.
  const firstPick =
    previewCard !== null &&
    showsFirstPick({
      view,
      signedIn: me !== null,
      history: mine,
      pending: pendingPick,
      card: previewCard,
      now,
    })
      ? `${pageHref(locale, q, { pick: previewCard.id })}#m-${previewCard.id}`
      : null;

  // A provider outage is named on the page (T-083), never hidden behind old numbers.
  const trouble = feedTrouble(ingestion, locale, q.timezone);
  const strip = dayStrip(q, locale, {
    yesterday: say('scores.yesterday'),
    today: say('scores.today'),
    tomorrow: say('scores.tomorrow'),
  });
  const dayNav = attribute(resolved, 'scores.dayNav');
  const viewNav = attribute(resolved, 'scores.filter.label');
  const railNav = attribute(resolved, 'scores.competitionsNav');
  // The day steps, each a thumb-sized button.
  const stepClass = 'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1';
  // A chip of the filter row (T-1757): a view's link or a panel's summary, 44px tall.
  const chipClass =
    'inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-pill border px-3.5 whitespace-nowrap';
  const summaryClass = 'cursor-pointer list-none [&::-webkit-details-marker]:hidden';
  const filtered = isFiltered(filters);
  const clearFiltersHref = pageHref(locale, q, { filters: NO_FILTERS });
  // T-2156: the filters' own words from the catalogue, each key written out.
  const filterWords: FilterWords = {
    stages: {
      league: say('scores.filter.stageKind.league'),
      group: say('scores.filter.stageKind.group'),
      knockout: say('scores.filter.stageKind.knockout'),
      playoff: say('scores.filter.stageKind.playoff'),
      qualifying: say('scores.filter.stageKind.qualifying'),
    },
    international: say('scores.filter.international'),
    notOnThisDay: say('scores.filter.notOnThisDay'),
  };
  const options = result.ok ? filterOptions(result.data, filterWords) : null;
  const inputClass = controlClasses('sm');
  // What a form must carry besides its own fields, so submitting it keeps the view.
  const hidden = (fields: [string, string | null | false][]) =>
    fields.map(([name, value]) =>
      value === null || value === false ? null : (
        <input key={name} type="hidden" name={name} value={value} />
      ),
    );
  const zoneField: [string, string | null] = ['tz', q.explicitTimezone ? q.timezone : null];
  const flagFields: [string, string | false][] = [
    ['live', q.live && '1'],
    ['favourites', q.favourites && '1'],
    ['unpicked', q.unpicked === true && '1'],
  ];
  const select = (
    name: string,
    label: string,
    all: string,
    list: FilterOption[],
    selected: string | null,
  ) =>
    list.length === 0 && selected === null ? null : (
      <label className="flex min-w-0 flex-col gap-1">
        <span>{label}</span>
        <select
          name={name}
          defaultValue={selected ?? ''}
          className={`${inputClass} min-h-11 max-w-full`}
          data-testid={`filter-${name}`}
        >
          <option value="">{all}</option>
          {withSelected(list, selected, filterWords.notOnThisDay).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    );
  const views: { view: ScoresView; key: MessageKey; member: boolean }[] = [
    { view: 'all', key: 'scores.filter.all', member: false },
    { view: 'live', key: 'scores.filter.live', member: false },
    { view: 'unpicked', key: 'scores.filter.unpicked', member: true },
    { view: 'mine', key: 'scores.filter.favourites', member: true },
  ];
  // The day's competitions with how many matches each holds, for the desktop rail.
  const rail = new Map<string, { name: string; count: number }>();
  for (const card of result.ok ? day : []) {
    const entry = rail.get(card.competition.id) ?? { name: card.competition.name, count: 0 };
    rail.set(card.competition.id, { ...entry, count: entry.count + 1 });
  }
  const railLink = (active: boolean): string =>
    `flex min-h-11 items-center justify-between gap-3 rounded-md px-2.5 ${
      active ? 'bg-surface-raised font-bold' : 'hover:bg-surface-raised'
    }`;
  // The Live view with nothing in play (T-1779, D-386): whole, and plain for
  // the list to fall back to once the next match has kicked off (rule 4).
  const liveNext = (plain: boolean): ReactNode =>
    dayListed === null ? undefined : (
      <LiveNext
        locale={locale}
        timeZone={q.timezone}
        today={isToday}
        next={next}
        country={
          next === null
            ? null
            : (dayListed.groups.find((g) => g.fixtures.some((f) => f.id === next.id))?.country
                ?.name ?? null)
        }
        count={dayCards.length}
        showHref={pageHref(locale, q, viewFlags('all'))}
        pickHref={
          next === null ? undefined : `${pageHref(locale, q, { pick: next.id })}#m-${next.id}`
        }
        forecast={next === null ? undefined : forecasts[next.id]}
        picked={next !== null && own.has(next.id)}
        selected={next !== null && next.id === previewCard?.id}
        now={now}
        words={words}
        plain={plain}
      />
    );

  // Nothing is left to pick on a past day, so "Choose Pick on a match" is not
  // said there and the list takes the column (T-2273).
  const preview = previewCard !== null || q.date >= q.today;

  // The founder's section is drawn last, in faces nothing above it uses (T-2112).
  const lite = liveNone ? null : (await readLite()).on;

  return (
    // `scores-main` and `scores-flat`: under 1024px the list's "Last checked"
    // stamp stands in the title row (globals.css, T-1757, D-374).
    <main className="scores-main page-frame flex flex-col gap-4 py-4 lg:py-5">
      {lite !== null && (
        <FounderFacesPreload
          locale={locale}
          analyses={founder.ok && founder.data.analyses.length > 0}
          lite={lite}
        />
      )}
      <h1 className="text-2xl font-extrabold font-stretch-semi-expanded" data-testid="title">
        <Translated locale={locale} message="scores.title" />
      </h1>
      {/* A guest who asks for the picks still to make has none (T-1736, D-358):
          the gate says what the view is, above every match of the day. */}
      {me === null && asked.unpicked === true && (
        <GateCard locale={locale} route="/scores?unpicked=1" heading="h2" compact />
      )}
      {firstPick !== null && <FirstPick locale={locale} href={firstPick} />}

      <div
        className={`scores-flat grid items-start gap-6 lg:grid-rows-[auto_1fr] ${
          preview
            ? 'lg:grid-cols-[minmax(0,1fr)_21.25rem] xl:grid-cols-[13.75rem_minmax(0,1fr)_21.25rem]'
            : 'lg:grid-cols-[minmax(0,1fr)] xl:grid-cols-[13.75rem_minmax(0,1fr)]'
        }`}
      >
        {result.ok && (
          <nav
            aria-label={railNav.text}
            lang={railNav.lang}
            className="hidden flex-col gap-0.5 text-sm xl:col-start-1 xl:row-span-2 xl:row-start-1 xl:flex"
            data-testid="competition-rail"
          >
            <Link
              href={pageHref(locale, q, { filters: { ...filters, competition: null } })}
              aria-current={filters.competition === null ? 'true' : undefined}
              className={railLink(filters.competition === null)}
            >
              <Translated locale={locale} message="scores.allCompetitions" />
              <span className="text-caption tabular-nums">{formatNumber(locale, day.length)}</span>
            </Link>
            {[...rail].map(([id, entry]) => (
              <Link
                key={id}
                href={pageHref(locale, q, { filters: { ...filters, competition: id } })}
                aria-current={filters.competition === id ? 'true' : undefined}
                className={railLink(filters.competition === id)}
              >
                <bdi className="min-w-0 truncate">{entry.name}</bdi>
                <span className="text-caption tabular-nums">
                  {formatNumber(locale, entry.count)}
                </span>
              </Link>
            ))}
          </nav>
        )}

        <div className="flex min-w-0 flex-col gap-2 lg:col-start-1 lg:row-start-1 xl:col-start-2">
          <DayStrip days={strip} href={(date) => pageHref(locale, q, { date })} label={dayNav} />

          {/* One filter row (T-1757, D-374): the views, then Date and Filters,
              each a native disclosure whose panel opens under the whole row
              (`fold-row` in globals.css), one open at a time by their shared
              `name`. A browser without the grouping opens both, one under the
              other; one without `::details-content` opens a panel under its
              own chip. No script either way.
              A member's four views do not fit beside Date and Filters on a
              phone, and the one cut was the current one ("Not picked yet",
              where a new member lands; T-1964): under 640px they take a line
              of their own and wrap, so no chip is cut. A guest's two fit, and
              from 640px a member's sit beside the other chips as before. */}
          <div className="fold-row text-sm" data-testid="filter-row">
            <nav
              aria-label={viewNav.text}
              lang={viewNav.lang}
              className={`flex min-w-0 grow gap-1.5 ${
                me === null
                  ? 'basis-0 overflow-x-auto'
                  : 'basis-full flex-wrap max-sm:pb-1.5 sm:basis-0 sm:flex-nowrap sm:overflow-x-auto'
              }`}
              data-testid="filters"
            >
              {views
                .filter((v) => me !== null || !v.member)
                .map((v) => {
                  const active = v.view === view;
                  return (
                    <Link
                      key={v.view}
                      href={pageHref(locale, q, viewFlags(v.view))}
                      aria-current={active ? 'true' : undefined}
                      className={`${chipClass} ${
                        active
                          ? 'border-fg bg-fg font-bold text-canvas'
                          : 'border-default font-semibold hover:bg-surface-raised'
                      }`}
                      data-testid={`view-${v.view}`}
                    >
                      <Translated locale={locale} message={v.key} />
                    </Link>
                  );
                })}
            </nav>

            {/* The picker and the steps (T-1482): open when the day shown is not
                on the strip. From 640px it is no box at all and stands on its
                own line under the row (globals.css), as it did. */}
            <details
              name="scores-panel"
              className="date-fold group"
              open={!strip.some((d) => d.isSelected)}
              data-testid="date-fold"
            >
              <summary
                className={`${chipClass} ${summaryClass} border-default font-semibold group-open:bg-surface-raised`}
                data-testid="date-chip"
              >
                <Translated locale={locale} message="scores.date" />
                <span aria-hidden="true" className="text-xs group-open:rotate-180">
                  ▾
                </span>
              </summary>
              {/* The day first, then the steps: on a phone the date and its button take
                one row and the two steps the next, so neither is squeezed (T-605). */}
              <div
                className="order-1 flex basis-full flex-wrap items-end gap-2 pt-2"
                data-testid="date-picker"
              >
                <form
                  method="get"
                  action={`/${locale}/scores`}
                  className="flex min-w-0 basis-full items-end gap-2 sm:basis-auto"
                >
                  {hidden([zoneField, ...flagFields, ...filterParams(filters)])}
                  <label className="flex min-w-0 flex-1 flex-col gap-1">
                    <span>
                      <Translated locale={locale} message="scores.date" />
                    </span>
                    <input
                      type="date"
                      name="date"
                      required
                      defaultValue={q.date}
                      className={`${inputClass} min-h-11 w-full min-w-0`}
                      data-testid="date-input"
                    />
                  </label>
                  <Button type="submit" className="min-h-11 shrink-0 font-medium">
                    <Translated locale={locale} message="scores.showDay" />
                  </Button>
                </form>
                {/* The arrows are bidi-mirrored characters, so they point the right way in RTL. */}
                <ButtonLink
                  href={pageHref(locale, q, { date: shiftDate(q.date, -1) })}
                  className={stepClass}
                  data-testid="previous-day"
                >
                  <span aria-hidden="true">‹</span>
                  <span>
                    <Translated locale={locale} message="scores.previousDay" />
                  </span>
                </ButtonLink>
                <ButtonLink
                  href={pageHref(locale, q, { date: shiftDate(q.date, 1) })}
                  className={stepClass}
                  data-testid="next-day"
                >
                  <span>
                    <Translated locale={locale} message="scores.nextDay" />
                  </span>
                  <span aria-hidden="true">›</span>
                </ButtonLink>
              </div>
            </details>

            {options !== null &&
              (filtered ||
                options.countries.length + options.competitions.length + options.stages.length >
                  0) && (
                <details
                  name="scores-panel"
                  // One panel open at a time: the date's, when the day shown is
                  // off the strip, wins (code review: both open broke hydration).
                  open={filtered && strip.some((d) => d.isSelected)}
                  className="group"
                  data-testid="more-filters"
                >
                  {/* A summary draws its own mark (T-1479): without one it read as a
                      heading, not a control. Filtering is said in the count, in
                      words in the panel's first line, and never by colour alone. */}
                  <summary
                    className={`${chipClass} ${summaryClass} ${
                      filtered ? 'border-fg font-bold' : 'border-default font-semibold'
                    } group-open:bg-surface-raised`}
                    data-testid="filters-chip"
                  >
                    <Translated locale={locale} message="scores.filter.chip" />
                    {filtered && (
                      <span
                        className="rounded-pill bg-fg px-1.5 text-xs text-canvas tabular-nums"
                        data-testid="filters-count"
                      >
                        {formatNumber(locale, filterParams(filters).length)}
                      </span>
                    )}
                    <span aria-hidden="true" className="text-xs group-open:rotate-180">
                      ▾
                    </span>
                  </summary>
                  <form
                    method="get"
                    action={`/${locale}/scores`}
                    className="flex flex-wrap items-end gap-3 pt-2"
                  >
                    <p className="basis-full text-xs text-muted">
                      <Translated
                        locale={locale}
                        message={filtered ? 'scores.filter.moreActive' : 'scores.filter.more'}
                      />
                    </p>
                    {hidden([
                      ['date', q.date === q.today ? null : q.date],
                      zoneField,
                      ...flagFields,
                    ])}
                    {select(
                      'country',
                      say('scores.filter.country'),
                      say('scores.filter.allCountries'),
                      options.countries,
                      filters.country,
                    )}
                    {select(
                      'competition',
                      say('scores.filter.competition'),
                      say('scores.filter.allCompetitions'),
                      options.competitions,
                      filters.competition,
                    )}
                    {select(
                      'stage',
                      say('scores.filter.stage'),
                      say('scores.filter.allStages'),
                      options.stages,
                      filters.stage,
                    )}
                    <Button type="submit" className="min-h-11 font-medium">
                      <Translated locale={locale} message="scores.filter.apply" />
                    </Button>
                    {filtered && (
                      <Link
                        href={clearFiltersHref}
                        className="inline-flex min-h-11 items-center px-2 underline"
                      >
                        <Translated locale={locale} message="scores.filter.clear" />
                      </Link>
                    )}
                  </form>
                </details>
              )}
          </div>

          {/* One 12px legend line (D-374): the zone, then the model's words, the
              only turquoise (rule 6). The zone is set in the welcome steps and
              settings, so the line no longer asks a guest to sign in for it. */}
          {/* Then one native disclosure that says once what the stamps mean
              (T-1777, D-385): its panel opens under the line (`fold-row`). */}
          <div className="fold-row text-xs text-caption" data-testid="legend-row">
            <p data-testid="legend">
              <span data-testid="timezone">
                <FilledMessage
                  message={message(resolved, 'scores.timesIn')}
                  params={{ zone: q.timezone, zoneName: zoneWords(locale, q.timezone) }}
                />
              </span>
              {' · '}
              <span className="text-model" data-testid="model-legend">
                <Translated locale={locale} message="scores.modelLegend" />
              </span>
            </p>
            <details className="group" data-testid="times-about">
              <summary
                className={`${summaryClass} inline-flex min-h-11 items-center gap-1 font-semibold text-muted underline`}
                data-testid="times-about-summary"
              >
                <Translated locale={locale} message="scores.about.title" />
                <span aria-hidden="true" className="group-open:rotate-180">
                  ▾
                </span>
              </summary>
              <div className="flex flex-col gap-1 pb-2 text-muted" data-testid="times-about-panel">
                <p>
                  <Translated locale={locale} message="scores.about.checked" />
                </p>
                <p>
                  <Translated locale={locale} message="scores.about.unchanged" />
                </p>
              </div>
            </details>
          </div>
        </div>

        {/* The preview: beside the list from 1024px, sticky while the list
            scrolls; below that a bottom sheet over the list, and only once a
            Pick asked for it (T-1738). The sheet and its scrim are fixed, so
            under 1024px this box is `contents`: it takes no row of the grid
            and the list does not move when the sheet opens or closes. A past
            day with no match chosen has none (T-2273). It sticks
            1rem under the sticky site header, whose height the header sets
            (`--site-header-height`, T-1755), and is that much shorter (T-1757). */}
        {result.ok && preview && (
          <aside
            className={`min-w-0 flex-col gap-4 lg:sticky lg:top-[calc(var(--site-header-height,0px)+1rem)] lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:flex lg:max-h-[calc(100dvh-2rem-var(--site-header-height,0px))] lg:overflow-y-auto xl:col-start-3 ${
              chosen === null ? 'max-lg:hidden' : 'max-lg:contents'
            }`}
            data-testid="preview-column"
          >
            {previewCard === null ? (
              <NoPreview locale={locale} />
            ) : (
              <MatchPreview
                card={previewCard}
                locale={locale}
                timeZone={q.timezone}
                zone={zoneWords(locale, q.timezone)}
                me={me}
                current={current}
                pending={pendingPick}
                consensus={consensus}
                forecast={previewLines.forecast[previewCard.id]}
                community={previewLines.community[previewCard.id]}
                viewing={previewLines.viewing[previewCard.id]}
                // Back to the row that asked, never to the top of the page.
                closeHref={chosen === null ? undefined : `${pageHref(locale, q)}#m-${chosen.id}`}
                now={now}
                words={words}
                forecastWords={forecastBarWords(locale)}
              />
            )}
          </aside>
        )}

        <div className="scores-flat flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-start-2 xl:col-start-2">
          {!result.ok ? (
            <Notice tone="danger" data-testid="scores-unreachable">
              <Translated
                locale={locale}
                message={result.status === 401 ? 'scores.signInFavourites' : 'scores.unreachable'}
              />
            </Notice>
          ) : (
            <>
              {trouble !== null && (
                <p role="status" className="text-sm font-medium" data-testid="feed-notice">
                  <FilledMessage
                    message={message(
                      resolved,
                      trouble.kind === 'failure' ? 'scores.feed.failure' : 'scores.feed.partial',
                    )}
                    params={{ time: trouble.at }}
                  />
                </p>
              )}
              {/* The snapshot renders now; the client keeps it current over SSE (T-032). */}
              <LiveScores
                initial={result.data}
                streamQuery={apiQuery(q)}
                timeZone={q.timezone}
                locale={locale}
                filters={filters}
                clearFiltersHref={clearFiltersHref}
                forecasts={forecasts}
                unpicked={q.unpicked === true}
                live={q.live}
                picked={[...own.keys()]}
                guestTeams={guestTeams}
                selected={previewCard?.id ?? null}
                pickBase={pageHref(locale, q)}
                liveEmpty={liveNext(false)}
                liveEmptyPlain={next === null ? undefined : liveNext(true)}
                liveEmptyNext={
                  next === null ? undefined : { id: next.id, kickoff_at: next.kickoff_at }
                }
                words={words}
              />
              {nextDay !== null && (
                <p data-testid="scores-next-day">
                  <Translated locale={locale} message="scores.nextMatchDay" />{' '}
                  <Link href={pageHref(locale, q, { date: nextDay })} className="underline">
                    {formatDate(locale, `${nextDay}T00:00:00Z`, 'UTC', {
                      weekday: 'long',
                      day: 'numeric',
                      month: 'long',
                    })}
                  </Link>
                </p>
              )}
            </>
          )}
          {/* Not on the Live view with nothing in play (T-1779, D-386): the
              founder's analysis and the two links are not about live. */}
          {!liveNone && (
            <MatchesAnalysis
              locale={locale}
              timeZone={q.timezone}
              analyses={founder.ok ? founder.data.analyses : null}
            />
          )}
        </div>
      </div>
    </main>
  );
}
