import type { ReactNode } from 'react';
import type {
  SocialInsightPost,
  SocialInsightsView,
  SocialLossCause,
  SocialNetwork,
} from '@fmip/contracts';
import {
  SOCIAL_HEADLINE,
  SOCIAL_INSIGHT_DAYS,
  SOCIAL_LOSS_CAUSES,
  SOCIAL_LOSS_DAYS,
  SOCIAL_MEDIAN_FROM,
} from '@fmip/contracts/console';
import { useT } from '#console-t';
import { plural, type ConsoleT } from '@/lib/console-lang';
import { ConsoleLink } from './console-link';
import { Comparisons } from './social-insights-compare';
import { PostDots, PostMark, type PostDot } from './social-insights-dots';
import { NextSteps } from './social-insights-next';
import {
  InsightPosts,
  insightsHref,
  postKind,
  postName,
  type InsightsQuery,
} from './social-insights-posts';
import {
  FIGURE_WORDS,
  LOSS_WORDS,
  NETWORK_NAME,
  NETWORK_ORDER,
  NUMBERS,
  REFUSAL_WORDS,
  minutesWords,
} from './social-insights-words';
import { Ltr } from './social-parts';
import { Card, PageTitle } from './ui';

/**
 * «بازخورد پست‌ها» (T-2334, D-603): how the social posts were received, and
 * what to do about it. In the order a person asks: is the data fresh, what
 * should I do, what never went out and why, how was each post seen, what is
 * seen more. Read from the API's one answer; Buffer is never asked by opening
 * it. A number says when it was read; one that is missing says why.
 */

const DAY_MS = 86_400_000;
/** Read every eleven hours or so: after this long without an answer the counts are said to be old. */
export const STALE_AFTER_MS = 2 * DAY_MS;

const minutesSince = (iso: string, now: Date): number =>
  Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000));

/**
 * Whether the counts are being read, as one word for the strip's colour.
 * `none`: the readings go through and we hold no count, as after a deletion
 * or with a key that is given none; never the green of `ok`.
 */
export function readingState(
  view: SocialInsightsView,
): 'off' | 'waiting' | 'refused' | 'old' | 'none' | 'ok' {
  const { reading } = view;
  if (!reading.on) return 'off';
  if (reading.refused_since !== null) return 'refused';
  if (reading.last_good_at === null) return 'waiting';
  const now = new Date(view.checked_at).getTime();
  if (now - new Date(reading.last_good_at).getTime() > STALE_AFTER_MS) return 'old';
  return reading.newest_as_of === null ? 'none' : 'ok';
}

