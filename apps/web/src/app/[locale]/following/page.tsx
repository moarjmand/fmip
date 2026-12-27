import { MemberWords } from '@/components/member-words';
import type { Metadata } from 'next';
import Link from '@/components/ui/link';
import { GatePage } from '@/components/gate-card';
import type { FeedItem, FeedSignal, MatchViewing } from '@fmip/contracts';
import { BriefingPanel } from '@/components/briefing';
import { FollowNextSteps } from '@/components/follow-next-steps';
import { PushOfferFor } from '@/components/push-offer-for';
import { Score } from '@/components/score';
import { Translated } from '@/components/translated';
import { ViewingPanel } from '@/components/viewing-panel';
import { formatDateTime, formatNumber } from '@/i18n/format';
import { DEFAULT_LOCALE, type Locale, isLocale } from '@/i18n/locales';
import { t } from '@/i18n/messages';
import {
  fetchBriefing,
  fetchFeed,
  fetchFollowSuggestions,
  fetchMe,
  fetchViewingBatch,
} from '@/lib/api';
import {
  KIND_KEY,
  REASON_KEY,
  SIGNAL_KEY,
  feedItemHref,
  feedItemKey,
  feedItemTitle,
  signalValue,
} from '@/lib/feed';
import { pageMetadata } from '@/lib/seo';
import { sessionCookieHeader } from '@/lib/session';
import { Notice } from '@/components/ui';
import { settingsHref } from '@/lib/settings-sections';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  return pageMetadata({
    locale,
    path: '/following',
    title: `${t(resolved, 'feed.title')} · Stadiomind`,
    description: t(resolved, 'followingPage.description'),
    index: false,
  });
}

/**
 * The Following feed (blueprint 12.1, T-333): what happened, and what is
 * about to, around what a member follows, in the API's order. The page adds
 * nothing to the ranking and hides nothing of it: every item shows the
 * reasons it is here and the rank they add up to, and the top of the page
 * says what window, what kinds and what rule the list is made from.
 */
