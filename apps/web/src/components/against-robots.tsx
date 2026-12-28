import type { AgainstRobotsResponse } from '@fmip/contracts';
import { MemberName } from '@/components/member-name';
import { Translated } from '@/components/translated';
import type { Locale } from '@/i18n/locales';
import type { MessageKey } from '@/i18n/messages';
import type { ApiResult } from '@/lib/api';
import { plainNumber } from '@/lib/prediction-text';

const HEAD: MessageKey[] = [
  'againstRobots.robot',
  'againstRobots.matches',
  'againstRobots.you',
  'againstRobots.it',
];

/**
 * The reader beside each robot (T-2369), for the reader alone: of the matches
 * both picked, how many results each was right about. Counts, with no points,
 * no rank and no winner named (D-610 point 8). A guest has no such part.
 */
export function AgainstRobots({
  answer,
  locale,
}: {
  answer: ApiResult<AgainstRobotsResponse> | null;
  locale: Locale;
}) {
  if (answer === null || (!answer.ok && answer.status === 401)) return null;
  const robots = answer.ok ? answer.data.robots : null;
  return (
    <section
      aria-labelledby="against-robots"
      className="flex flex-col gap-3"
      data-testid="against-robots"
    >
      <h2 id="against-robots" className="text-lg font-semibold">
        <Translated locale={locale} message="againstRobots.heading" />
      </h2>
      <p className="text-sm text-muted">
        <Translated
          locale={locale}
          message={
            robots === null
              ? 'againstRobots.unavailable'
              : robots.length === 0
                ? 'againstRobots.none'
                : 'againstRobots.how'
          }
        />
      </p>
      {robots !== null && robots.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                {HEAD.map((key, i) => (
                  <th
                    key={key}
                    scope="col"
                    className={`py-2 font-normal text-muted ${i === 0 ? 'text-start' : 'ps-3 text-end'}`}
                  >
                    <Translated locale={locale} message={key} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {robots.map(({ username, matches, you, robot }) => (
                <tr key={username} className="border-t border-default" data-robot={username}>
                  <th scope="row" className="py-2 text-start font-semibold">
                    <MemberName
                      locale={locale}
                      member={{ username }}
                      link
                      className="hover:underline"
                    />
                  </th>
                  {[matches, you.outcome_right, robot.outcome_right].map((figure, i) => (
                    <td key={i} className="ps-3 text-end tabular-nums">
                      {plainNumber(locale, figure)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