/** Whether the counts can be trusted today; the switch itself is at the end of the page. */
function ReadingStrip({ view }: { view: SocialInsightsView }) {
  const t = useT();
  const { reading } = view;
  const state = readingState(view);
  const now = new Date(view.checked_at);
  const good = reading.last_good_at;
  const held = reading.newest_as_of !== null;
  const words = {
    off: t('خواندن آمار خاموش است', 'Reading of counts is off'),
    waiting: t('خواندن آمار روشن است؛ هنوز پاسخی نیامده', 'Reading is on; no answer yet'),
    refused: t('آمار خوانده نمی‌شود', 'The counts are not being read'),
    old: held
      ? t('آمار قدیمی است', 'The counts are old')
      : t('آمار خوانده نمی‌شود', 'The counts are not being read'),
    none: t('خواندن آمار روشن است؛ هنوز عددی نداریم', 'Reading is on; we hold no count yet'),
    ok: t('آمار به‌روز است', 'The counts are up to date'),
  }[state];
  const tone = {
    off: 'bg-caption',
    waiting: 'bg-caption',
    refused: 'bg-danger',
    old: 'bg-warning',
    none: 'bg-caption',
    ok: 'bg-success',
  }[state];
  return (
    <section
      aria-label={t('وضعیت آمار', 'State of the counts')}
      className={`flex flex-col gap-2 rounded-card border bg-surface px-4 py-3 text-sm ${state === 'refused' ? 'border-danger' : state === 'old' ? 'border-warning' : 'border-default'}`}
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
        <p className="flex items-center gap-2 font-bold">
          <span aria-hidden="true" className={`inline-block size-2.5 rounded-pill ${tone}`} />
          {words}
        </p>
        {good !== null && (
          <p className="text-muted">
            {t('آخرین خواندن از Buffer:', 'Last read from Buffer:')} {t.when(good)} (
            {t.ago(minutesSince(good, now))})
          </p>
        )}
        {reading.newest_as_of !== null && (
          <p className="text-muted">
            {t('تازه‌ترین عدد برای:', 'Newest count is of:')} {t.when(reading.newest_as_of)}
          </p>
        )}
      </div>
      {state === 'refused' && reading.last_run?.refusal != null && (
        <p role="alert" className="max-w-measure text-danger">
          {t(REFUSAL_WORDS[reading.last_run.refusal])}{' '}
          {held &&
            t(
              'عددهای این صفحه از آخرین خواندن درست‌اند.',
              'The numbers here are from the last good reading.',
            )}
        </p>
      )}
      {state === 'old' && (
        <p className="max-w-measure text-warning">
          {held
            ? t(
                'بیش از دو روز است که چیزی خوانده نشده؛ عددهای زیر مال همان زمان‌اند.',
                'Nothing has been read for over two days; the numbers below are from that time.',
              )
            : t(
                'بیش از دو روز است که چیزی خوانده نشده.',
                'Nothing has been read for over two days.',
              )}
        </p>
      )}
      {state === 'off' && (
        <p className="max-w-measure text-muted">
          {held
            ? t(
                'دیگر چیزی خوانده نمی‌شود. عددهای زیر مال آخرین خواندن‌اند و زیادتر نمی‌شوند.',
                'Nothing is read any more. The counts below are from the last readings and will not grow.',
              )
            : t(
                'تا خواندن روشن نشود این صفحه فقط از کارهای خود ما خبر دارد: چه ساخته شد، چه تأیید شد، چه رفت و چرا نرفت.',
                'Until it is on, this page knows only our own side: what was made, approved and published, and why some did not go.',
              )}
        </p>
      )}
      {(state === 'ok' || state === 'none' || state === 'waiting') && (
        <p className="text-xs text-caption">
          {t(
            'سرور روزی یکی‌دو بار از Buffer می‌خواند؛ باز کردن این صفحه چیزی نمی‌پرسد.',
            'The server reads Buffer once or twice a day; opening this page asks it nothing.',
          )}
        </p>
      )}
    </section>
  );
}

function Tile({
  label,
  value,
  sub,
  quiet = false,
}: {
  label: string;
  value: ReactNode;
  sub: ReactNode;
  /** There is no number to show. */
  quiet?: boolean;
}) {
  return (
    <div
      className={`flex min-w-0 flex-col gap-1 rounded-card p-4 ${quiet ? 'border border-dashed border-default' : 'border border-default bg-surface'}`}
    >
      <h2 className="text-xs text-muted">{label}</h2>
      <p className={quiet ? 'text-base text-muted' : 'text-2xl font-bold'}>{value}</p>
      <p className="text-xs text-muted">{sub}</p>
    </div>
  );
}

/** The causes of lost posts, the most first, with both networks beside each other. */
export function lossRows(
  view: SocialInsightsView,
): { cause: SocialLossCause; of: Record<SocialNetwork, number>; total: number }[] {
  const count = (network: SocialNetwork, cause: SocialLossCause) =>
    view.outcomes.find((o) => o.network === network)?.lost[cause] ?? 0;
  return SOCIAL_LOSS_CAUSES.map((cause) => {
    const of = { instagram: count('instagram', cause), x: count('x', cause) };
    return { cause, of, total: of.instagram + of.x };
  })
    .filter((row) => row.total > 0)
    .sort((a, b) => b.total - a.total);
}

