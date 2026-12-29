import { Fragment, type ReactNode } from 'react';
import type {
  ConsoleRobot,
  ConsoleRobotCall,
  ConsoleRobotOutcome,
  ConsoleRobotResponse,
  ConsoleRobotsResponse,
  ConsoleSiteActing,
} from '@fmip/contracts';
import {
  CONSOLE_ROBOT_CALLS_PAGE,
  CONSOLE_ROBOT_OVERDUE_HOURS,
  CONSOLE_ROBOT_PAGES,
  CONSOLE_ROBOT_OUTCOMES,
  CONSOLE_ROBOTS_ALL,
} from '@fmip/contracts/console';
import { useT } from '#console-t';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { type ConsoleT, plural } from '@/lib/console-lang';
import { changeRobots } from '@/lib/console-robots-actions';
import { LINK } from './form-styles';
import { Pager } from './pager';
import {
  BASELINE,
  CHANGE_WORDS,
  ENOUGH_SETTLED,
  OUTCOME_FILTERS,
  RESULT_WORDS,
  ROBOTS_PATH,
  resultOf,
  robotName,
  robotOffer,
  robotReason,
  robotSection,
  ruleWords,
} from './robot-words';
import { SiteChange, SiteForms, SiteReadAt, SiteSaid, SiteStale } from './site-change';
import { Mark } from './site-mark';
import { SITE_ACTING_WORDS } from './site-words';
import { Badge, Card, Stat } from './ui';

/**
 * The site's robots on the console (T-2363, D-615): what each one's rule is,
 * what it did with the matches, how that came out, and the buttons that stop
 * them. Their record stands apart from the forecast model's and from any
 * member's (rule 6), and a small one is counted, never made a percentage.
 */

export const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
export const WORKS = 'border-success text-success';
export const STOPPED = 'border-danger text-danger';
export const SHOWN = 'border-warning text-warning';

const newest = (robots: readonly ConsoleRobot[]): string =>
  robots.reduce((last, { switched_at: at }) => (at > last ? at : last), '');

export function RobotsOverview({ data }: { data: ConsoleRobotsResponse }) {
  const t = useT();
  const { robots } = data;
  if (robots.length === 0)
    return (
      <Card>
        <p className="font-bold text-fg">
          {t('هنوز رباتی ساخته نشده است.', 'No robot has been made yet.')}
        </p>
        <p className="mt-1 max-w-measure text-sm text-muted">
          {t(
            'ربات‌ها با یک فرمان روی سرور ساخته می‌شوند و در آغاز هم متوقف‌اند و هم از بازدیدکننده‌ها پنهان. تا آن وقت چیزی برای دیدن یا متوقف کردن نیست.',
            'The robots are made by a command on the server, and begin both stopped and hidden from visitors. Until then there is nothing to see here and nothing to stop.',
          )}
        </p>
      </Card>
    );
  const acting = robots.filter((robot) => robot.acting).length;
  const shown = robots.filter((robot) => robot.shown).length;
  const answered = robots.reduce((sum, { record }) => sum + record.picked + record.passed, 0);
  const missed = robots.reduce((sum, { record }) => sum + record.missed, 0);
  const { matches: late } = data.overdue;
  return (
    <SiteForms send={changeRobots}>
      <SiteStale at={data.generated_at} />
      <ReadOnly acting={data.acting} />
      <dl
        className="grid grid-cols-2 gap-2 lg:grid-cols-4 lg:gap-3"
        aria-label={t('در یک نگاه', 'At a glance')}
      >
        <Figure
          label={t('روشن‌اند', 'On')}
          value={t.n(acting)}
          tone={acting === 0 ? 'text-danger' : undefined}
        >
          {acting === robots.length
            ? t('هیچ‌کدام متوقف نیست', 'None is stopped')
            : t(
                `${t.n(robots.length - acting)} ربات متوقف است`,
                `${plural(robots.length - acting, 'robot')} stopped`,
              )}
        </Figure>
        <Figure label={t('بازدیدکننده‌ها می‌بینند', 'Visitors see')} value={t.n(shown)}>
          {shown === 0
            ? t('همه پنهان‌اند', 'All are hidden')
            : t(`از ${t.n(robots.length)} ربات`, `of ${plural(robots.length, 'robot')}`)}
        </Figure>
        <Figure label={t('جا مانده', 'Missed')} value={t.n(missed)}>
          {t(
            `بی‌پاسخ ماند، در کنار ${t.n(answered)} پاسخ به‌موقع`,
            `Left without an answer, beside ${t.n(answered)} given in time`,
          )}
        </Figure>
        <Figure
          label={t('آخرین بازی بررسی‌شده', 'Last match looked at')}
          value={
            data.looked_at === null ? '—' : t.ago(minutesBetween(data.looked_at, data.generated_at))
          }
          small
          tone={late > 0 ? 'text-danger' : undefined}
        >
          {late > 0 ? (
            <span className="text-danger">
              {t(
                `دیر شده: ${t.n(late)} بازی بیش از ${t.n(CONSOLE_ROBOT_OVERDUE_HOURS)} ساعت است که منتظر پاسخ است`,
                `Late: ${plural(late, 'match', 'matches')} waiting over ${CONSOLE_ROBOT_OVERDUE_HOURS} hours for an answer`,
              )}
            </span>
          ) : data.looked_at === null ? (
            t('هنوز هیچ بازی‌ای', 'No match yet')
          ) : (
            t.when(data.looked_at)
          )}
        </Figure>
      </dl>
      <Everyone robots={robots} may={data.acting === 'ready'} />
      <Records robots={robots} />
      <section aria-labelledby="robots-rules" className="flex flex-col gap-3">
        <h2 id="robots-rules" className="text-base font-bold text-fg">
          {t('قاعده‌ی هر ربات', 'Each robot’s rule')}
        </h2>
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {ordered(robots).map((robot) => (
            <RobotCard
              key={robot.name}
              robot={robot}
              now={data.generated_at}
              late={data.overdue.robots.includes(robot.name)}
              may={data.acting === 'ready'}
            />
          ))}
        </ul>
      </section>
      <SiteReadAt
        words={t(
          `خوانده‌شده در ${t.when(data.generated_at)}.`,
          `Read on ${t.when(data.generated_at)}.`,
        )}
      />
    </SiteForms>
  );
}

