import type { ReactNode } from 'react';
import type { SocialInsightPost, SocialInsightPostName, SocialNetwork } from '@fmip/contracts';
import { SOCIAL_COUNTED_DAYS, SOCIAL_HEADLINE } from '@fmip/contracts/console';
import { useT } from '#console-t';
import type { ConsoleT } from '@/lib/console-lang';
import { ConsoleLink } from './console-link';
import {
  COUNTING_WORDS,
  EXPECTED,
  FIGURE_WORDS,
  MEDIUM_WORDS,
  NETWORK_NAME,
  NETWORK_ORDER,
  NUMBERS,
  NO_COUNTS_SHORT,
  NO_COUNTS_WORDS,
  SUBJECT_WORDS,
  atWeekWords,
  figureValue,
  lengthWords,
} from './social-insights-words';
import { MarkChip } from './social-insights-forms';
import { Ltr, cardSrc, videoSrc } from './social-parts';
import { Card } from './ui';

/**
 * Every published post with its counts (T-2334, D-603): the newest first, one
 * line each, and the chosen one's sheet under its own line (`?post=`), so a
 * post has an address and the page needs no script to open it. What a network
 * does not give is named as missing; a 0 that may mean "not reported" says so.
 */

export const POSTS_SHOWN = 20;

/** What the address asks of the page. */
export interface InsightsQuery {
  net: SocialNetwork | null;
  post: string | null;
  all: boolean;
}

/** The page's address with some of its choices changed. */
export function insightsHref(query: InsightsQuery, change: Partial<InsightsQuery>): string {
  const q = { ...query, ...change };
  const params = [
    q.net === null ? '' : `net=${q.net}`,
    q.all ? 'show=all' : '',
    q.post === null ? '' : `post=${encodeURIComponent(q.post)}`,
  ].filter((p) => p !== '');
  const anchor = change.post === undefined ? '#posts' : `#post-${change.post ?? query.post ?? ''}`;
  return `/social/analytics${params.length === 0 ? '' : `?${params.join('&')}`}${anchor}`;
}

/** The match as the post names it, in English; a week's model check names its week. */
export const postName = (post: SocialInsightPostName): string =>
  post.match === null
    ? `Model check · ${post.week ?? ''}`
    : `${post.match.home} v ${post.match.away}`;

/** «کلیپ · نتیجه‌ی بازی» */
export const postKind = (post: SocialInsightPostName, t: ConsoleT): string =>
  `${t(MEDIUM_WORDS[post.medium])} · ${t(SUBJECT_WORDS[post.subject])}`;

/** The list's one number, or why there is none. */
export function headlineOf(
  post: SocialInsightPost,
  t: ConsoleT,
): { value: string | null; words: string } {
  const figure = SOCIAL_HEADLINE[post.network];
  const name = t(FIGURE_WORDS[figure].name);
  if (post.reading.state !== 'counted') {
    return { value: null, words: t(NO_COUNTS_SHORT[post.reading.state]) };
  }
  const count = post.reading.figures[figure];
  if (count === undefined) {
    return { value: null, words: t('این شبکه نمی‌دهد', 'Not supplied by the network') };
  }
  return count.unsure === true
    ? { value: null, words: t('صفر یا گزارش‌نشده', 'Zero, or not reported') }
    : { value: t.n(count.value), words: name };
}