function Tiles({ view }: { view: SocialInsightsView }) {
  const t = useT();
  const total = (pick: (o: SocialInsightsView['outcomes'][number]) => number) =>
    view.outcomes.reduce((n, o) => n + pick(o), 0);
  const approved = total((o) => o.approved);
  const published = total((o) => o.published);
  const rows = lossRows(view);
  const lost = rows.reduce((n, r) => n + r.total, 0);
  const waiting = view.waiting.reduce((n, w) => n + w.posts, 0);
  const room = view.waiting.reduce((n, w) => n + w.room, 0);
  const first = view.waiting.map((w) => w.first_ends_at).sort()[0];
  const days = t(`${t.n(SOCIAL_LOSS_DAYS)} روز گذشته`, `last ${t.n(SOCIAL_LOSS_DAYS)} days`);
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Tile
        label={t('منتشر شد', 'Published')}
        value={t.n(published)}
        sub={t(
          `از ${t.n(approved)} پستی که در ${days} تأیید شد`,
          `of ${plural(approved, 'post')} approved in the ${days}`,
        )}
      />
      <Tile
        label={t('تأیید شد و نرفت', 'Approved, never published')}
        value={t.n(lost)}
        sub={
          rows[0] === undefined
            ? t('در همین بازه', 'in the same time')
            : rows[0].cause === 'not_recorded'
              ? t(
                  `علت ${t.n(rows[0].total)} تا ثبت نشده`,
                  `${t.n(rows[0].total)} without a recorded cause`,
                )
              : t(
                  `بیشترین علت: ${LOSS_WORDS[rows[0].cause].name.fa} (${t.n(rows[0].total)})`,
                  `Most often: ${LOSS_WORDS[rows[0].cause].name.en.toLowerCase()} (${t.n(rows[0].total)})`,
                )
        }
      />
      <Tile
        label={t('از پیش‌نویس تا تأیید', 'From draft to approval')}
        value={view.wait === null ? t('هنوز نه', 'Not yet') : minutesWords(view.wait.minutes, t)}
        quiet={view.wait === null}
        sub={
          view.wait === null
            ? t('در این بازه کسی پستی را تأیید نکرده', 'No person approved a post in this time')
            : t(
                `میانه‌ی ${t.n(view.wait.posts)} پستی که یک نفر تأیید کرد`,
                `the middle of ${plural(view.wait.posts, 'post')} a person approved`,
              )
        }
      />
      <Tile
        label={t('در نوبت انتشار', 'Waiting to go out')}
        value={t.n(waiting)}
        sub={
          first === undefined
            ? t('پست تأییدشده‌ای منتظر نیست', 'No approved post is waiting')
            : t(
                `برای ${t.n(room)} تا نوبت هست؛ اعتبار اولی ${t.when(first)} تمام می‌شود`,
                `room for ${t.n(room)}; the first expires ${t.when(first)}`,
              )
        }
      />
    </div>
  );
}

