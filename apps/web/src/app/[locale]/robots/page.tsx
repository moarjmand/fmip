import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import type { RobotView } from '@fmip/contracts';
import { MemberName } from '@/components/member-name';
import { Translated } from '@/components/translated';
import { Notice } from '@/components/ui';
import { formatDate } from '@/i18n/format';
import { type Locale } from '@/i18n/locales';
import { message, t } from '@/i18n/messages';
import { fetchRobots } from '@/lib/api';
import { asLocale, plainNumber, richMessage } from '@/lib/prediction-text';
import { ROBOT_FLOOR, YARDSTICK, rankRobots } from '@/lib/robots-page';
import { notFoundMetadata, pageMetadata, unavailableMetadata } from '@/lib/seo';
import { formatPercent } from '@/lib/words';

export const dynamic = 'force-dynamic';

const readRobots = cache(fetchRobots);
/** A score inside a rule's sentence stays on one line. */
const SCORE = /(\p{Nd})–(\p{Nd})/gu;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const l = asLocale(locale);
  const result = await readRobots();
  const title = t(l, 'robotsPage.title');
  if (!result.ok) return unavailableMetadata(title);
  if (result.data.robots.length === 0) return notFoundMetadata(locale);
  return pageMetadata({
    locale,
    path: '/robots',
    title,
    description: t(l, 'robotsPage.description'),
  });
}

/**
 * The site's robots (T-2366, D-610): the one rule each follows, in full, and
 * how its picks came out, beside those of a robot that tosses a coin. There is
 * no page while no robot is shown. A robot's record is its own: apart from the
 * model, the founder and the members (rule 6), and no rating (rule 8). With
 * fewer finished picks than the floor it has no share, and the page says so
 * (rule 3).
 */
export default async function RobotsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const l = asLocale(locale);
  const result = await readRobots();
  if (result.ok && result.data.robots.length === 0) notFound();
  const { ranked, waiting, coin } = rankRobots(result.ok ? result.data.robots : []);

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-8 p-4 md:p-8">
      <header className="flex flex-col gap-3">
        <h1 className="border-s-4 border-s-accent ps-4 text-2xl font-semibold" data-testid="title">
          <Translated locale={l} message="robotsPage.heading" />
        </h1>
        {result.ok && (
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

      {!result.ok && (
        <Notice tone="warning" data-testid="robots-unavailable">
          <Translated locale={l} message="robotsPage.unavailable" />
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
  const { record, rule } = robot;
  const persian = locale === 'fa';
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
      <p className="flex flex-wrap gap-x-3 text-sm text-muted" data-testid="robot-record">
        <span>
          {share === null
            ? richMessage(message(locale, 'robotsPage.soFar'), {
                settled: plainNumber(locale, record.settled),
                floor: plainNumber(locale, ROBOT_FLOOR),
              })
            : richMessage(message(locale, 'robotsPage.right'), {
                right: plainNumber(locale, record.outcome_right),
                settled: plainNumber(locale, record.settled),
              })}
        </span>
        {share !== null && (
          <span>
            <Translated locale={locale} message="robotsPage.exact" count={record.score_right} />
          </span>
        )}
        {record.passed > 0 && (
          <span>
            <Translated locale={locale} message="robotsPage.passed" count={record.passed} />
          </span>
        )}
        {!robot.acting && (
          <span data-testid="robot-stopped">
            <Translated locale={locale} message="robotsPage.stopped" />
          </span>
        )}
      </p>
      <p lang={persian ? 'fa' : 'en'} dir={persian ? 'rtl' : 'ltr'} data-testid="robot-rule">
        {(persian ? rule.fa : rule.en).replace(SCORE, '$1\u2060–\u2060$2')}
      </p>
      <p className="text-xs text-muted">
        {richMessage(
          message(locale, rule.version === 1 ? 'robotsPage.since' : 'robotsPage.sinceVersion'),
          {
            date: (
              <time dateTime={rule.since}>
                {formatDate(locale, rule.since, 'UTC', {
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                })}
              </time>
            ),
          },
        )}
      </p>
    </li>
  );
}
