import {
  ROBOT_PICKS_LAST_PAGE,
  ROBOT_PICKS_PAGE,
  type RobotPick,
  type RobotResponse,
} from '@fmip/contracts';
import { FollowSubmit } from '@/components/follow-submit';
import { MemberHandle, MemberName } from '@/components/member-name';
import { ReportMember } from '@/components/report-member';
import { RobotDay, RobotRecordLine, RobotRuleText, RobotSentence } from '@/components/robot-parts';
import { ScorePair } from '@/components/score';
import { Translated } from '@/components/translated';
import Link from '@/components/ui/link';
import type { Locale } from '@/i18n/locales';
import { attribute, message } from '@/i18n/messages';
import { setRobotFollowAction } from '@/lib/panel-social-actions';
import { formatSubmitted } from '@/lib/prediction-history';
import { confidenceText, plainNumber, richMessage, scoreText } from '@/lib/prediction-text';
import { loginHref } from '@/lib/return-to';
import { ROBOT_FLOOR, robotStanding } from '@/lib/robots-page';
import { NAME_WRAP } from '@/lib/word-fit';
import { formatPercent } from '@/lib/words';

/**
 * One of the site's robots (T-2367, D-610) at `/u/agent-…`: its rule, its
 * record, its picks and what it said of each. Nothing a person's page has and
 * a robot has not: no friends, no messages, no rating, no achievements, no
 * favourite teams, no country, no comparison and no card to share. Its pick on
 * a match still open is not in the answer unless the reader has picked that
 * match (D-610 point 9), and the page says how many it holds back.
 *
 * A signed-in reader can report it (D-650): a person reads what is said of its
 * words. There is no block to press, since a robot reaches nobody: no message,
 * no request, no reply. Not following it is all a block would do.
 */
export function RobotProfile({
  locale,
  view,
  following,
  reportable,
  timeZone,
  now,
}: {
  locale: Locale;
  view: RobotResponse;
  /** Whether the reader follows it; null when they cannot, or when that could not be read. */
  following: boolean | 'guest' | null;
  /** Whether the reader is signed in, and so can report it. */
  reportable: boolean;
  timeZone: string;
  now: Date;
}) {
  const { robot, rules, picks, total, withheld, page } = view;
  const { username, record } = robot;
  const href = `/${locale}/u/${username}`;
  const share = record.settled < ROBOT_FLOOR ? null : (100 * record.outcome_right) / record.settled;
  const earlier = rules.slice(1);
  return (
    <main
      className="mx-auto flex max-w-3xl flex-col gap-8 p-4 md:p-8"
      data-testid="robot-profile"
      data-robot={username}
    >
      <header className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h1 className={`text-2xl font-semibold ${NAME_WRAP}`} data-testid="profile-name">
            <MemberName locale={locale} member={robot} />
          </h1>
          <MemberHandle username={username} className="text-muted" />
        </div>
        <p>
          <Translated locale={locale} message="robotProfile.what" />{' '}
          <Link href={`/${locale}/robots`} className="underline" data-testid="robot-all">
            <Translated locale={locale} message="robotProfile.all" />
          </Link>
        </p>
        {following === 'guest' ? (
          <p className="text-sm">
            <Link href={loginHref(locale, href)} className="underline" data-testid="robot-sign-in">
              <Translated locale={locale} message="robotProfile.signIn" />
            </Link>
          </p>
        ) : (
          following !== null && (
            <form
              action={setRobotFollowAction.bind(null, locale, username, !following)}
              className="flex flex-wrap items-center gap-x-3 gap-y-1"
            >
              <FollowSubmit locale={locale} followed={following} size="sm" testId="robot-follow" />
              <span className="text-sm text-muted">
                <Translated locale={locale} message="robotProfile.followed" />
              </span>
            </form>
          )
        )}
      </header>

      <section aria-labelledby="robot-rule" className="flex flex-col gap-2">
        <h2 id="robot-rule" className="text-lg font-semibold">
          <Translated locale={locale} message="robotProfile.rule" />
        </h2>
        <RobotRuleText locale={locale} rule={robot.rule} />
        {earlier.length > 0 && (
          <details className="text-sm" data-testid="robot-earlier">
            <summary>
              <Translated
                locale={locale}
                message="robotProfile.earlierRules"
                count={earlier.length}
              />
            </summary>
            <ol className="mt-2 flex flex-col gap-3">
              {earlier.map((rule) => (
                <li key={rule.version}>
                  <RobotSentence locale={locale} words={rule} testId="robot-earlier-rule" />
                  <p className="text-xs text-muted">
                    {richMessage(message(locale, 'robotProfile.from'), {
                      date: <RobotDay locale={locale} iso={rule.since} />,
                    })}
                  </p>
                </li>
              ))}
            </ol>
          </details>
        )}
      </section>

      <section aria-labelledby="robot-record" className="flex flex-col gap-2">
        <h2 id="robot-record" className="text-lg font-semibold">
          <Translated locale={locale} message="robotProfile.record" />
        </h2>
        {share !== null && (
          <b className="text-2xl leading-none font-black" data-testid="robot-share">
            {formatPercent(locale, share, 0)}
          </b>
        )}
        <RobotRecordLine locale={locale} robot={robot} share={share} />
        <p className="text-sm text-muted" data-testid="robot-how">
          {share === null && (
            <>
              {richMessage(message(locale, 'robotsPage.waitingWhy'), {
                floor: plainNumber(locale, ROBOT_FLOOR),
              })}{' '}
            </>
          )}
          <Translated locale={locale} message="robotsPage.recordHow" />
        </p>
      </section>

      <section aria-labelledby="robot-picks" className="flex flex-col gap-2">
        <h2 id="robot-picks" className="text-lg font-semibold">
          <Translated locale={locale} message="robotProfile.picks" />
        </h2>
        {withheld > 0 && (
          <p className="text-sm text-muted" data-testid="robot-withheld">
            <Translated locale={locale} message="robotProfile.withheld" count={withheld} />
          </p>
        )}
        {picks.length === 0 ? (
          (total > 0 || withheld === 0) && (
            <p className="text-sm text-muted" data-testid="robot-none">
              <Translated
                locale={locale}
                message={total > 0 ? 'history.emptyPage' : 'robotProfile.none'}
              />
            </p>
          )
        ) : (
          <ol className="flex flex-col divide-y divide-default">
            {picks.map((pick) => (
              <Pick key={pick.match.id} locale={locale} pick={pick} timeZone={timeZone} now={now} />
            ))}
          </ol>
        )}
        <Pages locale={locale} total={total} page={page} href={href} />
      </section>

      {reportable && <ReportMember locale={locale} username={username} />}
    </main>
  );
}

