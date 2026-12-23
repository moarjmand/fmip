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
  REJECT_REASONS,
  SENSITIVE_WORDS,
  STATE_WORDS,
  UnknownPost,
  VideoPreview,
  cardSrc,
  matchName,
} from './social-parts';
import { Badge, fa, inputClass, when } from './ui';
import { SOCIAL_GATE_WORDS } from './words';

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
export function timeLeft(until: string, now: Date): { words: string; urgent: boolean } {
  const minutes = Math.floor((Date.parse(until) - now.getTime()) / 60_000);
  if (!Number.isFinite(minutes)) return { words: 'مهلت نامعلوم', urgent: false };
  if (minutes <= 0) return { words: 'مهلت گذشته', urgent: true };
  const hours = Math.floor(minutes / 60);
  const words =
    hours >= 48
      ? `${fa(Math.floor(hours / 24))} روز`
      : [hours > 0 ? `${fa(hours)} ساعت` : '', minutes % 60 > 0 ? `${fa(minutes % 60)} دقیقه` : '']
          .filter(Boolean)
          .join(' و ');
  return { words: `${words} مانده`, urgent: minutes < 120 };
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
  return (
    <ul className="flex flex-col gap-2">
      {items.map((item) => {
        const first = item.posts[0]!;
        const left = timeLeft(lapses(item), now);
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
                <span className="text-xs text-muted">{KIND_WORDS[item.kind]}</span>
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
                      <Ltr>{NETWORKS[post.network]}</Ltr>: {STATE_WORDS[post.state]}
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
        {!ok && <span className="sr-only">توجه: </span>}
        {children}
      </span>
    </li>
  );
}

function Checks({ item }: { item: QueueItem }) {
  const failed = [...new Set(item.posts.flatMap((p) => p.failed_gates))];
  const sensitive = item.posts.find((p) => p.sensitive !== null)?.sensitive ?? null;
  const written = item.posts.some((p) => p.video?.origin === 'llm');
  return (
    <ul className="flex flex-col gap-2">
      {failed.length === 0 ? (
        <Check ok>همه‌ی شرط‌ها در آخرین بررسی برقرار بود</Check>
      ) : (
        <Check ok={false}>
          شرط‌هایی که در آخرین بررسی برقرار نبود:{' '}
          {failed.map((gate) => SOCIAL_GATE_WORDS[gate] ?? gate).join('، ')}
        </Check>
      )}
      {item.posts.map((post) => {
        const { count, limit } = networkLength(post.body, post.network);
        return (
          <Check key={post.id} ok={count <= limit}>
            متن <Ltr>{NETWORKS[post.network]}</Ltr>: {fa(count)} از {fa(limit)} نویسه
          </Check>
        );
      })}
      {sensitive === null ? (
        <Check ok>موضوع حساسی پیدا نشد</Check>
      ) : (
        <Check ok={false}>موضوع حساس: {SENSITIVE_WORDS[sensitive] ?? sensitive}</Check>
      )}
      {written && <Check ok={false}>فیلم‌نامه‌ی این کلیپ را مدل زبانی نوشته است</Check>}
      {BEFORE_KICK_OFF.includes(item.kind) && (
        <Check ok={false}>باید پیش از شروع بازی منتشر شود</Check>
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
  if (stopped)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled className={QUIET_BUTTON}>
          تأیید و ارسال به Buffer
        </button>
        <span className="text-xs text-muted">تا ارسال از سر گرفته نشود تأیید خاموش است.</span>
      </div>
    );
  return (
    <ConsoleForm
      action={approveSocial}
      submit="تأیید و ارسال به Buffer"
      className="flex flex-wrap items-center gap-x-4 gap-y-1 lg:flex-col lg:items-stretch"
    >
      <NetworkBoxes posts={waiting} legend="شبکه‌ها برای تأیید" />
    </ConsoleForm>
  );
}

function Reject({ waiting }: { waiting: SocialConsolePost[] }) {
  return (
    <details>
      <summary className="inline-flex min-h-touch cursor-pointer items-center text-sm font-semibold text-danger">
        رد با دلیل
      </summary>
      <ConsoleForm
        action={rejectSocial}
        submit="رد کردن"
        submitClassName={DANGER_BUTTON}
        className="mt-1 flex flex-col gap-2 text-sm"
      >
        <NetworkBoxes posts={waiting} legend="شبکه‌ها برای رد" />
        <fieldset className="flex flex-wrap gap-2">
          <legend className="mb-1 text-muted">چرا؟</legend>
          {REJECT_REASONS.map((why, i) => (
            <label
              key={why}
              className="inline-flex min-h-touch items-center gap-1.5 rounded-pill border border-default px-3"
            >
              <input type="radio" name="why" value={why} defaultChecked={i === 0} /> {why}
            </label>
          ))}
        </fieldset>
        <label className="flex flex-col gap-1">
          <span className="text-muted">توضیح (لازم)</span>
          <input name="note" required maxLength={400} className={inputClass} />
        </label>
      </ConsoleForm>
    </details>
  );
}

function About({ item }: { item: QueueItem }) {
  const first = item.posts[0]!;
  return (
    <p className="text-xs leading-6 text-muted">
      {isWeekPayload(first.payload) ? (
        <>
          بررسی هفتگی مدل آماری · هفته‌ی {when(first.payload.week.from, false)} تا{' '}
          {when(first.payload.week.to, false)}
        </>
      ) : (
        <>
          <Ltr>{first.payload.competition.name}</Ltr> · شروع {when(first.payload.kick_off)}
        </>
      )}{' '}
      · پیش‌نویس {when(first.created_at)} · اعتبار تا {when(lapses(item))}
    </p>
  );
}

/** An edit closes the post it was made from as rejected, with this before the reason (T-1836). */
const EDITED = 'edited: ';

function LastDecision({ post }: { post: SocialConsolePost | null }) {
  if (post === null) return null;
  const edited = post.decided_reason?.startsWith(EDITED) === true;
  return (
    <p className="rounded-tile bg-canvas p-3 text-xs text-muted" data-testid="last-decision">
      آخرین تصمیم: <Ltr>{matchName(post)}</Ltr> (<Ltr>{NETWORKS[post.network]}</Ltr>) ·{' '}
      <b className="text-fg">
        {edited ? 'متن ویرایش شد؛ متن تازه در صف است' : STATE_WORDS[post.state]}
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
  const items = deskOrder(given);
  const item = items.find((i) => i.key === asked) ?? items[0];
  if (item === undefined)
    return (
      <div className="flex flex-col gap-3 rounded-card border border-default bg-surface p-5">
        <p className="text-sm text-muted">صف خالی است. پیش‌نویس‌های تازه خودشان اینجا می‌آیند.</p>
        <LastDecision post={decided} />
      </div>
    );
  const at = items.indexOf(item);
  const waiting = item.posts.filter((post) => post.state === 'pending_approval');
  // One card on both networks is drawn once: the payload is all a card is made of.
  const newCard = (post: SocialConsolePost): boolean =>
    item.posts.find((p) => JSON.stringify(p.payload) === JSON.stringify(post.payload)) === post;
  const left = timeLeft(lapses(item), now);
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
        aria-label="پست‌های در صف"
        className="order-last flex flex-col gap-2 lg:order-none lg:sticky lg:top-5 lg:max-h-[calc(100dvh-2.5rem)] lg:overflow-y-auto"
      >
        <p className="text-xs text-muted">{fa(items.length)} پست، زودترین انقضا اول</p>
        <Queue items={items} current={item} base={base} now={now} />
      </section>

      <section
        aria-label="پست، همان‌طور که دیده می‌شود"
        className="flex min-w-0 flex-col gap-3 rounded-card border border-default bg-surface p-3 md:p-5"
      >
        <div className="flex items-center gap-2">
          {beside(at - 1, 'قبلی')}
          <p className="flex-1 text-center text-sm">
            <b>
              {fa(at + 1)} از {fa(items.length)}
            </b>
            {waiting.length > 0 && (
              <span className={`block text-xs ${left.urgent ? 'text-warning' : 'text-muted'}`}>
                {left.words}
              </span>
            )}
          </p>
          {beside(at + 1, 'بعدی')}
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
              {KIND_WORDS[item.kind]}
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
                  alt={`کارت ${KIND_WORDS[item.kind]}`}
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
            {waiting.length > 0 ? 'پیش از تأیید' : 'آنچه بررسی شد'}
          </h2>
          <Checks item={item} />
          {waiting.length > 0 && <Reject waiting={waiting} />}
        </section>
        {waiting.length > 0 && (
          <section
            aria-label="تأیید"
            className="sticky bottom-0 z-20 -mx-4 border-t border-strong bg-surface px-4 py-2 md:mx-0 md:rounded-card md:border lg:static lg:order-none lg:rounded-none lg:border-0 lg:border-t lg:border-default lg:px-0 lg:pt-4 lg:pb-0"
          >
            <Approve waiting={waiting} stopped={stopped} />
            <p className="mt-2 hidden text-xs text-caption lg:block">
              نتیجه‌ی تصمیم بالای همین ستون می‌ماند.
            </p>
          </section>
        )}
      </div>
    </div>
  );
}
