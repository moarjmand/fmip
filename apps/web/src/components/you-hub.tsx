import type { ReactNode } from 'react';
import type {
  FollowedEntity,
  MyRatingResponse,
  OwnPredictionHistoryResponse,
} from '@fmip/contracts';
import { MemberHandle, MemberName } from '@/components/member-name';
import { PredictionHistory } from '@/components/prediction-history';
import { HowRatingsWork, SettledProgressBar } from '@/components/settled-progress';
import { Translated } from '@/components/translated';
import { ButtonLink, Card, Icon, Notice } from '@/components/ui';
import Link from '@/components/ui/link';
import { DEFAULT_LOCALE, isLocale } from '@/i18n/locales';
import { type MessageKey, attribute } from '@/i18n/messages';
import type { ApiResult } from '@/lib/api';
import { type NamedMember, memberProfileHref } from '@/lib/member-name';
import { stepHref } from '@/lib/first-run';
import { floorProgress, ratingLabel, tierLabel } from '@/lib/leaderboard';
import { PICKS_PATH } from '@/lib/shell-nav';
import { NAME_WRAP } from '@/lib/word-fit';
import { settingsHref } from '@/lib/settings-sections';

/**
 * A member's own page (T-2282, D-570), where the phone's You tab leads them:
 * the picks to make and the latest made, the rating, what they follow, then
 * their other pages with Settings last. It adds nothing of its own: each part
 * is read from the answer its full page reads, and a read that failed says so
 * in its place (rule 3). The community's predictions only: neither the model
 * nor the founder is on it (rule 6). A server component.
 */

/** The newest picks the page lists; the rest are on the member's profile. */
export const HUB_PICKS = 3;
/** The followed things it names; the count of the rest leads to Settings, which has them all. */
export const HUB_FOLLOWS = 12;

/** The member's other pages, Settings last (T-2282, D-570). */
const PAGES: readonly { id: string; path: string; label: MessageKey }[] = [
  { id: 'friends', path: '/friends', label: 'nav.friends' },
  { id: 'groups', path: '/groups', label: 'nav.groups' },
  { id: 'messages', path: '/messages', label: 'nav.messages' },
  { id: 'notifications', path: '/notifications', label: 'notificationsPage.title' },
  { id: 'saved', path: '/following/saved', label: 'saved.title' },
  { id: 'settings', path: '/settings', label: 'nav.settings' },
];

/** Where each followed thing's page is: every kind, so none is left out unsaid (rule 3). */
const FOLLOWED_PATH: Record<FollowedEntity['entity_type'], string> = {
  team: 'team',
  competition: 'competition',
  person: 'player',
  fixture: 'match',
};

const textLink = 'inline-flex min-h-touch items-center text-sm font-semibold underline';