function Losses({ view }: { view: SocialInsightsView }) {
  const t = useT();
  const rows = lossRows(view);
  return (
    <Card title={t('چرا پست‌های تأییدشده نرفتند؟', 'Why did approved posts not go out?')}>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">
          {t(
            `در ${t.n(SOCIAL_LOSS_DAYS)} روز گذشته هیچ پست تأییدشده‌ای از دست نرفته است.`,
            `No approved post was lost in the last ${t.n(SOCIAL_LOSS_DAYS)} days.`,
          )}
        </p>
      ) : (
        <>
          <p className="text-xs text-muted">
            {t(
              `پست‌هایی که در ${t.n(SOCIAL_LOSS_DAYS)} روز گذشته تأیید شدند`,
              `Of the posts approved in the last ${t.n(SOCIAL_LOSS_DAYS)} days`,
            )}
          </p>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-default text-xs text-muted">
                <th scope="col" className="py-2 text-start font-normal">
                  {t('علت', 'Cause')}
                </th>
                {NETWORK_ORDER.map((n) => (
                  <th key={n} scope="col" className="w-20 py-2 text-end font-normal">
                    <Ltr>{NETWORK_NAME[n]}</Ltr>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-default">
              {rows.map((row) => (
                <tr key={row.cause} className="align-top">
                  <th scope="row" className="py-2 text-start font-normal">
                    <span className="font-semibold">{t(LOSS_WORDS[row.cause].name)}</span>
                    <span className="block text-xs text-muted">
                      {t(LOSS_WORDS[row.cause].means)}
                    </span>
                  </th>
                  {NETWORK_ORDER.map((n) => (
                    <td
                      key={n}
                      className={`py-2 text-end ${NUMBERS} ${row.of[n] === 0 ? 'text-caption' : 'font-bold'}`}
                    >
                      {t.n(row.of[n])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <details className="mt-2 text-sm">
            <summary className="min-h-touch cursor-pointer py-2 text-muted">
              {t(
                `کدام پست‌ها؟ (${t.n(view.losses.length)})`,
                `Which posts? (${t.n(view.losses.length)})`,
              )}
            </summary>
            <ul className="divide-y divide-default">
              {view.losses.map((loss) => (
                <li key={loss.id} className="flex flex-col py-2">
                  <Ltr className="max-w-full self-start font-semibold">{postName(loss)}</Ltr>
                  <span className="text-xs text-muted">
                    <Ltr>{NETWORK_NAME[loss.network]}</Ltr> · {postKind(loss, t)} ·{' '}
                    {t(LOSS_WORDS[loss.cause].name)}
                  </span>
                  <span className="text-xs text-caption">
                    {t(
                      `تأیید ${t.when(loss.approved_at)}، پایان ${t.when(loss.ended_at)}`,
                      `Approved ${t.when(loss.approved_at)}, ended ${t.when(loss.ended_at)}`,
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </Card>
  );
}

/** A count of a week, or a dash for one from before posts were approved at all. */
function Weeks({ view }: { view: SocialInsightsView }) {
  const t = useT();
  const from = view.approvals_from;
  // A week that ended before the first approval had nothing to approve with.
  const before = (week: string) =>
    from === null ||
    new Date(`${week}T00:00:00Z`).getTime() + 7 * DAY_MS <= new Date(from).getTime();
  const cell = `py-2 text-end ${NUMBERS}`;
  return (
    <Card title={t('هفته به هفته', 'Week by week')}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-default text-xs text-muted">
              <th scope="col" className="py-2 text-start font-normal">
                {t('هفته‌ی', 'Week of')}
              </th>
              <th scope="col" className="py-2 text-end font-normal">
                {t('ساخته‌شده', 'Made')}
              </th>
              <th scope="col" className="py-2 text-end font-normal">
                {t('تأییدشده', 'Approved')}
              </th>
              <th scope="col" className="py-2 text-end font-normal">
                {t('منتشرشده', 'Published')}
              </th>
              <th scope="col" className="py-2 text-end font-normal">
                {t('تا تأیید', 'To approval')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-default">
            {view.weeks.map((week) => (
              <tr key={week.from}>
                <th scope="row" className="py-2 text-start font-normal">
                  {t.when(week.from, false)}
                  {week.open && (
                    <span className="block text-xs text-muted">
                      {t('هنوز باز است', 'still open')}
                    </span>
                  )}
                </th>
                <td className={cell}>{t.n(week.stories.made)}</td>
                <td className={cell}>{before(week.from) ? '—' : t.n(week.stories.approved)}</td>
                <td className={cell}>{before(week.from) ? '—' : t.n(week.stories.published)}</td>
                <td className={cell}>
                  {week.wait === null ? '—' : minutesWords(week.wait.minutes, t)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-caption">
        {t(
          'هر خبر یک بار شمرده می‌شود (یک بازی و یک موضوع)، در هر شبکه و هر شکلی. هفته به وقت لندن و از دوشنبه است. «—» یعنی هنوز تأییدی در کار نبود، یا آن هفته هیچ پستی را یک نفر تأیید نکرد.',
          'A story (one match, one subject) counts once, on whichever network and in whatever form. Weeks are London’s, from Monday. “—” means nothing was being approved yet, or that no person approved a post that week.',
        )}
      </p>
    </Card>
  );
}

/** A round top for an axis, and its ticks: 0, the half and the top. */
export function axisOf(highest: number): { top: number; ticks: number[] } {
  if (highest <= 4) return { top: 4, ticks: [0, 2, 4] };
  const unit = 10 ** Math.floor(Math.log10(highest));
  const top = [1, 2, 4, 6, 8, 10].map((n) => n * unit).find((n) => n >= highest)!;
  return { top, ticks: [0, top / 2, top] };
}

function dotsOf(
  posts: readonly SocialInsightPost[],
  query: InsightsQuery,
  base: string,
  t: ConsoleT,
): PostDot[] {
  return posts
    .flatMap((post) => {
      const figure = SOCIAL_HEADLINE[post.network];
      const count = post.reading.figures[figure];
      if (count === undefined || count.unsure === true) return [];
      const open = post.at_week.state === 'counting';
      const value = post.at_week.state === 'known' ? post.at_week.value : count.value;
      const name = t(FIGURE_WORDS[figure].name);
      const age =
        post.at_week.state === 'known'
          ? t(' (روز هفتم)', ' (seventh day)')
          : open
            ? t(' تا اینجا', ' so far')
            : t(' (آخرین عدد، نه روز هفتم)', ' (its last count, not the seventh day’s)');
      return [
        {
          id: post.id,
          at: new Date(post.published_at).getTime(),
          value,
          medium: post.medium,
          open: post.at_week.state !== 'known',
          name: postName(post),
          words: `${postKind(post, t)} · ${t.when(post.published_at, false)} · ${name}: ${t.n(value)}${age}`,
          href: `${base}${insightsHref({ ...query, net: null }, { post: post.id })}`,
        },
      ];
    })
    .sort((a, b) => a.at - b.at);
}

function EveryPost({
  view,
  query,
  base,
}: {
  view: SocialInsightsView;
  query: InsightsQuery;
  base: string;
}) {
  const t = useT();
  const to = new Date(view.checked_at).getTime();
  const plots = NETWORK_ORDER.map((network) => {
    const posts = view.posts.filter((p) => p.network === network);
    return {
      network,
      posts,
      dots: dotsOf(posts, query, base, t),
      middle: view.networks.find((n) => n.network === network)?.at_week.median ?? null,
    };
  });
  const oldest = Math.min(
    ...view.posts.map((p) => new Date(p.published_at).getTime()),
    to - 14 * DAY_MS,
  );
  const from = Math.max(oldest - DAY_MS, to - SOCIAL_INSIGHT_DAYS * DAY_MS);
  const iso = (at: number) => new Date(at).toISOString();
  const title = t('هر پست چقدر دیده شد؟', 'How was each post seen?');
  // Nothing to draw on either side: one line says so, not two empty plots and a legend.
  if (plots.every((p) => p.dots.length === 0)) {
    return (
      <Card title={title}>
        <p className="rounded-tile border border-dashed border-default p-4 text-sm text-muted">
          {view.posts.length === 0
            ? t('در این بازه پستی منتشر نشده است.', 'No post was published in this time.')
            : t(
                `برای هیچ‌کدام از ${t.n(view.posts.length)} پست عددی نداریم؛ دلیل هر کدام در فهرست پایین است.`,
                `We have no count for any of the ${plural(view.posts.length, 'post')}; the list below says why for each.`,
              )}
        </p>
      </Card>
    );
  }
  return (
    <Card title={title}>
      <ul className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
        {(
          [
            ['card', false, t('کارت', 'Card')],
            ['clip', false, t('کلیپ', 'Clip')],
            [
              'card',
              true,
              t('توخالی: عددش مال روز هفتم نیست', 'Hollow: its count is not of the seventh day'),
            ],
          ] as const
        ).map(([medium, open, words]) => (
          <li key={words} className="inline-flex items-center gap-2">
            <PostMark medium={medium} open={open} />
            {words}
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {plots.map(({ network, posts, dots, middle }) => {
          const { top, ticks } = axisOf(Math.max(0, ...dots.map((d) => d.value), middle ?? 0));
          const unread = posts.length - dots.length;
          return (
            <div key={network} className="flex min-w-0 flex-col gap-1">
              {dots.length === 0 ? (
                <>
                  <h3 className="text-sm font-semibold">
                    <Ltr>{NETWORK_NAME[network]}</Ltr>
                  </h3>
                  <p className="flex min-h-32 items-center justify-center rounded-tile border border-dashed border-default p-4 text-center text-sm text-muted">
                    {posts.length === 0
                      ? t('در این بازه پستی منتشر نشده است.', 'No post was published in this time.')
                      : t(
                          `برای هیچ‌کدام از ${t.n(posts.length)} پست عددی نداریم؛ دلیل هر کدام در فهرست پایین است.`,
                          `We have no count for any of its ${plural(posts.length, 'post')}; the list below says why for each.`,
                        )}
                  </p>
                </>
              ) : (
                <>
                  <PostDots
                    title={NETWORK_NAME[network]}
                    unit={t(FIGURE_WORDS[SOCIAL_HEADLINE[network]].name)}
                    dots={dots}
                    from={from}
                    to={to}
                    top={top}
                    ticks={ticks.map((at) => ({ at, label: t.n(at) }))}
                    times={[
                      t.when(iso(from), false),
                      t.when(iso((from + to) / 2), false),
                      t.when(iso(to), false),
                    ]}
                    middle={
                      middle === null
                        ? null
                        : {
                            at: middle,
                            label: t(`میانه ${t.n(middle)}`, `middle ${t.n(middle)}`),
                          }
                    }
                  />
                  <p className="text-xs text-caption">
                    {unread > 0 &&
                      `${t(`${t.n(unread)} پست عددی ندارد و اینجا نیست.`, `${plural(unread, 'post')} without a count ${unread === 1 ? 'is' : 'are'} not here.`)} `}
                    {middle === null &&
                      t(
                        `میانه از ${t.n(SOCIAL_MEDIAN_FROM)} پست هفت‌روزه به بعد کشیده می‌شود.`,
                        `The middle is drawn from ${t.n(SOCIAL_MEDIAN_FROM)} posts seven days old on.`,
                      )}
                  </p>
                </>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

export function SocialInsights({
  view,
  query,
  base = '',
  control,
  mark,
  children,
}: {
  view: SocialInsightsView;
  query: InsightsQuery;
  base?: string;
  /** The switch of reading, a person's marks, and the experiments with the followers (T-2335). */
  control?: ReactNode;
  mark?: (post: SocialInsightPost) => ReactNode;
  children?: ReactNode;
}) {
  const t = useT();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <PageTitle
          note={t(
            'چه منتشر شد، چطور دیده شد و قدم بعدی چیست. عددها فقط جمع‌اند؛ هیچ نام و نشانی از بیننده‌ها خوانده نمی‌شود.',
            'What was published, how it was seen, and what to do next. The numbers are totals only; nothing about who saw a post is read.',
          )}
        >
          {t('بازخورد پست‌ها', 'How the posts were received')}
        </PageTitle>
        <ConsoleLink
          href="/social"
          className="inline-flex min-h-touch items-center text-sm text-accent underline underline-offset-4"
        >
          {t('شبکه‌های اجتماعی', 'Social media')}
        </ConsoleLink>
      </div>
      {view.stopped_since !== null && (
        <p
          role="alert"
          className="rounded-card border border-danger bg-surface px-4 py-3 text-sm text-danger"
        >
          {t(
            `ارسال همه‌ی پست‌ها از ${t.when(view.stopped_since)} متوقف است و چیزی منتشر نمی‌شود.`,
            `The sending of all posts has been stopped since ${t.when(view.stopped_since)}; nothing is published.`,
          )}
        </p>
      )}
      {/* A phone's first screen says what to do; the way to the weekly work is beside it. */}
      <ReadingStrip view={view} />
      <nav aria-label={t('بخش‌های صفحه', 'Parts of the page')} className="flex flex-wrap gap-x-5">
        {(
          [
            ['#posts', t('پست‌ها', 'Posts')],
            ['#compare', t('مقایسه‌ها', 'Comparisons')],
            ...(children === undefined
              ? []
              : [
                  ['#experiments', t('آزمایش‌ها', 'Experiments')],
                  ['#followers', t('دنبال‌کننده‌ها', 'Followers')],
                ]),
          ] as [string, string][]
        ).map(([href, words]) => (
          <a
            key={href}
            href={href}
            className="inline-flex min-h-touch items-center text-sm text-accent underline underline-offset-4"
          >
            {words}
          </a>
        ))}
      </nav>
      <NextSteps view={view} />
      <Tiles view={view} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-5">
        <Losses view={view} />
        <Weeks view={view} />
      </div>
      <EveryPost view={view} query={query} base={base} />
      <Comparisons view={view} />
      <InsightPosts
        posts={view.posts}
        reading={view.reading.on}
        query={query}
        base={base}
        mark={mark}
      />
      {children}
      {control}
    </>
  );
}