function Pick({
  locale,
  pick,
  timeZone,
  now,
}: {
  locale: Locale;
  pick: RobotPick;
  timeZone: string;
  now: Date;
}) {
  const { match, result, said } = pick;
  const isOpen =
    ['scheduled', 'postponed'].includes(match.status) && Date.parse(match.kickoff_at) > +now;
  const score = (home: number, away: number) => (
    <ScorePair locale={locale}>{scoreText(locale, home, away)}</ScorePair>
  );
  return (
    <li className="flex flex-col gap-1 py-3" data-testid="robot-pick" data-match={match.id}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Link href={`/${locale}/match/${match.id}`} className="font-medium underline">
          {richMessage(message(locale, 'predictions.matchTitle'), {
            home: <bdi>{match.home.name}</bdi>,
            away: <bdi>{match.away.name}</bdi>,
          })}
        </Link>
        <span className="text-xs text-muted">
          <bdi>{match.competition.name}</bdi> ·{' '}
          <time dateTime={match.kickoff_at}>
            {formatSubmitted(locale, match.kickoff_at, timeZone)}
          </time>
        </span>
      </div>
      <p className="text-sm">
        {richMessage(message(locale, 'robotProfile.pick'), {
          score: <b>{score(pick.pick.home, pick.pick.away)}</b>,
          confidence: confidenceText(locale, pick.pick.confidence),
        })}
      </p>
      {said !== null && <RobotSentence locale={locale} words={said} testId="robot-said" />}
      <p className="text-sm text-muted" data-testid="robot-result">
        <Translated locale={locale} message={robotStanding(result, isOpen)} />
        {result?.kind === 'settled' && (
          <>
            {' · '}
            {richMessage(message(locale, 'robotProfile.ninety'), {
              score: score(result.home, result.away),
            })}
          </>
        )}
      </p>
    </li>
  );
}

function Pages({
  locale,
  total,
  page,
  href,
}: {
  locale: Locale;
  total: number;
  page: number;
  href: string;
}) {
  const pages = Math.ceil(total / ROBOT_PICKS_PAGE);
  if (pages < 2) return null;
  const nav = attribute(locale, 'history.pages');
  const to = (n: number) => (n > 1 ? `${href}?page=${n}` : href);
  return (
    <nav
      aria-label={nav.text}
      lang={nav.lang}
      className="flex flex-wrap items-center gap-3 text-sm"
      data-testid="robot-pages"
    >
      {page > 1 && (
        <Link href={to(Math.min(page - 1, pages))} className="underline">
          <Translated locale={locale} message="history.newer" />
        </Link>
      )}
      <span className="text-muted">
        <Translated
          locale={locale}
          message="history.pageOf"
          count={total}
          params={{ page: plainNumber(locale, page), pages: plainNumber(locale, pages) }}
        />
      </span>
      {page < Math.min(pages, ROBOT_PICKS_LAST_PAGE) && (
        <Link href={to(page + 1)} className="underline">
          <Translated locale={locale} message="history.older" />
        </Link>
      )}
    </nav>
  );
}
