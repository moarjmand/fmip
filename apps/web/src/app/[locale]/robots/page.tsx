import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import type { RobotView } from '@fmip/contracts';
import { AgainstRobots } from '@/components/against-robots';
import { CrewList } from '@/components/crew-list';
import { MemberName } from '@/components/member-name';
import { RobotRecordLine, RobotRuleText } from '@/components/robot-parts';
import { Translated } from '@/components/translated';
import { Notice } from '@/components/ui';
import { type Locale } from '@/i18n/locales';
import { message, t } from '@/i18n/messages';
import { fetchAgainstRobots, fetchCrew, fetchRobots } from '@/lib/api';
import { asLocale, plainNumber, richMessage } from '@/lib/prediction-text';
import { ROBOT_FLOOR, YARDSTICK, rankRobots } from '@/lib/robots-page';
import { notFoundMetadata, pageMetadata, unavailableMetadata } from '@/lib/seo';
import { sessionCookieHeader } from '@/lib/session';
import { formatPercent } from '@/lib/words';

export const dynamic = 'force-dynamic';

/** The twelve that predict by a rule, and the crew: who is shown of each, one read a request. */
const readRobots = cache(async () => {
  const [result, crew] = await Promise.all([fetchRobots(), fetchCrew()]);
  const faces = crew.ok ? crew.data.crew : [];
  return {
    result,
    crew: faces,
    /** Nobody of either is shown, and both answers say so. */
    nobody: result.ok && crew.ok && result.data.robots.length === 0 && faces.length === 0,
    ok: result.ok && crew.ok,
  };
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const l = asLocale(locale);
  const { result, nobody, ok } = await readRobots();
  const title = t(l, 'robotsPage.title');
  if (nobody) return notFoundMetadata(locale);
  if (!ok) return unavailableMetadata(title);
  return pageMetadata({
    locale,
    path: '/robots',
    title,
    description: t(
      l,
      result.ok && result.data.robots.length > 0 ? 'robotsPage.description' : 'crew.description',
    ),
  });
}

/**
 * The site's robots (T-2366, D-610): the one rule each follows, in full, and
 * how its picks came out, beside those of a robot that tosses a coin. There is
 * no page while no robot is shown. A robot's record is its own: apart from the
 * model, the founder and the members (rule 6), and no rating (rule 8). With
 * fewer finished picks than the floor it has no share, and the page says so
 * (rule 3).
 *
 * Under them the crew (T-2469, D-658), the robots that use the site as members
 * do; while none of the twelve is shown, the page is theirs alone.
 */
export default async function RobotsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const l = asLocale(locale);
  const { result, crew, nobody, ok } = await readRobots();
  if (nobody) notFound();
  const robots = result.ok ? result.data.robots : [];
  const cookie = await sessionCookieHeader();
  const against =
    cookie === undefined || robots.length === 0 ? null : await fetchAgainstRobots(cookie);
  const { ranked, waiting, coin } = rankRobots(robots);

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-8 p-4 md:p-8">
      <header className="flex flex-col gap-3">
        <h1 className="border-s-4 border-s-accent ps-4 text-2xl font-semibold" data-testid="title">
          <Translated locale={l} message="robotsPage.heading" />
        </h1>
        {robots.length > 0 && (
          <>
            <p data-testid="robots-lead">
              <Translated
                locale={l}
                message="robotsPage.lead"
                count={ranked.length + waiting.length}
              />
            </p>
            <p className="text-sm text-muted" data-testid="robots-apart">
              <Translated locale={l} message="robotsPage.apart" />
            </p>
          </>
        )}
      </header>

      {!ok && (
        <Notice tone="warning" data-testid="robots-unavailable">
          {/* One of the two lists was read: it stands below, and only the other is missing. */}
          <Translated
            locale={l}
            message={
              robots.length > 0 || crew.length > 0
                ? 'robotsPage.someUnavailable'
                : 'robotsPage.unavailable'
            }
          />
        </Notice>
      )}

      {ranked.length > 0 && (
        <section aria-labelledby="robots-record" className="flex flex-col gap-3">
          <h2 id="robots-record" className="text-lg font-semibold">
            <Translated locale={l} message="robotsPage.record" />
          </h2>
          <p className="text-sm text-muted">
            <Translated locale={l} message="robotsPage.recordHow" />
            {coin !== null && ranked.length > 1 && (
              <>
                {' '}
                <span data-testid="robots-coin">
                  {richMessage(message(l, 'robotsPage.coin'), {
                    mark: (
                      <span
                        aria-hidden="true"
                        className="inline-block h-3 w-0.5 bg-accent align-middle"
                      />
                    ),
                  })}
                </span>
              </>
            )}
          </p>
          <ol className="flex flex-col">
            {ranked.map((robot) => (
              <Robot
                key={robot.username}
                robot={robot}
                share={robot.share}
                coin={coin}
                locale={l}
              />
            ))}
          </ol>
        </section>
      )}

      <AgainstRobots answer={against} locale={l} />

      {waiting.length > 0 && (
        <section aria-labelledby="robots-waiting" className="flex flex-col gap-3">
          <h2 id="robots-waiting" className="text-lg font-semibold">
            <Translated locale={l} message="robotsPage.waiting" />
          </h2>
          <p className="text-sm text-muted">
            {richMessage(message(l, 'robotsPage.waitingWhy'), {
              floor: plainNumber(l, ROBOT_FLOOR),
            })}
          </p>
          <ul className="flex flex-col">
            {waiting.map((robot) => (
              <Robot key={robot.username} robot={robot} share={null} coin={null} locale={l} />
            ))}
          </ul>
        </section>
      )}

      {crew.length > 0 && <CrewList locale={l} crew={crew} />}
    </main>
  );
}

function Robot({
  robot,
  share,
  coin,
  locale,
}: {
  robot: RobotView;
  /** Null under the floor: no share is said. */
  share: number | null;
  coin: number | null;
  locale: Locale;
}) {
  const { rule } = robot;
  return (
    <li
      className="flex flex-col gap-2 border-t border-default py-4"
      data-testid="robot"
      data-robot={robot.username}
    >
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="font-semibold">
          <MemberName locale={locale} member={robot} link className="hover:underline" />
        </h3>
        {share !== null && (
          <b className="text-2xl leading-none font-black" data-testid="robot-share">
            {formatPercent(locale, share, 0)}
          </b>
        )}
      </div>
      {share !== null && (
        <div aria-hidden="true" className="relative h-2 rounded-xs bg-surface-raised">
          <span
            className="absolute inset-y-0 start-0 rounded-xs bg-fg"
            style={{ inlineSize: `${share}%` }}
          />
          {coin !== null && robot.username !== YARDSTICK && (
            <span
              className="absolute -inset-y-1 w-0.5 bg-accent"
              style={{ insetInlineStart: `${coin}%` }}
              data-testid="robot-coin"
            />
          )}
        </div>
      )}
      <RobotRecordLine locale={locale} robot={robot} share={share} />
      <RobotRuleText locale={locale} rule={rule} />
    </li>
  );
}