export function YouHub({
  locale,
  me,
  history,
  rating,
  following,
  timeZone,
}: {
  locale: string;
  me: NamedMember;
  history: ApiResult<OwnPredictionHistoryResponse>;
  rating: ApiResult<MyRatingResponse>;
  /** `null` when it could not be read. */
  following: readonly FollowedEntity[] | null;
  timeZone: string;
}) {
  const profile = memberProfileHref(locale, me.username) ?? `/${locale}/settings`;
  const line = (message: MessageKey, testId?: string) => (
    <p className="text-sm text-muted" data-testid={testId}>
      <Translated locale={locale} message={message} />
    </p>
  );
  const failed = (message: MessageKey) => (
    <Notice tone="danger">
      <Translated locale={locale} message={message} />
    </Notice>
  );
  const picks = history.ok ? history.data.items.slice(0, HUB_PICKS) : [];
  const follows = following ?? [];
  const pages = attribute(isLocale(locale) ? locale : DEFAULT_LOCALE, 'gate.you.title');

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 sm:p-8">
      <header className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className={`text-2xl font-semibold ${NAME_WRAP}`} data-testid="you-name">
            <MemberName locale={locale} member={me} />
          </h1>
          <MemberHandle username={me.username} className={`text-sm text-muted ${NAME_WRAP}`} />
        </div>
        <Link href={profile} className={`${textLink} shrink-0`} data-testid="you-profile">
          <Translated locale={locale} message="you.viewProfile" />
        </Link>
      </header>

      <Card
        heading={<Translated locale={locale} message="nav.predictions" />}
        data-testid="you-predictions"
      >
        <ButtonLink
          href={`/${locale}${PICKS_PATH}`}
          variant="primary"
          size="md"
          data-testid="you-picks-cta"
        >
          <Translated locale={locale} message="leaderboardPage.picksCta" />
        </ButtonLink>
        {/* Saved before the e-mail is confirmed, a pick is not in the history yet (T-1976). */}
        {history.ok &&
          history.data.has_pending_pick === true &&
          line('pick.pending.announce', 'you-pending-pick')}
        {!history.ok ? (
          failed('profile.history.unreachable')
        ) : picks.length === 0 ? (
          history.data.has_pending_pick !== true && line('history.empty', 'you-no-picks')
        ) : (
          <>
            {/* These alone, so no pages: the whole history is the profile's. */}
            <PredictionHistory
              locale={locale}
              timeZone={timeZone}
              items={picks}
              total={picks.length}
              page={1}
              pageHref={() => profile}
            />
            {history.data.total > picks.length && (
              <Link
                href={`${profile}#predictions`}
                className={textLink}
                data-testid="you-all-picks"
              >
                <Translated locale={locale} message="you.allPredictions" />
              </Link>
            )}
          </>
        )}
      </Card>

      <Card
        heading={<Translated locale={locale} message="profile.rating.heading" />}
        data-testid="you-rating"
      >
        <Rating locale={locale} rating={rating} failed={failed} line={line} />
        <div className="flex flex-wrap gap-x-5">
          <HowRatingsWork locale={locale} testId="you-how-ratings" />
          <Link href={`/${locale}/leaderboard`} className={textLink} data-testid="you-leaderboard">
            <Translated locale={locale} message="nav.leaderboard" />
          </Link>
        </div>
      </Card>

      <Card
        heading={<Translated locale={locale} message="nav.following" />}
        data-testid="you-following"
      >
        {following === null ? (
          failed('settingsPage.followingUnreachable')
        ) : follows.length === 0 ? (
          line('followingPage.nothing', 'you-follows-none')
        ) : (
          <ul className="flex flex-wrap gap-2">
            {follows.slice(0, HUB_FOLLOWS).map((f) => (
              <li key={`${f.entity_type}:${f.entity_id}`}>
                <Link
                  href={`/${locale}/${FOLLOWED_PATH[f.entity_type]}/${f.entity_id}`}
                  className="inline-flex min-h-touch items-center rounded-control border border-default px-3 text-sm"
                  data-testid="you-follow"
                >
                  <bdi>{f.name}</bdi>
                </Link>
              </li>
            ))}
            {follows.length > HUB_FOLLOWS && (
              <li>
                <Link
                  href={settingsHref(locale, 'following')}
                  className="inline-flex min-h-touch items-center px-3 text-sm font-semibold underline"
                  data-testid="you-more-follows"
                >
                  <Translated
                    locale={locale}
                    message="you.moreFollows"
                    count={follows.length - HUB_FOLLOWS}
                  />
                </Link>
              </li>
            )}
          </ul>
        )}
        <div className="flex flex-wrap gap-x-5">
          {follows.length > 0 && (
            <Link href={`/${locale}/following`} className={textLink} data-testid="you-feed">
              <Translated locale={locale} message="feed.title" />
            </Link>
          )}
          <Link
            href={stepHref(locale, 'teams', `/${locale}/you`)}
            className={textLink}
            data-testid="you-find-team"
          >
            <Translated locale={locale} message="profile.steps.followLink" />
          </Link>
        </div>
      </Card>

      <nav aria-label={pages.text} lang={pages.lang} data-testid="you-pages">
        <ul className="flex flex-col divide-y divide-default rounded border border-default bg-surface px-4">
          {PAGES.map(({ id, path, label }) => (
            <li key={id}>
              <Link
                href={`/${locale}${path}`}
                className="flex min-h-12 items-center justify-between gap-3 font-medium"
                data-testid={`you-${id}`}
              >
                <Translated locale={locale} message={label} />
                <Icon name="forward" className="text-muted" />
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </main>
  );
}

/** The rating as it stands: its figure and tier, and below the floor the way to it. */
function Rating({
  locale,
  rating,
  failed,
  line,
}: {
  locale: string;
  rating: ApiResult<MyRatingResponse>;
  failed: (message: MessageKey) => ReactNode;
  line: (message: MessageKey, testId?: string) => ReactNode;
}) {
  if (!rating.ok) return failed('profile.rating.unreachable');
  const { rating: now, floor } = rating.data;
  const progress = floorProgress(now?.settled_count ?? 0, floor);
  return (
    <>
      {now === null ? (
        line('profile.rating.none', 'you-not-rated')
      ) : (
        <p className="flex items-baseline gap-3">
          <b className="text-2xl font-semibold tabular-nums" data-testid="you-rating-value">
            {ratingLabel(now, locale)}
          </b>
          <span className="text-sm text-muted">{tierLabel(now.tier, locale)}</span>
        </p>
      )}
      {progress !== null && <SettledProgressBar locale={locale} own progress={progress} />}
    </>
  );
}
