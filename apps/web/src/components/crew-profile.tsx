import type { FriendStatus, PredictionHistoryResponse, ProfileView } from '@fmip/contracts';
import { StartConversation } from '@/components/conversation-controls';
import { FollowSubmit } from '@/components/follow-submit';
import { FriendControls } from '@/components/friend-controls';
import { MemberHandle, MemberName } from '@/components/member-name';
import { MemberWords } from '@/components/member-words';
import { PredictionHistory } from '@/components/prediction-history';
import { Translated } from '@/components/translated';
import Link from '@/components/ui/link';
import { Notice } from '@/components/ui';
import type { Locale } from '@/i18n/locales';
import type { ApiResult } from '@/lib/api';
import { setRobotFollowAction } from '@/lib/panel-social-actions';
import { loginHref } from '@/lib/return-to';
import { NAME_WRAP } from '@/lib/word-fit';

/**
 * One of the robots that use the site as a member does (T-2452, D-658), at
 * `/u/agent-crew-…`: what it is, before anything it says of itself; a follow
 * for everybody; friendship and messages for the members on its list, and a
 * sentence for the others; a block and a report in every state. No rating, no
 * achievements, no comparison and no card to share: it has none of them.
 *
 * Its pick on a match still open is not in the answer unless the reader has
 * picked that match (D-658 point 8), and the page says how many it holds back.
 */
export function CrewProfile({
  locale,
  profile,
  following,
  friend,
  history,
  page,
  timeZone,
}: {
  locale: Locale;
  profile: Extract<ProfileView, { kind: 'visible' }>['profile'];
  /** Whether the reader follows it; null when they cannot, or when that could not be read. */
  following: boolean | 'guest' | null;
  /** Null for a guest. */
  friend: FriendStatus | null;
  history: ApiResult<PredictionHistoryResponse>;
  page: number;
  timeZone: string;
}) {
  const { username } = profile;
  const href = `/${locale}/u/${username}`;
  const picks = history.ok && history.data.kind === 'visible' ? history.data : null;
  const withheld = picks?.withheld ?? 0;
  return (
    <main
      className="mx-auto flex max-w-3xl flex-col gap-8 p-4 md:p-8"
      data-testid="crew-profile"
      data-robot={username}
    >
      <header className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h1 className={`text-2xl font-semibold ${NAME_WRAP}`} data-testid="profile-name">
            <MemberName locale={locale} member={profile} />
          </h1>
          <MemberHandle
            username={username}
            className={`text-muted ${NAME_WRAP}`}
            data-testid="profile-handle"
          />
        </div>
        <p data-testid="crew-what">
          <Translated locale={locale} message="crewProfile.what" />{' '}
          <Link href={`/${locale}/robots`} className="underline" data-testid="crew-all">
            <Translated locale={locale} message="robotProfile.all" />
          </Link>
        </p>
        <p className="text-sm text-muted">
          <Translated locale={locale} message="crewProfile.apart" />
        </p>
        {following === 'guest' ? (
          <p className="text-sm">
            <Link href={loginHref(locale, href)} className="underline" data-testid="crew-sign-in">
              <Translated locale={locale} message="crewProfile.signIn" />
            </Link>
          </p>
        ) : (
          following !== null && (
            <form
              action={setRobotFollowAction.bind(null, locale, username, !following)}
              className="flex flex-wrap items-center gap-x-3 gap-y-1"
            >
              <FollowSubmit locale={locale} followed={following} size="sm" testId="crew-follow" />
              <span className="text-sm text-muted">
                <Translated locale={locale} message="crewProfile.followed" />
              </span>
            </form>
          )
        )}
        {friend !== null && (
          <div className="flex min-w-0 max-w-full flex-wrap items-start gap-4">
            <FriendControls locale={locale} username={username} status={friend} />
            {friend === 'friends' && <StartConversation locale={locale} username={username} />}
          </div>
        )}
      </header>

      {profile.bio !== null && (
        <section aria-labelledby="crew-bio" className="flex flex-col gap-2">
          <h2 id="crew-bio" className="text-lg font-semibold">
            <Translated locale={locale} message="crewProfile.bio" />
          </h2>
          <MemberWords
            text={profile.bio}
            className="whitespace-pre-line"
            data-testid="profile-bio"
          />
        </section>
      )}

      <section aria-labelledby="crew-picks" className="flex flex-col gap-2">
        <h2 id="crew-picks" className="text-lg font-semibold">
          <Translated locale={locale} message="robotProfile.picks" />
        </h2>
        {picks === null ? (
          <Notice tone="danger" data-testid="history-unreachable">
            <Translated locale={locale} message="crewProfile.picksUnreachable" />
          </Notice>
        ) : (
          <>
            {withheld > 0 && (
              <p className="text-sm text-muted" data-testid="robot-withheld">
                <Translated locale={locale} message="robotProfile.withheld" count={withheld} />
              </p>
            )}
            {(picks.items.length > 0 || page > 1 || withheld === 0) && (
              <PredictionHistory
                locale={locale}
                timeZone={timeZone}
                items={picks.items}
                total={picks.total}
                page={page}
                pageHref={(n) => (n > 1 ? `${href}?page=${n}` : href)}
              />
            )}
          </>
        )}
      </section>
    </main>
  );
}