export function InsightPosts({
  posts,
  reading,
  query,
  base,
  mark,
}: {
  posts: SocialInsightPost[];
  /** Whether counts are read now: a young post is promised a comparison only then. */
  reading: boolean;
  query: InsightsQuery;
  base: string;
  /** What a person says of a post, in its sheet (T-2335). */
  mark?: (post: SocialInsightPost) => ReactNode;
}) {
  const t = useT();
  const mine = query.net === null ? posts : posts.filter((p) => p.network === query.net);
  const shown = query.all ? mine : mine.slice(0, POSTS_SHOWN);
  // A post chosen on the chart may be older than the lines shown: it is added at their end.
  const chosen = mine.find((p) => p.id === query.post);
  const rows = chosen === undefined || shown.includes(chosen) ? shown : [...shown, chosen];
  const tabs: [SocialNetwork | null, ReactNode][] = [
    [null, t('هر دو شبکه', 'Both networks')],
    ...NETWORK_ORDER.map((n): [SocialNetwork, ReactNode] => [
      n,
      <Ltr key={n}>{NETWORK_NAME[n]}</Ltr>,
    ]),
  ];
  return (
    <section id="posts" aria-label={t('پست‌ها', 'Posts')} className="scroll-mt-4">
      <Card title={t('پست‌های منتشرشده در ۹۰ روز گذشته', 'Posts published in the last 90 days')}>
        <nav
          aria-label={t('شبکه', 'Network')}
          className="mb-2 flex w-fit gap-1 rounded-control border border-default p-1"
        >
          {tabs.map(([net, words]) => (
            <ConsoleLink
              key={net ?? 'both'}
              href={insightsHref(query, { net, all: false })}
              aria-current={net === query.net ? 'true' : undefined}
              className={`inline-flex min-h-touch items-center rounded-control px-3 text-sm ${net === query.net ? 'bg-surface-raised font-bold' : 'text-muted'}`}
            >
              {words}
            </ConsoleLink>
          ))}
        </nav>
        {rows.length === 0 ? (
          <p className="rounded-tile border border-dashed border-default p-4 text-sm text-muted">
            {t('در این بازه پستی منتشر نشده است.', 'No post was published in this time.')}
          </p>
        ) : (
          <ul className="divide-y divide-default">
            {rows.map((post) => (
              <PostRow
                key={post.id}
                post={post}
                reading={reading}
                open={post.id === query.post}
                query={query}
                base={base}
                mark={mark}
              />
            ))}
          </ul>
        )}
        {mine.length > shown.length && (
          <ConsoleLink
            href={insightsHref(query, { all: true })}
            className="mt-2 inline-flex min-h-touch items-center text-sm text-accent underline underline-offset-4"
          >
            {t(`نمایش هر ${t.n(mine.length)} پست`, `Show all ${t.n(mine.length)} posts`)}
          </ConsoleLink>
        )}
      </Card>
    </section>
  );
}

