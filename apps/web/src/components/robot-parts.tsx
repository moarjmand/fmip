import type { RobotRule, RobotView } from '@fmip/contracts';
import { Translated } from '@/components/translated';
import { formatDate } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { message } from '@/i18n/messages';
import { plainNumber, richMessage } from '@/lib/prediction-text';
import { ROBOT_FLOOR } from '@/lib/robots-page';

/** A score inside a robot's sentence stays on one line. */
const SCORE = /(\p{Nd})–(\p{Nd})/gu;

/**
 * A sentence of a robot: Persian on the Persian pages, English on every other,
 * where it is marked as English. Its team wrote both; neither is a translation.
 */
export function RobotSentence({
  locale,
  words,
  testId,
}: {
  locale: Locale;
  words: { en: string; fa: string };
  testId: string;
}) {
  const persian = locale === 'fa';
  return (
    <p lang={persian ? 'fa' : 'en'} dir={persian ? 'rtl' : 'ltr'} data-testid={testId}>
      {(persian ? words.fa : words.en).replace(SCORE, '$1\u2060–\u2060$2')}
    </p>
  );
}

export function RobotDay({ locale, iso }: { locale: Locale; iso: string }) {
  return (
    <time dateTime={iso}>
      {formatDate(locale, iso, 'UTC', { day: 'numeric', month: 'long', year: 'numeric' })}
    </time>
  );
}

/** The rule in full, and since when it has read so. */
export function RobotRuleText({ locale, rule }: { locale: Locale; rule: RobotRule }) {
  return (
    <>
      <RobotSentence locale={locale} words={rule} testId="robot-rule" />
      <p className="text-xs text-muted">
        {richMessage(
          message(locale, rule.version === 1 ? 'robotsPage.since' : 'robotsPage.sinceVersion'),
          {
            date: <RobotDay locale={locale} iso={rule.since} />,
          },
        )}
      </p>
    </>
  );
}

/**
 * How its picks came out, counted (rule 8). `share` is null under the floor:
 * then it says only how many there are (rule 3).
 */
export function RobotRecordLine({
  locale,
  robot,
  share,
}: {
  locale: Locale;
  robot: Pick<RobotView, 'record' | 'acting'>;
  share: number | null;
}) {
  const { record } = robot;
  return (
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
  );
}
