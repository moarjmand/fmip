import { type ReactNode } from 'react';
import type { SocialConsolePost } from '@fmip/contracts';
import { isWeekPayload, networkLength } from '@fmip/contracts/console';
import { approveSocial, rejectSocial } from '@/lib/console-actions';
import { ConsoleForm } from './console-form';
import {
  BEFORE_KICK_OFF,
  DANGER_BUTTON,
  EditCaption,
  KIND_WORDS,
  Ltr,
  MODEL_KINDS,
  PostCaption,
  QUIET_BUTTON,
  type QueueItem,
  SENSITIVE_WORDS,
  STATE_WORDS,
  UnknownPost,
  VideoPreview,
  cardSrc,
  matchName,
} from './social-parts';
import { Badge, inputClass } from './ui';
import { REJECT_REASONS, SOCIAL_GATE_WORDS } from './words';
import { useT } from '#console-t';
import { plural, type ConsoleT } from '@/lib/console-lang';

/**
 * «میز انتشار» (T-2214, the maintainer's choice of 2026-12-23): the approval
 * queue as a desk of three parts, the queue, the post as it will be seen, and
 * what was checked beside the decision. One item at a time, chosen by the
 * address (`?item=`), so it works without a script, with every network's
 * words and clip on the page: one approval sends them all.
 */

const NETWORKS = { x: 'X', instagram: 'Instagram' } as const;

const isWaiting = (item: QueueItem): boolean =>
  item.posts.some((post) => post.state === 'pending_approval');
/** The earliest of the item's posts to lapse, of those still waiting where any is. */
const lapses = (item: QueueItem): string => {
  const waiting = item.posts.filter((post) => post.state === 'pending_approval');
  return (waiting.length > 0 ? waiting : item.posts).map((post) => post.expires_at).sort()[0]!;
};

/** How long a decision stays said on the desk. */
const DECIDED_MS = 15 * 60_000;

/** The newest thing a person decided a few minutes ago, approved or rejected. */
export function lastDecision(
  posts: readonly SocialConsolePost[],
  now: Date,
): SocialConsolePost | null {
  const at = (post: SocialConsolePost): string => post.decided_at ?? post.approved_at ?? '';
  const newest = [...posts]
    .filter((post) => post.approved_by !== 'automation')
    .sort((a, b) => at(b).localeCompare(at(a)))[0];
  return newest !== undefined && now.getTime() - Date.parse(at(newest)) < DECIDED_MS
    ? newest
    : null;
}

/** What waits on a person first, the nearest deadline before the rest. */
export function deskOrder(items: readonly QueueItem[]): QueueItem[] {
  return [...items].sort(
    (a, b) =>
      Number(isWaiting(b)) - Number(isWaiting(a)) ||
      lapses(a).localeCompare(lapses(b)) ||
      a.key.localeCompare(b.key),
  );
}

/** How long is left, from whole minutes; under two hours it is urgent. */
export function timeLeft(
  until: string,
  now: Date,
  t: ConsoleT,
): { words: string; urgent: boolean } {
  const minutes = Math.floor((Date.parse(until) - now.getTime()) / 60_000);
  if (!Number.isFinite(minutes))
    return { words: t('مهلت نامعلوم', 'Deadline unknown'), urgent: false };
  if (minutes <= 0) return { words: t('مهلت گذشته', 'Deadline passed'), urgent: true };
  const hours = Math.floor(minutes / 60);
  const words =
    hours >= 48
      ? t(`${t.n(Math.floor(hours / 24))} روز`, `${plural(Math.floor(hours / 24), 'day')}`)
      : [
          hours > 0 ? t(`${t.n(hours)} ساعت`, `${plural(hours, 'hour')}`) : '',
          minutes % 60 > 0
            ? t(`${t.n(minutes % 60)} دقیقه`, `${plural(minutes % 60, 'minute')}`)
            : '',
        ]
          .filter(Boolean)
          .join(t(' و ', ' and '));
  return { words: t(`${words} مانده`, `${words} left`), urgent: minutes < 120 };
}

const itemHref = (base: string, key: string): string =>
  `${base}/social?item=${encodeURIComponent(key)}`;