function PostRow({
  post,
  reading,
  open,
  query,
  base,
  mark,
}: {
  post: SocialInsightPost;
  reading: boolean;
  open: boolean;
  query: InsightsQuery;
  base: string;
  mark?: (post: SocialInsightPost) => ReactNode;
}) {
  const t = useT();
  const headline = headlineOf(post, t);
  const src =
    post.medium === 'card'
      ? cardSrc(post.id)
      : post.video_id === null
        ? null
        : videoSrc(base, post.video_id, 'poster.png');
  return (
    <li id={`post-${post.id}`} className="scroll-mt-4 py-1">
      <ConsoleLink
        href={insightsHref(query, { post: open ? null : post.id })}
        aria-expanded={open}
        className="flex min-h-18 items-center gap-3 rounded-tile px-1 py-2 hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-focus"
      >
        <span className="relative size-12 shrink-0 overflow-hidden rounded-control bg-canvas">
          {src !== null && (
            // The card's own picture, as the social page's queue shows it.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={src}
              alt=""
              width={48}
              height={48}
              loading="lazy"
              className="size-full object-cover"
            />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <Ltr className="line-clamp-2 max-w-full self-start text-sm font-semibold">
            {postName(post)}
          </Ltr>
          <span className="text-xs text-muted">{postKind(post, t)}</span>
          <span className="text-xs text-caption">
            <Ltr>{NETWORK_NAME[post.network]}</Ltr> · {t.when(post.published_at)}
          </span>
          {post.marks.length > 0 && (
            <span className="flex flex-wrap gap-x-3 text-muted">
              {post.marks.map((m) => (
                <MarkChip key={m.by} mark={m} />
              ))}
            </span>
          )}
        </span>
        <span className="flex w-20 shrink-0 flex-col md:w-28 items-end text-end">
          {headline.value !== null && (
            <span className={`text-base font-bold ${NUMBERS}`}>{headline.value}</span>
          )}
          <span className="text-xs text-muted">{headline.words}</span>
        </span>
      </ConsoleLink>
      {open && <PostSheet post={post} reads={reading} mark={mark} />}
    </li>
  );
}

function PostSheet({
  post,
  reads,
  mark,
}: {
  post: SocialInsightPost;
  reads: boolean;
  mark?: (post: SocialInsightPost) => ReactNode;
}) {
  const t = useT();
  const { reading } = post;
  const expected = EXPECTED[post.network][post.medium];
  const given = Object.keys(FIGURE_WORDS).filter(
    (f) => f in reading.figures,
  ) as (keyof typeof FIGURE_WORDS)[];
  const missing = expected.filter((f) => !(f in reading.figures));
  const headline = SOCIAL_HEADLINE[post.network];
  const watched = reading.figures.watch_avg_ms;
  return (
    <div className="mt-1 flex flex-col gap-4 rounded-tile bg-surface-raised p-3 md:p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        {post.url === null ? (
          <span className="text-muted">
            {t('نشانی پست در شبکه هنوز به دست نیامده', 'The post’s address is not known yet')}
          </span>
        ) : (
          <a
            href={post.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-touch items-center text-accent underline underline-offset-4"
          >
            {/* One child: in a flex line the space before the network's name would be lost. */}
            <span>
              {t(
                <>
                  دیدن پست در <Ltr>{NETWORK_NAME[post.network]}</Ltr>
                </>,
                <>See the post on {NETWORK_NAME[post.network]}</>,
              )}
            </span>
          </a>
        )}
        {post.match !== null && (
          <span className="text-muted">
            <Ltr>{post.match.competition}</Ltr> · {t('شروع بازی', 'kick-off')}{' '}
            {t.when(post.match.kick_off)}
          </span>
        )}
        {post.duration_ms !== null && (
          <span className="text-muted">
            {t('طول کلیپ', 'Clip length')}: {lengthWords(post.duration_ms, t)}
          </span>
        )}
      </div>

      {reading.state !== 'counted' ? (
        <p className="rounded-tile border border-dashed border-default p-3 text-sm text-muted">
          {t(NO_COUNTS_WORDS[reading.state])}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="flex flex-wrap items-center gap-x-4 text-xs text-muted">
            <span>
              {t(
                <>آمار {t.when(reading.as_of)}، از Buffer</>,
                <>Counts of {t.when(reading.as_of)}, from Buffer</>,
              )}
            </span>
            <span>
              {reading.counting === 'going' && !reads
                ? t(
                    'شبکه هنوز می‌شمارد، ولی خواندن خاموش است؛ این عدد عوض نمی‌شود',
                    'The network still counts, but reading is off, so this number will not change',
                  )
                : t(COUNTING_WORDS[reading.counting])}
              {reading.counting === 'going' &&
                reads &&
                t(
                  ` (تا ${t.n(SOCIAL_COUNTED_DAYS[post.network])} روز پس از انتشار)`,
                  ` (until ${t.n(SOCIAL_COUNTED_DAYS[post.network])} days after publishing)`,
                )}
            </span>
          </p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-4">
            {given.map((f) => {
              const count = reading.figures[f]!;
              const means = t(FIGURE_WORDS[f].means);
              return (
                <div key={f} className="flex flex-col">
                  <dt className="text-xs text-muted">{t(FIGURE_WORDS[f].name)}</dt>
                  <dd
                    className={
                      count.unsure === true
                        ? 'text-sm text-muted'
                        : `text-base font-bold ${f === headline ? 'text-fg' : ''}`
                    }
                  >
                    {count.unsure === true
                      ? t('صفر یا گزارش‌نشده', 'Zero, or not reported')
                      : figureValue(f, count.value, t)}
                  </dd>
                  {means !== '' && <dd className="text-xs text-caption">{means}</dd>}
                </div>
              );
            })}
          </dl>
          {watched !== undefined && watched.unsure !== true && post.duration_ms !== null && (
            <p className="text-sm">
              {t(
                `هر بیننده به طور میانگین ${t.percent(Math.round((watched.value / post.duration_ms) * 100))} طول کلیپ را دیده است.`,
                `On average a viewer watched ${t.percent(Math.round((watched.value / post.duration_ms) * 100))} of the clip’s length.`,
              )}
            </p>
          )}
          {missing.length > 0 && (
            <p className="text-xs text-muted">
              {t('برای این پست داده نشده:', 'Not supplied for this post:')}{' '}
              {missing.map((f) => t(FIGURE_WORDS[f].name)).join(t.comma)}
            </p>
          )}
        </div>
      )}

      <div className="flex flex-col gap-1 text-sm">
        <h3 className="text-sm font-bold">
          {t('در سن برابر با پست‌های دیگر', 'At the same age as the other posts')}
        </h3>
        <p className="text-muted">{atWeekWords(post.at_week, t, reads)}</p>
        {post.trail.length > 0 && (
          <ul className="flex flex-wrap gap-x-4 text-muted">
            {post.trail.map((step) => (
              <li key={step.day}>
                {t(`روز ${t.n(step.day)}:`, `Day ${t.n(step.day)}:`)}{' '}
                <b className="text-fg">
                  {step.unsure === true
                    ? t('صفر یا گزارش‌نشده', 'zero, or not reported')
                    : t.n(step.value)}
                </b>
              </li>
            ))}
          </ul>
        )}
      </div>

      <details className="text-sm">
        <summary className="min-h-touch cursor-pointer py-2 text-muted">
          {t('متن پست', 'The post’s text')}
        </summary>
        <pre
          dir="ltr"
          lang="en"
          className="overflow-x-auto whitespace-pre-wrap break-words rounded-tile bg-canvas p-3 text-start font-sans text-sm text-fg"
        >
          {post.body}
        </pre>
      </details>
      {mark?.(post)}
    </div>
  );
}