export default async function FollowingPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const cookie = await sessionCookieHeader();
  const me = await fetchMe(cookie);
  // A guest sees what the page is for and the two ways in (T-1736, D-358).
  if (me === null) return <GatePage locale={locale} route="/following" />;
  const timeZone = me.timezone;
  const result = await fetchFeed(cookie);
  // The briefing (E43): a stored version or the reason there is none; never a model call on this request.
  const briefing = await fetchBriefing(cookie);
  // Where each match in the feed can be watched (T-314): one batch, in the
  // member's stored territory -- the feed is theirs, so there is no guest here.
  const fixtureIds = result.ok
    ? result.data.items.flatMap((item) => (item.kind === 'fixture' ? [item.fixture_id] : []))
    : [];
  const viewing =
    fixtureIds.length > 0
      ? await fetchViewingBatch(fixtureIds.slice(0, 100), undefined, cookie)
      : null;
  // Nothing followed (T-622): the page says what to do next, from what the site holds.
  const nothingFollowed = result.ok && result.data.reason === 'nothing_followed';
  const suggestions = nothingFollowed ? await fetchFollowSuggestions() : null;
  const answers = new Map<string, MatchViewing>(
    viewing !== null && viewing.ok ? viewing.data.fixtures.map((v) => [v.fixture_id, v]) : [],
  );
  const when = (iso: string): string => formatDateTime(locale, iso, timeZone);

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="border-s-4 border-s-accent ps-4 text-2xl font-semibold" data-testid="title">
          <Translated locale={locale} message="feed.title" />
        </h1>
        <span className="flex flex-wrap gap-4 text-sm">
          <Link href={`/${locale}/following/saved`} className="underline" data-testid="saved-link">
            <Translated locale={locale} message="saved.title" />
          </Link>
          <Link href={settingsHref(locale, 'following')} className="underline">
            <Translated locale={locale} message="feed.manage" />
          </Link>
          <Link
            href={`/${locale}/settings/notifications`}
            className="underline"
            data-testid="alert-settings-link"
          >
            <Translated locale={locale} message="feed.alertSettings" />
          </Link>
        </span>
      </div>

      <BriefingPanel
        locale={locale}
        timeZone={timeZone}
        briefing={briefing.ok ? briefing.data : null}
      />

      {!result.ok ? (
        <Notice tone="danger" data-testid="feed-unreachable">
          <Translated locale={locale} message="feed.unreachable" />
        </Notice>
      ) : (
        <>
          <p className="text-sm text-muted" data-testid="feed-showing">
            <Translated locale={locale} message="feed.showing" />{' '}
            <time dateTime={result.data.showing.since}>{when(result.data.showing.since)}</time>
            {' – '}
            <time dateTime={result.data.showing.until}>{when(result.data.showing.until)}</time>
            {' · '}
            <Translated
              locale={locale}
              message="feed.followedTeams"
              count={result.data.showing.followed.teams}
            />
            {', '}
            <Translated
              locale={locale}
              message="feed.followedCompetitions"
              count={result.data.showing.followed.competitions}
            />
            {', '}
            <Translated
              locale={locale}
              message="feed.followedMembers"
              count={result.data.showing.followed.members}
            />
            {' · '}
            <Translated locale={locale} message="feed.rankingRule" />{' '}
            <code data-testid="feed-ranking">{result.data.ranking.version}</code>
          </p>

          {result.data.reason !== null && (
            <p role="status" className="text-sm font-medium" data-testid="feed-reason">
              <Translated locale={locale} message={REASON_KEY[result.data.reason]} />
            </p>
          )}

          {/* A follow from the suggestions below remounts it with the new count (T-1429). */}
          <PushOfferFor
            key={`${result.data.showing.followed.teams}:${result.data.showing.followed.competitions}`}
            locale={locale}
            entity={null}
            name={null}
          />

          {suggestions !== null && <FollowNextSteps locale={locale} suggestions={suggestions} />}

          {result.data.items.length > 0 && (
            <ol className="flex flex-col gap-4" data-testid="feed-items">
              {result.data.items.map((item) => (
                <li key={feedItemKey(item)}>
                  <Item
                    item={item}
                    locale={locale}
                    when={when}
                    timeZone={timeZone}
                    viewing={
                      item.kind === 'fixture' ? (answers.get(item.fixture_id) ?? null) : undefined
                    }
                  />
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </main>
  );
}

function Item({
  item,
  locale,
  when,
  timeZone,
  viewing,
}: {
  item: FeedItem;
  locale: string;
  when: (iso: string) => string;
  timeZone: string;
  /** For a fixture: the module, or `null` when the viewing service could not be reached. */
  viewing?: MatchViewing | null;
}) {
  return (
    <article
      className="flex flex-col gap-1 border-s-2 border-s-default ps-4"
      data-testid="feed-item"
      data-kind={item.kind}
      data-rank={item.rank}
    >
      <p className="text-xs uppercase tracking-wide text-muted">
        <Translated locale={locale} message={KIND_KEY[item.kind]} />
        {' · '}
        <time dateTime={item.at}>{when(item.at)}</time>
      </p>
      <h2 className="text-lg font-semibold">
        <Link href={feedItemHref(locale, item)} className="underline" data-testid="feed-item-link">
          {feedItemTitle(item, locale)}
        </Link>
      </h2>
      {item.kind === 'fixture' && item.score !== null && (
        <p className="text-sm">
          <Score home={item.score.home} away={item.score.away} separator=" – " locale={locale} />
        </p>
      )}
      {item.kind === 'fixture' && viewing !== undefined && (
        <ViewingPanel
          variant="line"
          locale={locale}
          timeZone={timeZone}
          viewing={viewing}
          kickoffAt={item.kickoff_at}
          status={item.status}
          signedIn
          href={`/${locale}/match/${item.fixture_id}`}
        />
      )}
      {item.kind === 'story' && (
        <p className="text-sm text-muted">
          <Translated locale={locale} message="news.readAt" /> <bdi>{item.source_name}</bdi>
        </p>
      )}
      {item.kind === 'founder_analysis' && (
        <p className="text-sm text-muted">
          <Translated locale={locale} message="feed.analysisCall" /> {item.predicted_outcome}
        </p>
      )}
      {item.kind === 'panel_post' && <MemberWords text={item.excerpt} className="text-sm" />}
      <ul className="flex flex-wrap gap-2 text-xs" data-testid="feed-because">
        {item.because.map((signal, index) => (
          <li
            key={index}
            className="rounded bg-surface-raised px-2 py-0.5"
            data-signal={signal.kind}
          >
            <Signal signal={signal} locale={locale} />
          </li>
        ))}
        <li className="text-muted" data-testid="feed-rank">
          <Translated locale={locale} message="feed.rank" /> {formatNumber(locale, item.rank)}
        </li>
      </ul>
    </article>
  );
}

function Signal({ signal, locale }: { signal: FeedSignal; locale: string }) {
  if (signal.kind === 'discussed') {
    return (
      <Translated
        locale={locale}
        message="feed.signal.discussed"
        count={signal.participants}
        params={{ hours: formatNumber(locale, signal.window_hours) }}
      />
    );
  }
  const value = signalValue(signal);
  return (
    <>
      <Translated locale={locale} message={SIGNAL_KEY[signal.kind]} />
      {value !== null && <> {value}</>}
    </>
  );
}