export const minutesBetween = (from: string, to: string): number =>
  Math.max(0, Math.floor((Date.parse(to) - Date.parse(from)) / 60_000));

export function ReadOnly({ acting }: { acting: ConsoleSiteActing }) {
  const t = useT();
  return acting === 'ready' ? null : (
    <p className="rounded-card border border-warning bg-surface p-4 text-sm text-fg">
      {t(SITE_ACTING_WORDS[acting])}
    </p>
  );
}

export function Figure({
  label,
  value,
  tone = 'text-fg',
  small = false,
  children,
}: {
  label: string;
  value: string;
  tone?: string;
  /** Words, not a number. */
  small?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col rounded-card border border-default bg-surface p-3 md:p-4">
      <dt className="text-sm font-semibold text-muted">{label}</dt>
      <dd className="flex flex-1 flex-col justify-between">
        <span
          className={`font-bold tabular-nums ${small ? 'py-1 text-lg' : 'text-2xl md:text-3xl'} ${tone}`}
        >
          {value}
        </span>
        <span className="mt-1 text-xs text-muted">{children}</span>
      </dd>
    </div>
  );
}

/** The changes of all of them at once: only those that would change something. */
function Everyone({ robots, may }: { robots: readonly ConsoleRobot[]; may: boolean }) {
  const t = useT();
  const about = {
    target: CONSOLE_ROBOTS_ALL,
    name: t('همه‌ی ربات‌ها', 'all the robots'),
    seen: newest(robots),
  };
  return (
    <Card title={t('همه با هم', 'All at once')}>
      <SiteSaid section={robotSection(CONSOLE_ROBOTS_ALL)} />
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <p className="max-w-measure flex-1 basis-60 text-sm text-muted">
          {t(
            'متوقف کردن جلوی پیش‌بینی تازه را می‌گیرد؛ پنهان کردن ربات‌ها را از چشم بازدیدکننده‌ها برمی‌دارد. هیچ‌کدام چیزی را پاک نمی‌کند و سقف ساعتی هیچ‌کدام را رد نمی‌کند.',
            'Stopping holds back new predictions; hiding takes the robots out of visitors’ sight. Neither deletes anything, and the hourly limit never refuses either.',
          )}
        </p>
        {may && (
          <div className="flex flex-wrap gap-2">
            {robots.some((robot) => robot.acting) && (
              <SiteChange offer={robotOffer('robot-stop', about, t)} />
            )}
            {robots.some((robot) => !robot.acting) && (
              <SiteChange offer={robotOffer('robot-start', about, t)} />
            )}
            {robots.some((robot) => robot.shown) && (
              <SiteChange offer={robotOffer('robot-hide', about, t)} />
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

const share = ({ record }: ConsoleRobot): number | null =>
  record.settled < ENOUGH_SETTLED ? null : (record.outcome_right / record.settled) * 100;

/** «۱۲ از ۳۰»: the count behind every share, and alone where there are too few. */
const countOf = (right: number, settled: number, t: ConsoleT): string =>
  t(`${t.n(right)} از ${t.n(settled)}`, `${t.n(right)} of ${t.n(settled)}`);

/** Those with enough results behind them first, the best on top; the cards keep the table's order. */
const ordered = (robots: readonly ConsoleRobot[]): ConsoleRobot[] =>
  [...robots].sort(
    (a, b) =>
      (share(b) ?? -1) - (share(a) ?? -1) ||
      b.record.settled - a.record.settled ||
      a.name.localeCompare(b.name),
  );

/** The records side by side; the line across the bars is the coin's share, once it has one. */
function Records({ robots }: { robots: readonly ConsoleRobot[] }) {
  const t = useT();
  const coin = robots.find((robot) => robot.name === BASELINE);
  const line = coin === undefined ? null : share(coin);
  const few = robots.some((robot) => share(robot) === null);
  const head = 'px-3 py-2 text-xs font-normal text-caption';
  const cell = 'px-3 py-2 align-middle';
  return (
    <Card title={t('کارنامه در کنار هم', 'Records side by side')}>
      <p className="mb-3 max-w-measure text-sm text-muted">
        {t(
          'برد، مساوی یا باختی که درست گفته‌اند، از بازی‌هایی که نتیجه‌شان آمده است. این کارنامه جدا از مدل پیش‌بینی و جدا از امتیاز کاربران است.',
          'The wins and draws they named rightly, out of the matches whose result is in. This record is apart from the forecast model’s and from the members’ ratings.',
        )}
        {line !== null && (
          <>
            {' '}
            {t(
              `خط عمودی، سهم «${robotName(coin!, t)}» است (${t.percent(Math.round(line))}). وقتی نتیجه‌ها کم است، فاصله‌ی ده تا بیست درصدی با آن هم می‌تواند شانسی باشد. هر ربات بازی‌های خودش را انتخاب می‌کند، پس درصدها روی بازی‌های یکسان نیستند.`,
              `The line across is ${robotName(coin!, t)}’s share (${t.percent(Math.round(line))}). With few results even ten or twenty points either side of it may be chance. Each robot picks its own matches, so the percentages are not over the same ones.`,
            )}
          </>
        )}
        {few && (
          <>
            {' '}
            {t(
              `تا وقتی کمتر از ${t.n(ENOUGH_SETTLED)} نتیجه آمده باشد فقط شمار نوشته می‌شود، چون درصدش هنوز معنایی ندارد.`,
              `Under ${t.n(ENOUGH_SETTLED)} results only the count is given, because a percentage would not mean anything yet.`,
            )}
          </>
        )}
      </p>
      <div className="-mx-4 overflow-x-auto md:mx-0">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('کارنامه‌ی ربات‌ها', 'The robots’ records')}</caption>
          <thead>
            <tr>
              <th scope="col" className={`${head} text-start`}>
                {t('ربات', 'Robot')}
              </th>
              <th scope="col" className={`${head} text-start`}>
                {t('نتیجه‌ی درست', 'Right result')}
                {line !== null && (
                  <span
                    aria-hidden
                    className="ms-3 inline-flex items-baseline gap-1 whitespace-nowrap"
                  >
                    <span className="inline-block h-3 w-0.5 self-center bg-fg" />
                    {t(
                      `سکه، ${t.percent(Math.round(line))}`,
                      `the coin, ${t.percent(Math.round(line))}`,
                    )}
                  </span>
                )}
              </th>
              <th scope="col" className={`${head} hidden text-end sm:table-cell`}>
                {t('نتیجه‌ی دقیق', 'Exact score')}
              </th>
              <th scope="col" className={`${head} hidden text-end md:table-cell`}>
                {t('پیش‌بینی', 'Picks')}
              </th>
              <th scope="col" className={`${head} hidden text-end md:table-cell`}>
                {t('نظر نداد', 'Passed')}
              </th>
              <th scope="col" className={`${head} hidden text-end md:table-cell`}>
                {t('جا ماند', 'Missed')}
              </th>
            </tr>
          </thead>
          <tbody>
            {ordered(robots).map((robot) => (
              <Fragment key={robot.name}>
                <tr className="border-t border-default">
                  <th scope="row" className={`${cell} text-start font-normal`}>
                    <RobotLink robot={robot} />
                  </th>
                  <td className={`${cell} text-end sm:w-1/2 sm:text-start`}>
                    <Share robot={robot} line={line} />
                  </td>
                  <td className={`${cell} hidden text-end tabular-nums sm:table-cell`}>
                    {robot.record.settled === 0 ? '—' : t.n(robot.record.score_right)}
                  </td>
                  <td className={`${cell} hidden text-end tabular-nums md:table-cell`}>
                    {t.n(robot.record.picked)}
                  </td>
                  <td className={`${cell} hidden text-end tabular-nums md:table-cell`}>
                    {t.n(robot.record.passed)}
                  </td>
                  <td
                    className={`${cell} hidden text-end tabular-nums md:table-cell ${robot.record.missed > 0 ? 'text-warning' : ''}`}
                  >
                    {t.n(robot.record.missed)}
                  </td>
                </tr>
                {/* On a phone the bar has the whole width under its row, or it would be too short to read. */}
                {share(robot) !== null && (
                  <tr aria-hidden className="sm:hidden">
                    <td colSpan={2} className="px-3 pb-4">
                      <Bar part={share(robot)!} line={line} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function RobotLink({ robot }: { robot: ConsoleRobot }) {
  const t = useT();
  return (
    <Link href={`${ROBOTS_PATH}/${robot.name}`} className={`${LINK} font-bold`}>
      {robotName(robot, t)}
    </Link>
  );
}

function Share({ robot, line }: { robot: ConsoleRobot; line: number | null }) {
  const t = useT();
  const { outcome_right: right, settled } = robot.record;
  const part = share(robot);
  if (settled === 0)
    return (
      <span className="text-xs text-muted">{t('هنوز نتیجه‌ای نیامده', 'No result is in yet')}</span>
    );
  if (part === null) return <span className="tabular-nums">{countOf(right, settled, t)}</span>;
  return (
    <span className="flex items-center justify-end gap-3">
      <span className="hidden flex-1 sm:block">
        <Bar part={part} line={line} />
      </span>
      <span className="shrink-0 text-end tabular-nums sm:w-32">
        <b>{t.percent(Math.round(part))}</b>{' '}
        <span className="text-xs text-muted">{countOf(right, settled, t)}</span>
      </span>
    </span>
  );
}

/** A share as a bar, with the coin's across it; the numbers beside it say the same. */
function Bar({ part, line }: { part: number; line: number | null }) {
  return (
    <span aria-hidden className="relative block h-3 rounded-e-sm bg-surface-raised">
      <span
        className="absolute inset-y-0 start-0 rounded-e-sm bg-brand"
        style={{ inlineSize: `${part}%` }}
      />
      {line !== null && (
        <span
          className="absolute -inset-y-1 w-0.5 bg-fg"
          style={{ insetInlineStart: `calc(${line}% - 1px)` }}
        />
      )}
    </span>
  );
}

function States({ robot }: { robot: ConsoleRobot }) {
  const t = useT();
  return (
    <span className="flex flex-wrap gap-1">
      {robot.acting ? (
        <Badge tone={WORKS}>{t('روشن', 'On')}</Badge>
      ) : (
        <Badge tone={STOPPED}>{t('متوقف', 'Stopped')}</Badge>
      )}
      {robot.shown ? (
        <Badge tone={SHOWN}>{t('بازدیدکننده‌ها می‌بینند', 'Visitors see it')}</Badge>
      ) : (
        <Badge>{t('پنهان', 'Hidden')}</Badge>
      )}
    </span>
  );
}

function LastChange({ robot }: { robot: ConsoleRobot }) {
  const t = useT();
  const { last_change: mark } = robot;
  if (mark === null) return null;
  return (
    <p className="text-xs text-muted">
      <Mark mark={mark} lead={t.or(CHANGE_WORDS[mark.change], t('آخرین تغییر', 'Last change'))} />
    </p>
  );
}

/** On is only the switch; whether it works is when it last answered. */
function LastAnswer({ robot, now }: { robot: ConsoleRobot; now: string }) {
  const t = useT();
  const { last_answer_at: at } = robot;
  return (
    <p className="text-xs text-muted">
      {at === null
        ? t('هنوز به هیچ بازی‌ای پاسخ نداده است.', 'It has not answered on any match yet.')
        : t(
            `آخرین پاسخ: ${t.ago(minutesBetween(at, now))}`,
            `Last answer: ${t.ago(minutesBetween(at, now))}`,
          )}
    </p>
  );
}

/** Its buttons; each one's form opens on a line of its own under them. */
function Changes({ robot }: { robot: ConsoleRobot }) {
  const t = useT();
  const about = {
    target: robot.name,
    name: robotName(robot, t),
    seen: robot.switched_at,
  };
  return (
    <div className="flex flex-wrap gap-2">
      <SiteChange offer={robotOffer(robot.acting ? 'robot-stop' : 'robot-start', about, t)} />
      {robot.shown && <SiteChange offer={robotOffer('robot-hide', about, t)} />}
    </div>
  );
}

/** Its rule and how it stands, and when it is behind; its buttons are on its own page, one tap away. */
function RobotCard({
  robot,
  now,
  late,
  may,
}: {
  robot: ConsoleRobot;
  now: string;
  late: boolean;
  /** Whoever only reads finds no button there. */
  may: boolean;
}) {
  const t = useT();
  return (
    <li className="flex flex-col gap-3 rounded-card border border-default bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="text-base font-bold text-fg">{robotName(robot, t)}</h3>
        <States robot={robot} />
      </div>
      <p className="flex-1 text-sm text-fg">{ruleWords(robot.rule, t)}</p>
      {late && (
        <div className="flex flex-col gap-1 rounded-tile border border-danger p-3">
          <p className="text-sm font-bold text-danger">
            {t('پاسخ‌هایش عقب افتاده است', 'Its answers are behind')}
          </p>
          <LastAnswer robot={robot} now={now} />
        </div>
      )}
      <Link href={`${ROBOTS_PATH}/${robot.name}`} className={`${LINK} self-start`}>
        {!may
          ? t('جزئیات', 'Details')
          : robot.acting
            ? t('جزئیات و توقف', 'Details and stop')
            : t('جزئیات و روشن کردن', 'Details and start')}
        <span className="sr-only"> {robotName(robot, t)}</span>
      </Link>
    </li>
  );
}

/** One robot: its rule, its record, why it passes, and its answers match by match. */
export function RobotPage({
  data,
  outcome,
}: {
  data: ConsoleRobotResponse;
  outcome: ConsoleRobotOutcome | null;
}) {
  const t = useT();
  const { robot, rules, reasons, calls } = data;
  const { record } = robot;
  const waiting = record.picked - record.settled - record.void;
  const part = share(robot);
  const [now, ...before] = rules;
  const counts = {
    all: record.picked + record.passed + record.missed,
    picked: record.picked,
    passed: record.passed,
    missed: record.missed,
  };
  const href = (of: ConsoleRobotOutcome | null, page = 1): string => {
    const query = new URLSearchParams({
      ...(of === null ? {} : { outcome: of }),
      ...(page === 1 ? {} : { page: String(page) }),
    }).toString();
    return `${ROBOTS_PATH}/${robot.name}${query === '' ? '' : `?${query}`}`;
  };
  return (
    <SiteForms send={changeRobots}>
      <SiteStale at={data.generated_at} />
      <ReadOnly acting={data.acting} />
      <Card title={t('وضعیت و قاعده', 'State and rule')}>
        <SiteSaid section={robotSection(robot.name)} />
        <div className="flex flex-col gap-3">
          <States robot={robot} />
          <p className="max-w-measure text-sm text-fg">{ruleWords(robot.rule, t)}</p>
          <p className="text-xs text-muted">
            {t(
              `نسخه‌ی ${t.n(robot.rule.version)} قاعده، از ${t.when(now?.since ?? robot.rule.since, false)}.`,
              `Version ${t.n(robot.rule.version)} of the rule, since ${t.when(now?.since ?? robot.rule.since, false)}.`,
            )}
          </p>
          <LastAnswer robot={robot} now={data.generated_at} />
          <LastChange robot={robot} />
          {data.acting === 'ready' && <Changes robot={robot} />}
          {before.length > 0 && (
            <details className="text-sm">
              <summary className={`${LINK} cursor-pointer`}>
                {t('نسخه‌های پیشین قاعده', 'Earlier versions of the rule')}
              </summary>
              <ul className="mt-2 flex flex-col gap-2">
                {before.map((rule) => (
                  <li key={rule.version} className="max-w-measure border-t border-default pt-2">
                    <span className="text-xs text-muted">
                      {t(
                        `نسخه‌ی ${t.n(rule.version)}، از ${t.when(rule.since, false)}`,
                        `Version ${t.n(rule.version)}, since ${t.when(rule.since, false)}`,
                      )}
                    </span>
                    <p className="text-fg">{ruleWords(rule, t)}</p>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </Card>

      <Card title={t('کارنامه', 'Record')}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat
            label={t('نتیجه‌ی درست', 'Right result')}
            value={
              record.settled === 0 ? (
                '—'
              ) : (
                <>
                  {countOf(record.outcome_right, record.settled, t)}
                  {part !== null && (
                    <span className="block text-sm font-normal text-muted">
                      {t.percent(Math.round(part))}
                    </span>
                  )}
                </>
              )
            }
          />
          <Stat
            label={t('نتیجه‌ی دقیق', 'Exact score')}
            value={record.settled === 0 ? '—' : countOf(record.score_right, record.settled, t)}
          />
          <Stat label={t('منتظر نتیجه', 'Waiting for the result')} value={t.n(waiting)} />
          <Stat label={t('بی‌نتیجه', 'Void')} value={t.n(record.void)} />
        </div>
        <p className="mt-3 max-w-measure text-xs text-muted">
          {t(
            'هر بار از روی خود پیش‌بینی‌ها و نتیجه‌ها شمرده می‌شود. ملاک، نتیجه‌ی نود دقیقه است؛ بازی لغوشده یا نتیجه‌ی اداری بی‌نتیجه حساب می‌شود.',
            'Counted anew each time from the picks and the results themselves. The score after ninety minutes decides; a match called off or awarded is void.',
          )}
        </p>
        {reasons.length > 0 && (
          <>
            <h3 className="mt-4 mb-2 text-sm font-bold text-fg">
              {t('چرا پیش‌بینی نکرد', 'Why it had no pick')}
            </h3>
            <ul className="flex max-w-lg flex-col gap-1 text-sm">
              {reasons.map(({ outcome: of, reason, count }) => (
                <li
                  key={`${of}-${reason}`}
                  className="flex items-baseline justify-between gap-4 border-t border-default pt-1 first:border-t-0"
                >
                  <span className="text-fg">
                    {robotReason(reason, t)}
                    {of === 'missed' && (
                      <span className="text-xs text-warning"> ({t(OUTCOME_FILTERS.missed)})</span>
                    )}
                  </span>
                  <span className="tabular-nums text-muted">
                    {t(`${t.n(count)} بازی`, plural(count, 'match', 'matches'))}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      <section aria-labelledby="robot-calls" className="flex flex-col gap-3">
        <h2 id="robot-calls" className="text-base font-bold text-fg">
          {t('بازی به بازی', 'Match by match')}
        </h2>
        <nav aria-label={t('کدام پاسخ‌ها', 'Which answers')}>
          <ul className="flex flex-wrap gap-2">
            {([null, ...CONSOLE_ROBOT_OUTCOMES] as const).map((of) => (
              <li key={of ?? 'all'}>
                <Link
                  href={href(of)}
                  aria-current={outcome === of ? 'true' : undefined}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-pill border px-3 text-sm ${FOCUS} ${outcome === of ? 'border-fg bg-fg text-canvas' : 'border-default text-muted hover:border-strong'}`}
                >
                  {t(OUTCOME_FILTERS[of ?? 'all'])}
                  <span className="text-xs tabular-nums">{t.n(counts[of ?? 'all'])}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {calls.length === 0 ? (
          <Card>
            <p className="text-sm text-muted">
              {counts.all === 0
                ? t('هنوز به هیچ بازی‌ای پاسخ نداده است.', 'It has not answered on any match yet.')
                : data.total > 0
                  ? t(
                      'این صفحه خالی است؛ پاسخ‌ها در صفحه‌های پیش از این‌اند.',
                      'This page is empty; the answers are on the pages before it.',
                    )
                  : t('در این دسته چیزی نیست.', 'There is nothing in this group.')}
            </p>
          </Card>
        ) : (
          <ul className="flex flex-col rounded-card border border-default bg-surface px-4">
            {calls.map((call) => (
              <Call key={call.match.id} call={call} newest={robot.rule.version} />
            ))}
          </ul>
        )}
        <Pager
          page={data.page}
          pages={Math.min(
            CONSOLE_ROBOT_PAGES,
            Math.max(1, Math.ceil(data.total / CONSOLE_ROBOT_CALLS_PAGE)),
          )}
          hrefOf={(page) => href(outcome, page)}
          label={t('صفحه‌های پاسخ‌ها', 'Answer pages')}
        />
      </section>
      <SiteReadAt
        words={t(
          `خوانده‌شده در ${t.when(data.generated_at)}.`,
          `Read on ${t.when(data.generated_at)}.`,
        )}
      />
    </SiteForms>
  );
}

const RESULT_TONES: Record<keyof typeof RESULT_WORDS, string | undefined> = {
  exact: 'border-success bg-success text-canvas',
  right: WORKS,
  wrong: STOPPED,
  void: undefined,
  waiting: undefined,
};

function Call({ call, newest: version }: { call: ConsoleRobotCall; newest: number }) {
  const t = useT();
  const { match, pick, said, result } = call;
  const came = resultOf(call);
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-t border-default py-3 first:border-t-0">
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
        <p className="text-sm font-bold break-words text-fg">
          <bdi>{match.home.name}</bdi> – <bdi>{match.away.name}</bdi>
        </p>
        <p className="text-xs text-muted">
          <bdi>{match.competition.name}</bdi>
          {t.comma}
          <time dateTime={match.kickoff_at}>{t.when(match.kickoff_at)}</time>
          {call.rule_version !== version &&
            t(
              `؛ با نسخه‌ی ${t.n(call.rule_version)} قاعده`,
              `; by version ${t.n(call.rule_version)} of the rule`,
            )}
        </p>
        {said !== null && (
          <p className="max-w-measure text-sm text-muted">{t(`«${said.fa}»`, `“${said.en}”`)}</p>
        )}
        {call.reason !== null && (
          <p className="text-sm text-muted">{robotReason(call.reason, t)}</p>
        )}
      </div>
      {pick === null ? (
        <Badge tone={call.outcome === 'missed' ? SHOWN : undefined}>
          {t(OUTCOME_FILTERS[call.outcome])}
        </Badge>
      ) : (
        <dl className="grid w-52 shrink-0 grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-sm">
          <dt className="text-xs text-caption">{t('گفت', 'It said')}</dt>
          <dd className="tabular-nums text-fg">
            <b>
              {t.n(pick.home)}–{t.n(pick.away)}
            </b>{' '}
            <span className="text-xs text-muted">
              {t(
                `اطمینان ${t.n(pick.confidence)} از ${t.n(5)}`,
                `confidence ${t.n(pick.confidence)} of 5`,
              )}
            </span>
          </dd>
          <dt className="text-xs text-caption">{t('شد', 'It was')}</dt>
          <dd className="flex items-center gap-2 tabular-nums text-fg">
            {result?.kind === 'settled' && (
              <b>
                {t.n(result.home)}–{t.n(result.away)}
              </b>
            )}
            {came !== null && <Badge tone={RESULT_TONES[came]}>{t(RESULT_WORDS[came])}</Badge>}
          </dd>
        </dl>
      )}
    </li>
  );
}
