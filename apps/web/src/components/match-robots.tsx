import type { MatchRobotsResponse } from '@fmip/contracts';
import { MemberName } from '@/components/member-name';
import { DataCard, TITLE } from '@/components/match-centre-cards';
import { RobotSentence } from '@/components/robot-parts';
import { ScorePair } from '@/components/score';
import { Translated } from '@/components/translated';
import Link from '@/components/ui/link';
import { message } from '@/i18n/messages';
import { asLocale, confidenceText, richMessage, scoreText } from '@/lib/prediction-text';
import { robotStanding } from '@/lib/robots-page';

/**
 * What the site's robots picked on this match (T-2368, D-610): a fourth thing,
 * under its own heading, apart from the model's forecast, the founder's
 * analysis and the members' picks (rule 6). Each stands for itself: there is
 * no sum of them and no majority, which would read as a forecast. Before the
 * reader has picked there is only how many have, so that no robot leads a
 * pick. With no robot's pick there is nothing: a match the robots left out is
 * no gap in the match's data.
 */
export function MatchRobots({
  answer,
  locale: given,
}: {
  answer: MatchRobotsResponse | null;
  locale: string;
}) {
  if (answer === null || answer.state === 'none') return null;
  const locale = asLocale(given);
  const { state, count, robots } = answer;
  const [first, rest] = [robots.slice(0, IN_THE_OPEN), robots.slice(IN_THE_OPEN)];
  return (
    <section aria-labelledby="match-robots" data-testid="match-robots" data-state={state}>
      <DataCard>
        <div className="flex flex-col gap-3">
          <h2 id="match-robots" className={TITLE}>
            <Translated locale={locale} message="matchRobots.heading" />
          </h2>
          <p className="text-sm text-muted">
            <Translated locale={locale} message="matchRobots.what" />{' '}
            <Link href={`/${locale}/robots`} className="underline">
              <Translated locale={locale} message="matchRobots.more" />
            </Link>
          </p>
          {state === 'held' ? (
            <p data-testid="match-robots-held">
              <Translated locale={locale} message="matchRobots.held" count={count} />
            </p>
          ) : (
            <>
              <Robots robots={first} locale={locale} />
              {rest.length > 0 && (
                <details>
                  <summary
                    className="min-h-touch cursor-pointer content-center text-sm md:min-h-0"
                    data-testid="match-robots-rest"
                  >
                    <Translated locale={locale} message="matchRobots.rest" count={rest.length} />
                  </summary>
                  <div className="mt-3">
                    <Robots robots={rest} locale={locale} />
                  </div>
                </details>
              )}
            </>
          )}
        </div>
      </DataCard>
    </section>
  );
}

/** How many stand in the open; the others are one press away. */
const IN_THE_OPEN = 4;

function Robots({
  robots,
  locale,
}: {
  robots: MatchRobotsResponse['robots'];
  locale: ReturnType<typeof asLocale>;
}) {
  return (
    <ul className="grid gap-x-6 gap-y-4 md:grid-cols-2">
      {robots.map(({ username, followed, pick, said, result }) => (
        <li
          key={username}
          className="flex flex-col gap-1 border-t border-default pt-3"
          data-testid="match-robot"
          data-robot={username}
        >
          <div className="flex items-baseline justify-between gap-3">
            <MemberName
              locale={locale}
              member={{ username }}
              link
              className="font-semibold hover:underline"
            />
            <b className="text-lg leading-none font-black">
              <ScorePair locale={locale}>{scoreText(locale, pick.home, pick.away)}</ScorePair>
            </b>
          </div>
          <p className="flex flex-wrap gap-x-3 text-sm text-muted">
            <span>{confidenceText(locale, pick.confidence)}</span>
            {result !== null && (
              <span data-testid="match-robot-result">
                <Translated locale={locale} message={robotStanding(result, false)} />
                {result.kind === 'settled' && (
                  <>
                    {' · '}
                    {richMessage(message(locale, 'robotProfile.ninety'), {
                      score: (
                        <ScorePair locale={locale}>
                          {scoreText(locale, result.home, result.away)}
                        </ScorePair>
                      ),
                    })}
                  </>
                )}
              </span>
            )}
            {followed && (
              <span data-testid="match-robot-followed">
                <Translated locale={locale} message="story.follow.following" />
              </span>
            )}
          </p>
          {said !== null && (
            <RobotSentence locale={locale} words={said} testId="match-robot-said" />
          )}
        </li>
      ))}
    </ul>
  );
}