/** Where an item's picture is: the card, or a clip's poster. */
const thumb = (item: QueueItem, base: string): string => {
  const first = item.posts[0]!;
  return first.video === null
    ? cardSrc(first.id)
    : `${base}/social-video/${first.video.id}/poster.png`;
};

function Queue({
  items,
  current,
  base,
  now,
}: {
  items: readonly QueueItem[];
  current: QueueItem;
  base: string;
  now: Date;
}) {
  const t = useT();
  return (
    <ul className="flex flex-col gap-2">
      {items.map((item) => {
        const first = item.posts[0]!;
        const left = timeLeft(lapses(item), now, t);
        return (
          <li key={item.key}>
            <a
              href={itemHref(base, item.key)}
              aria-current={item.key === current.key ? 'true' : undefined}
              data-queue={item.key}
              className={`flex items-center gap-3 rounded-tile border bg-surface p-2 ${item.key === current.key ? 'border-accent ring-1 ring-accent' : 'border-default hover:border-strong'}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- the post's own picture from the console's session, not an optimisable asset */}
              <img
                src={thumb(item, base)}
                alt=""
                width={56}
                height={70}
                loading="lazy"
                className="h-[70px] w-14 flex-none rounded-control bg-canvas object-cover"
              />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-sm font-bold text-fg">
                  <Ltr>{matchName(first)}</Ltr>
                </span>
                <span className="text-xs text-muted">{t(KIND_WORDS[item.kind])}</span>
                {isWaiting(item) && (
                  <span className={`text-xs ${left.urgent ? 'text-warning' : 'text-muted'}`}>
                    {left.words}
                  </span>
                )}
                {item.posts
                  .filter((post) => post.state !== 'pending_approval')
                  .map((post) => (
                    <span
                      key={post.id}
                      className={`text-xs ${post.state === 'refused' || post.state === 'unknown' ? 'text-danger' : 'text-muted'}`}
                    >
                      <Ltr>{NETWORKS[post.network]}</Ltr>: {t(STATE_WORDS[post.state])}
                    </span>
                  ))}
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** One thing that was checked: a tick, or a mark in the danger colour, with its words. */
function Check({ ok, children }: { ok: boolean; children: ReactNode }) {
  const t = useT();
  return (
    <li className={`flex items-start gap-2 text-sm ${ok ? 'text-fg' : 'text-danger'}`}>
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        className={`mt-0.5 size-4 flex-none ${ok ? 'text-success' : ''}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={ok ? 'M4 10.5l4 4 8-9' : 'M10 4v7M10 15v.5'} />
      </svg>
      <span className="min-w-0">
        {!ok && <span className="sr-only">{t('توجه:', 'Note: ')} </span>}
        {children}
      </span>
    </li>
  );
}

function Checks({ item }: { item: QueueItem }) {
  const t = useT();
  const failed = [...new Set(item.posts.flatMap((p) => p.failed_gates))];
  const sensitive = item.posts.find((p) => p.sensitive !== null)?.sensitive ?? null;
  const written = item.posts.some((p) => p.video?.origin === 'llm');
  return (
    <ul className="flex flex-col gap-2">
      {failed.length === 0 ? (
        <Check ok>
          {t('همه‌ی شرط‌ها در آخرین بررسی برقرار بود', 'All checks passed in the last run')}
        </Check>
      ) : (
        <Check ok={false}>
          {t(
            <>شرط‌هایی که در آخرین بررسی برقرار نبود: </>,
            <>Checks that did not pass in the last run: </>,
          )}
          {failed.map((gate) => t.or(SOCIAL_GATE_WORDS[gate], gate)).join(t('، ', ', '))}
        </Check>
      )}
      {item.posts.map((post) => {
        const { count, limit } = networkLength(post.body, post.network);
        return (
          <Check key={post.id} ok={count <= limit}>
            {t('متن', 'Text for')} <Ltr>{NETWORKS[post.network]}</Ltr>
            {t(
              <>
                : {t.n(count)} از {t.n(limit)} نویسه
              </>,
              <>
                : {t.n(count)} of {plural(limit, 'character')}
              </>,
            )}
          </Check>
        );
      })}
      {sensitive === null ? (
        <Check ok>{t('موضوع حساسی پیدا نشد', 'No sensitive topic found')}</Check>
      ) : (
        <Check ok={false}>
          {t(
            <>موضوع حساس: {t.or(SENSITIVE_WORDS[sensitive], sensitive)}</>,
            <>Sensitive topic: {t.or(SENSITIVE_WORDS[sensitive], sensitive)}</>,
          )}
        </Check>
      )}
      {written && (
        <Check ok={false}>
          {t(
            'فیلم‌نامه‌ی این کلیپ را مدل زبانی نوشته است',
            'A language model wrote this clip’s script',
          )}
        </Check>
      )}
      {BEFORE_KICK_OFF.includes(item.kind) && (
        <Check ok={false}>
          {t('باید پیش از شروع بازی منتشر شود', 'Must be published before kick-off')}
        </Check>
      )}
    </ul>
  );
}

function NetworkBoxes({ posts, legend }: { posts: SocialConsolePost[]; legend: string }) {
  return (
    <fieldset className="flex flex-wrap gap-x-4">
      <legend className="sr-only">{legend}</legend>
      {posts.map((post) => (
        <label key={post.id} className="inline-flex min-h-touch items-center gap-2 text-sm">
          <input type="checkbox" name="id" value={post.id} defaultChecked />
          <Ltr>{NETWORKS[post.network]}</Ltr>
        </label>
      ))}
    </fieldset>
  );
}

function Approve({ waiting, stopped }: { waiting: SocialConsolePost[]; stopped: boolean }) {
  const t = useT();
  if (stopped)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled className={QUIET_BUTTON}>
          {t('تأیید و ارسال به Buffer', 'Approve and send to Buffer')}
        </button>
        <span className="text-xs text-muted">
          {t(
            'تا ارسال از سر گرفته نشود تأیید خاموش است.',
            'Approval is off until sending is resumed.',
          )}
        </span>
      </div>
    );
  return (
    <ConsoleForm
      action={approveSocial}
      submit={t('تأیید و ارسال به Buffer', 'Approve and send to Buffer')}
      className="flex flex-wrap items-center gap-x-4 gap-y-1 lg:flex-col lg:items-stretch"
    >
      <NetworkBoxes posts={waiting} legend={t('شبکه‌ها برای تأیید', 'Networks to approve')} />
    </ConsoleForm>
  );
}

function Reject({ waiting }: { waiting: SocialConsolePost[] }) {
  const t = useT();
  return (
    <details>
      <summary className="inline-flex min-h-touch cursor-pointer items-center text-sm font-semibold text-danger">
        {t('رد با دلیل', 'Reject with a reason')}
      </summary>
      <ConsoleForm
        action={rejectSocial}
        submit={t('رد کردن', 'Reject')}
        submitClassName={DANGER_BUTTON}
        className="mt-1 flex flex-col gap-2 text-sm"
      >
        <NetworkBoxes posts={waiting} legend={t('شبکه‌ها برای رد', 'Networks to reject')} />
        <fieldset className="flex flex-wrap gap-2">
          <legend className="mb-1 text-muted">{t('چرا؟', 'Why?')}</legend>
          {REJECT_REASONS.map((why, i) => (
            <label
              key={why.en}
              className="inline-flex min-h-touch items-center gap-1.5 rounded-pill border border-default px-3"
            >
              {/* What is sent is the same in either language (`auditReasonWords` says it again). */}
              <input type="radio" name="why" value={why.fa} defaultChecked={i === 0} /> {t(why)}
            </label>
          ))}
        </fieldset>
        <label className="flex flex-col gap-1">
          <span className="text-muted">{t('توضیح (لازم)', 'Note (required)')}</span>
          <input name="note" required maxLength={400} className={inputClass} />
        </label>
      </ConsoleForm>
    </details>
  );
}

function About({ item }: { item: QueueItem }) {
  const t = useT();
  const first = item.posts[0]!;
  return (
    <p className="text-xs leading-6 text-muted">
      {isWeekPayload(first.payload) ? (
        <>
          {t(
            <>
              بررسی هفتگی مدل آماری · هفته‌ی {t.when(first.payload.week.from, false)} تا{' '}
              {t.when(first.payload.week.to, false)}
            </>,
            <>
              Weekly review of the statistical model · week of{' '}
              {t.when(first.payload.week.from, false)} to {t.when(first.payload.week.to, false)}
            </>,
          )}
        </>
      ) : (
        <>
          <Ltr>{first.payload.competition.name}</Ltr>{' '}
          {t(
            <>· شروع {t.when(first.payload.kick_off)}</>,
            <>· kick-off {t.when(first.payload.kick_off)}</>,
          )}
        </>
      )}{' '}
      {t(
        <>
          · پیش‌نویس {t.when(first.created_at)} · اعتبار تا {t.when(lapses(item))}
        </>,
        <>
          · drafted {t.when(first.created_at)} · valid until {t.when(lapses(item))}
        </>,
      )}
    </p>
  );
}

/** An edit closes the post it was made from as rejected, with this before the reason (T-1836). */
const EDITED = 'edited: ';

function LastDecision({ post }: { post: SocialConsolePost | null }) {
  const t = useT();
  if (post === null) return null;
  const edited = post.decided_reason?.startsWith(EDITED) === true;
  return (
    <p className="rounded-tile bg-canvas p-3 text-xs text-muted" data-testid="last-decision">
      {t('آخرین تصمیم:', 'Last decision:')} <Ltr>{matchName(post)}</Ltr> (
      <Ltr>{NETWORKS[post.network]}</Ltr>) ·{' '}
      <b className="text-fg">
        {edited
          ? t(
              'متن ویرایش شد؛ متن تازه در صف است',
              'The text was edited; the new text is in the queue',
            )
          : t(STATE_WORDS[post.state])}
      </b>
    </p>
  );
}

export function PublishDesk({
  items: given,
  stopped,
  base = '',
  item: asked,
  decided = null,
  now = new Date(),
}: {
  items: readonly QueueItem[];
  stopped: boolean;
  base?: string;
  /** The queue key in the address; gone or unknown, the first item is shown. */
  item?: string;
  /** The newest decision, said beside the next one: its own form left the page with its post. */
  decided?: SocialConsolePost | null;
  now?: Date;
}) {
  const t = useT();
  const items = deskOrder(given);
  const item = items.find((i) => i.key === asked) ?? items[0];
  if (item === undefined)
    return (
      <div className="flex flex-col gap-3 rounded-card border border-default bg-surface p-5">
        <p className="text-sm text-muted">
          {t(
            'صف خالی است. پیش‌نویس‌های تازه خودشان اینجا می‌آیند.',
            'The queue is empty. New drafts appear here by themselves.',
          )}
        </p>
        <LastDecision post={decided} />
      </div>
    );
  const at = items.indexOf(item);
  const waiting = item.posts.filter((post) => post.state === 'pending_approval');
  // One card on both networks is drawn once: the payload is all a card is made of.
  const newCard = (post: SocialConsolePost): boolean =>
    item.posts.find((p) => JSON.stringify(p.payload) === JSON.stringify(post.payload)) === post;
  const left = timeLeft(lapses(item), now, t);
  const beside = (index: number, words: string) => {
    const to = items[index];
    const look =
      'inline-flex min-h-touch min-w-touch items-center justify-center rounded-control border px-3 text-sm';
    return to === undefined ? (
      <span aria-hidden="true" className={`${look} border-default text-caption`}>
        {words}
      </span>
    ) : (
      <a href={itemHref(base, to.key)} className={`${look} border-strong text-fg`}>
        {words}
      </a>
    );
  };
  return (
    // On a phone: the post, what was checked, the approval stuck to the window's foot, then the
    // queue. A flex column, so the bar can stay in view for the whole of it.
    <div
      key={item.key}
      data-testid="publish-desk"
      className="flex flex-col gap-4 lg:grid lg:grid-cols-[17rem_minmax(0,1fr)_18rem] lg:items-start"
    >
      <section
        aria-label={t('پست‌های در صف', 'Posts in the queue')}
        className="order-last flex flex-col gap-2 lg:order-none lg:sticky lg:top-5 lg:max-h-[calc(100dvh-2.5rem)] lg:overflow-y-auto"
      >
        <p className="text-xs text-muted">
          {t(
            <>{t.n(items.length)} پست، زودترین انقضا اول</>,
            <>{plural(items.length, 'post')}, soonest to expire first</>,
          )}
        </p>
        <Queue items={items} current={item} base={base} now={now} />
      </section>

      <section
        aria-label={t('پست، همان‌طور که دیده می‌شود', 'The post as it will appear')}
        className="flex min-w-0 flex-col gap-3 rounded-card border border-default bg-surface p-3 md:p-5"
      >
        <div className="flex items-center gap-2">
          {beside(at - 1, t('قبلی', 'Previous'))}
          <p className="flex-1 text-center text-sm">
            <b>
              {t(
                <>
                  {t.n(at + 1)} از {t.n(items.length)}
                </>,
                <>
                  {t.n(at + 1)} of {t.n(items.length)}
                </>,
              )}
            </b>
            {waiting.length > 0 && (
              <span className={`block text-xs ${left.urgent ? 'text-warning' : 'text-muted'}`}>
                {left.words}
              </span>
            )}
          </p>
          {beside(at + 1, t('بعدی', 'Next'))}
        </div>
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-bold text-fg">
            <Ltr>{matchName(item.posts[0]!)}</Ltr>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              tone={
                MODEL_KINDS.includes(item.kind)
                  ? 'border-model text-model'
                  : 'border-default text-muted'
              }
            >
              {t(KIND_WORDS[item.kind])}
            </Badge>
          </div>
          <About item={item} />
        </div>
        {/* Every network's words and clip, never one behind a tab: the approval below sends them all. */}
        {item.posts.map((post) => (
          <section
            key={post.id}
            aria-label={NETWORKS[post.network]}
            data-post={post.id}
            className="flex flex-col gap-3 rounded-tile bg-canvas p-3 md:p-5"
          >
            {post.video !== null ? (
              <VideoPreview video={post.video} base={base} />
            ) : (
              newCard(post) && (
                // eslint-disable-next-line @next/next/no-img-element -- the card as published, drawn from the frozen post (T-1835), not an optimisable asset
                <img
                  src={cardSrc(post.id)}
                  alt={t(`کارت ${t(KIND_WORDS[item.kind])}`, `${t(KIND_WORDS[item.kind])} card`)}
                  width={1080}
                  height={1350}
                  className="mx-auto block h-auto w-full max-w-[27rem] rounded-tile"
                  style={{ aspectRatio: '4 / 5' }}
                />
              )
            )}
            <PostCaption post={post} />
            {post.state === 'pending_approval' && <EditCaption post={post} />}
            {post.state === 'unknown' && <UnknownPost post={post} now={now} />}
          </section>
        ))}
      </section>

      <div className="contents lg:sticky lg:top-5 lg:flex lg:flex-col lg:gap-4 lg:rounded-card lg:border lg:border-default lg:bg-surface lg:p-5">
        <section
          aria-labelledby="desk-checks"
          className="flex flex-col gap-3 rounded-card border border-default bg-surface p-4 lg:border-0 lg:p-0"
        >
          <LastDecision post={decided} />
          <h2 id="desk-checks" className="text-base font-bold">
            {waiting.length > 0
              ? t('پیش از تأیید', 'Before approving')
              : t('آنچه بررسی شد', 'What was checked')}
          </h2>
          <Checks item={item} />
          {waiting.length > 0 && <Reject waiting={waiting} />}
        </section>
        {waiting.length > 0 && (
          <section
            aria-label={t('تأیید', 'Approval')}
            className="sticky bottom-0 z-20 -mx-4 border-t border-strong bg-surface px-4 py-2 md:mx-0 md:rounded-card md:border lg:static lg:order-none lg:rounded-none lg:border-0 lg:border-t lg:border-default lg:px-0 lg:pt-4 lg:pb-0"
          >
            <Approve waiting={waiting} stopped={stopped} />
            <p className="mt-2 hidden text-xs text-caption lg:block">
              {t(
                'نتیجه‌ی تصمیم بالای همین ستون می‌ماند.',
                'The result of your decision stays at the top of this column.',
              )}
            </p>
          </section>
        )}
      </div>
    </div>
  );
}
