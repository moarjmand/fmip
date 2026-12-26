import type { ReactNode } from 'react';
import type {
  SocialAutomation,
  SocialConsoleAuditRow,
  SocialConsolePost,
  SocialConsoleView,
  SocialNetworkHealth,
  SocialPostState,
} from '@fmip/contracts';
import {
  clearSocialKey,
  setSocialKey,
  setSocialLevel,
  setSocialSwitch,
} from '@/lib/console-actions';
import { ConsoleForm } from './console-form';
import { PublishDesk, lastDecision } from './social-desk';
import { GenerationPanel, clipsRun } from './social-generation';
import {
  DANGER_BUTTON,
  KIND_WORDS,
  LEVEL_WORDS,
  Ltr,
  Meter,
  Reason,
  STATE_TONE,
  STATE_WORDS,
  type QueueItem,
  cardSrc,
  linkIn,
  matchName,
  queueItems,
  videoSrc,
} from './social-parts';
import { UsagePanel, type UsageRange } from './social-usage';
import { SocialGuide } from './social-guide';
import { Badge, Card, PageTitle, fa, inputClass, when } from './ui';
import { auditActionWords } from './words';

/**
 * The agents console's «شبکه‌های اجتماعی» tab (T-1836, D-427, the approved
 * design of 2026-11-15): the queue with each post's card and its English
 * captions inside `dir="ltr"`, approve, reject with a reason, a caption's
 * words, settling a post the network never answered for, the kill switch,
 * each kind's level and clean run, today's slots, the publisher's key
 * (write-only), the history and the trail. Server-rendered; the forms are
 * server actions. The owner's controls are drawn only for the owner, and the
 * API refuses them to anyone else whatever this page draws.
 */

export const SOCIAL_ELIGIBLE = 14;

// --- The parts -----------------------------------------------------------------

const Net = ({ n }: { n: SocialNetworkHealth }) => (
  <Ltr>{n.network === 'x' ? 'X' : 'Instagram'}</Ltr>
);

/** What is wrong with a network's channel at Buffer, and what a person does about it (T-2276). */
function channelFault(n: SocialNetworkHealth): { wrong: ReactNode; todo: ReactNode } | null {
  switch (n.readiness?.reason) {
    case 'channel_none':
      return {
        wrong: (
          <>
            <Net n={n} /> در Buffer وصل نیست؛ هیچ پستی به <Net n={n} /> نمی‌رود.
          </>
        ),
        todo: (
          <>
            در Buffer بخش <Ltr>Channels</Ltr> را باز کنید و <Net n={n} /> را دوباره وصل کنید (
            <Ltr>Reconnect</Ltr>)؛ اگر کانال آنجا قفل است، قفلش را باز کنید.
          </>
        ),
      };
    case 'channel_many':
      return {
        wrong: (
          <>
            بیش از یک کانال <Net n={n} /> در Buffer وصل است؛ سرور نمی‌داند کدام درست است و پستی به{' '}
            <Net n={n} /> نمی‌رود.
          </>
        ),
        todo: (
          <>
            در Buffer بخش <Ltr>Channels</Ltr> را باز کنید و فقط کانال درست <Net n={n} /> را نگه
            دارید.
          </>
        ),
      };
    case 'channel_paused':
      return {
        wrong: (
          <>
            صف کانال <Net n={n} /> در Buffer متوقف شده است؛ پستی به <Net n={n} /> نمی‌رود.
          </>
        ),
        todo: (
          <>
            در Buffer کانال <Net n={n} /> را باز کنید و صفش را از سر بگیرید.
          </>
        ),
      };
    default:
      return null;
  }
}

/** A network nothing can go out on: which, since when it is known, and what to do. */
function NetworkBanner({ n }: { n: SocialNetworkHealth }) {
  const fault = channelFault(n);
  if (fault === null || n.readiness === null) return null;
  return (
    <div
      role="alert"
      data-testid={`network-${n.network}-not-ready`}
      className="rounded-card border-2 border-danger bg-surface p-4 text-sm"
    >
      <p className="font-bold text-danger">{fault.wrong}</p>
      <p className="mt-1">{fault.todo}</p>
      <p className="mt-1 text-xs text-muted">
        نخستین بار {when(n.readiness.since)} دیده شد · آخرین بررسی {when(n.readiness.checked_at)}
        {n.last_published_at !== null && <> · آخرین انتشار {when(n.last_published_at)}</>}. پس از
        درست شدن، این پیام در نخستین نوبتی که پست تأییدشده داشته باشد برداشته می‌شود.
      </p>
    </div>
  );
}

export function SocialBanners({ view }: { view: SocialConsoleView }) {
  const { key } = view;
  return (
    <>
      {view.switch.stopped && (
        <div
          role="alert"
          className="rounded-card border-2 border-danger bg-surface p-4 text-sm text-danger"
        >
          <p className="font-bold">ارسال خودکار متوقف است؛ هیچ پستی منتشر نمی‌شود.</p>
          {view.switch.changed_at !== null && (
            <p className="mt-1 text-muted">
              <Ltr>{view.switch.changed_by ?? '—'}</Ltr> · {when(view.switch.changed_at)} · دلیل:{' '}
              {view.switch.reason === null ? '—' : <Reason text={view.switch.reason} />}
            </p>
          )}
        </div>
      )}
      {key.state === 'rejected' && (
        <div role="alert" className="rounded-card border-2 border-danger bg-surface p-4 text-sm">
          <p className="font-bold text-danger">
            Buffer کلید را نپذیرفت؛ کلید را دوباره وارد کنید. تا آن وقت چیزی منتشر نمی‌شود.
          </p>
        </div>
      )}
      {key.state === 'unreadable' && (
        <div role="alert" className="rounded-card border-2 border-danger bg-surface p-4 text-sm">
          <p className="font-bold text-danger">
            کلید ذخیره‌شده خوانده نمی‌شود؛ دوباره وارد کنید. تا آن وقت چیزی منتشر نمی‌شود.
          </p>
        </div>
      )}
      {view.health.networks.map((n) => (
        <NetworkBanner key={n.network} n={n} />
      ))}
    </>
  );
}

/** Publishing's state and its kill switch; what stops it asks for its reason once it is opened. */
export function SwitchControl({ view }: { view: SocialConsoleView }) {
  const stopped = view.switch.stopped;
  return (
    <details className="group/switch min-w-0 open:basis-full" open={stopped}>
      <summary
        className={`inline-flex min-h-touch cursor-pointer items-center rounded-control border px-4 text-sm font-bold ${stopped ? 'border-strong text-fg' : 'border-danger text-danger'}`}
      >
        {stopped ? 'از سرگیری ارسال' : 'توقف همه‌ی ارسال‌ها'}
      </summary>
      <div className="mt-2 flex flex-col gap-2">
        <p className="text-sm text-muted">
          هر دو حساب کنسول می‌توانند ارسال را متوقف کنند یا از سر بگیرند؛ دلیل در کارنامه می‌ماند و
          صف تأیید نگه داشته می‌شود.
        </p>
        <ConsoleForm
          action={setSocialSwitch}
          submit={stopped ? 'ارسال از سر گرفته شود' : 'ارسال متوقف شود'}
          submitClassName={stopped ? undefined : DANGER_BUTTON}
          className="flex flex-col gap-2 md:flex-row md:items-end"
        >
          <input type="hidden" name="stop" value={stopped ? 'false' : 'true'} />
          <label className="flex flex-1 flex-col gap-1 text-sm">
            <span className="text-muted">دلیل</span>
            <input name="reason" required maxLength={500} className={inputClass} />
          </label>
        </ConsoleForm>
      </div>
    </details>
  );
}

export function HealthCard({ view }: { view: SocialConsoleView }) {
  const { health } = view;
  const keyWords = {
    set: 'تنظیم‌شده',
    not_set: 'تنظیم نشده',
    unreadable: 'خوانده نمی‌شود',
    rejected: 'رد شده از سوی Buffer',
  }[health.key];
  return (
    <Card title="وضعیت ارسال">
      <ul className="grid grid-cols-1 gap-2 text-sm md:grid-cols-2">
        <li>
          کلید:{' '}
          <span className={health.key === 'set' ? 'text-success' : 'text-danger'}>{keyWords}</span>
        </li>
        <li>
          کار زمان‌بندی‌شده روی این سرور: {health.scheduled ? 'روشن (هر پنج دقیقه)' : 'خاموش'}
        </li>
        {health.paused_until !== null && (
          <li className="text-warning">Buffer خواسته تا {when(health.paused_until)} صبر کنیم.</li>
        )}
        {health.networks.map((n) => (
          <li key={n.network}>
            <Ltr>{n.network === 'x' ? 'X' : 'Instagram'}</Ltr>: آخرین انتشار{' '}
            {when(n.last_published_at)}
            {n.last_attempt !== null &&
              ` · آخرین تلاش ${when(n.last_attempt.at)} (${STATE_WORDS[n.last_attempt.state]})`}
            {channelFault(n) !== null && (
              <span className="text-danger"> · کانالش در Buffer آماده نیست</span>
            )}
            {n.readiness?.reason === 'channel_unread' && (
              <span className="text-warning">
                {' '}
                · {when(n.readiness.checked_at)} وضعیت کانالش از Buffer خوانده نشد
              </span>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-caption">خوانده‌شده در {when(health.checked_at)}</p>
    </Card>
  );
}

export function LevelRow({
  auto,
  owner,
  stopped,
}: {
  auto: SocialAutomation;
  owner: boolean;
  stopped: boolean;
}) {
  const run = Math.min(auto.clean_run, SOCIAL_ELIGIBLE);
  const canRaise = auto.eligible && !stopped;
  return (
    <li className="flex flex-col gap-2 border-b border-default py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold">{KIND_WORDS[auto.kind]}</span>
        <Badge tone={auto.level === 'automatic' ? 'border-model text-model' : undefined}>
          {LEVEL_WORDS[auto.level]}
        </Badge>
        {auto.eligible && auto.level === 'approval' && (
          <Badge tone="border-success text-success">آماده‌ی خودکار شدن (۱۴ پست پاک)</Badge>
        )}
      </div>
      <div className="text-sm">
        پست پاک پشت‌سرهم: {fa(auto.clean_run)} از {fa(SOCIAL_ELIGIBLE)}
        <Meter
          n={run}
          total={SOCIAL_ELIGIBLE}
          label={`${fa(auto.clean_run)} از ${fa(SOCIAL_ELIGIBLE)} پست پاک`}
        />
      </div>
      {auto.level_changed_at !== null && (
        <p className="text-xs text-muted">
          آخرین تغییر: <Ltr>{auto.level_changed_by ?? '—'}</Ltr> · {when(auto.level_changed_at)}
        </p>
      )}
      {owner ? (
        <details>
          <summary className="inline-flex min-h-touch cursor-pointer items-center text-sm font-semibold text-accent">
            تغییر سطح
          </summary>
          <ConsoleForm
            action={setSocialLevel}
            submit="ثبت سطح"
            className="flex flex-col gap-2 text-sm md:flex-row md:items-end"
          >
            <input type="hidden" name="kind" value={auto.kind} />
            <fieldset className="flex flex-wrap gap-4">
              <legend className="sr-only">سطح خودکارسازی</legend>
              <label className="inline-flex min-h-touch items-center gap-2">
                <input
                  type="radio"
                  name="level"
                  value="approval"
                  defaultChecked={auto.level === 'approval'}
                />{' '}
                {LEVEL_WORDS.approval}
              </label>
              <label className="inline-flex min-h-touch items-center gap-2">
                <input
                  type="radio"
                  name="level"
                  value="automatic"
                  defaultChecked={auto.level === 'automatic'}
                  disabled={auto.level !== 'automatic' && !canRaise}
                />{' '}
                {LEVEL_WORDS.automatic}
              </label>
            </fieldset>
            <label className="flex flex-1 flex-col gap-1">
              <span className="text-muted">دلیل</span>
              <input name="reason" required maxLength={500} className={inputClass} />
            </label>
          </ConsoleForm>
        </details>
      ) : null}
      {owner && auto.level === 'approval' && !canRaise && (
        <p className="text-xs text-caption">
          {stopped
            ? 'تا ارسال متوقف است خودکار کردن ممکن نیست.'
            : `خودکار کردن پس از ${fa(SOCIAL_ELIGIBLE)} پست پاک پشت‌سرهم باز می‌شود.`}
        </p>
      )}
    </li>
  );
}

export function KeyCard({ view }: { view: SocialConsoleView }) {
  const { key } = view;
  const status =
    key.state === 'not_set' ? (
      'تنظیم نشده است؛ تا کلیدی وارد نشود چیزی منتشر نمی‌شود.'
    ) : (
      <>
        تنظیم‌شده در {when(key.set_at)} توسط <Ltr>{key.set_by}</Ltr>
        {key.state === 'unreadable'
          ? ' — خوانده نمی‌شود؛ دوباره وارد کنید.'
          : key.state === 'rejected'
            ? ' — Buffer آن را نپذیرفت؛ دوباره وارد کنید.'
            : ''}
      </>
    );
  return (
    <Card title="کلید Buffer">
      <p className="text-sm" data-testid="social-key-status">
        {status}
      </p>
      <p className="mt-1 text-xs text-caption">
        کلید رمزشده نگه داشته می‌شود و هیچ‌جا نشان داده یا برگردانده نمی‌شود.
      </p>
      {/* Either console person enters or clears it (the maintainer, 2026-11-16). */}
      <details open={key.state !== 'set'} className="mt-2">
        <summary className="inline-flex min-h-touch cursor-pointer items-center text-sm font-semibold text-accent">
          تغییر کلید
        </summary>
        <div className="mt-1 grid grid-cols-1 gap-4 md:grid-cols-2">
          <ConsoleForm
            action={setSocialKey}
            submit={key.state === 'not_set' ? 'ذخیره‌ی کلید' : 'جایگزینی کلید'}
            className="flex flex-col gap-2 text-sm"
          >
            <label className="flex flex-col gap-1">
              <span className="text-muted">کلید تازه</span>
              <input
                type="password"
                name="key"
                required
                autoComplete="off"
                spellCheck={false}
                maxLength={1024}
                dir="ltr"
                className={inputClass}
              />
            </label>
          </ConsoleForm>
          {key.state !== 'not_set' && (
            <ConsoleForm
              action={clearSocialKey}
              submit="پاک کردن کلید"
              submitClassName={DANGER_BUTTON}
              className="flex flex-col gap-2 text-sm"
            >
              <label className="flex flex-col gap-1">
                <span className="text-muted">دلیل پاک کردن</span>
                <input name="reason" required maxLength={500} className={inputClass} />
              </label>
            </ConsoleForm>
          )}
        </div>
      </details>
    </Card>
  );
}

function HistoryLinks({ post, base }: { post: SocialConsolePost; base: string }) {
  const link = linkIn(post.body);
  return (
    <span className="flex flex-wrap gap-3">
      {post.video !== null &&
        (post.video.file_deleted ? (
          <span className="text-xs text-muted">
            فایل این کلیپ سی روز پس از پایان کار پستش پاک شده است
          </span>
        ) : (
          <a
            href={videoSrc(base, post.video.id, 'video.mp4')}
            className="text-accent underline"
            target="_blank"
            rel="noreferrer"
          >
            کلیپ
          </a>
        ))}
      {post.state === 'published' && (post.provider_url ?? null) !== null && (
        <a
          href={post.provider_url!}
          className="text-accent underline"
          target="_blank"
          rel="noreferrer"
        >
          دیدن پست در <Ltr>{post.network === 'x' ? 'X' : 'Instagram'}</Ltr>
        </a>
      )}
      {post.video === null && post.state === 'published' && (
        <a
          href={cardSrc(post.id)}
          className="text-accent underline"
          target="_blank"
          rel="noreferrer"
        >
          کارت
        </a>
      )}
      {link !== null && (
        <a href={link} className="text-accent underline" target="_blank" rel="noreferrer">
          صفحه‌ی بازی
        </a>
      )}
    </span>
  );
}

const historyTime = (post: SocialConsolePost) =>
  post.published_at ?? post.decided_at ?? post.updated_at;

/** The history's filters: what went out, what a person turned down, what lapsed. A failed one is still in the queue. */
const HISTORY_SHOWS: { key: string; words: string; states: readonly SocialPostState[] }[] = [
  { key: 'published', words: 'منتشرشده', states: ['published'] },
  { key: 'rejected', words: 'ردشده', states: ['rejected'] },
  { key: 'lapsed', words: 'منقضی یا جایگزین', states: ['expired', 'superseded'] },
];

/** One line of the history: the same match, kind and outcome on the same day, each network's post in it. */
export function historyDays(
  history: readonly SocialConsolePost[],
): { day: string; rows: SocialConsolePost[][] }[] {
  const days = new Map<string, Map<string, SocialConsolePost[]>>();
  for (const post of history) {
    const day = when(historyTime(post), false);
    const rows = days.get(day) ?? new Map<string, SocialConsolePost[]>();
    const subject = post.fixture_id ?? post.subject_key ?? post.id;
    const key = `${subject}:${post.kind}:${post.state}`;
    const row = rows.get(key) ?? [];
    // One post a network: an older draft of the same post is a line of its own.
    const place = row.some((p) => p.network === post.network) ? `${key}:${post.id}` : key;
    rows.set(place, [...(rows.get(place) ?? []), post]);
    days.set(day, rows);
  }
  return [...days].map(([day, rows]) => ({ day, rows: [...rows.values()] }));
}

export function HistoryCard({
  history,
  base = '',
  show,
}: {
  history: SocialConsolePost[];
  base?: string;
  show?: string;
}) {
  const chosen = HISTORY_SHOWS.find((f) => f.key === show);
  const shown =
    chosen === undefined ? history : history.filter((p) => chosen.states.includes(p.state));
  const chip = (key: string | undefined, words: string, count: number) => (
    <li key={key ?? 'all'}>
      <a
        href={`${tabHref(base, 'log')}${key === undefined ? '' : `&show=${key}`}`}
        aria-current={chosen?.key === key ? 'true' : undefined}
        className={`inline-flex min-h-touch items-center gap-1.5 rounded-pill border px-3 text-sm ${chosen?.key === key ? 'border-fg bg-fg text-canvas' : 'border-default text-muted hover:border-strong'}`}
      >
        {words} <span className="text-xs">{fa(count)}</span>
      </a>
    </li>
  );
  return (
    <Card title="تاریخچه‌ی انتشار">
      <ul aria-label="پالایش تاریخچه" className="flex flex-wrap gap-2">
        {chip(undefined, 'همه', history.length)}
        {HISTORY_SHOWS.map((f) =>
          chip(f.key, f.words, history.filter((p) => f.states.includes(p.state)).length),
        )}
      </ul>
      {shown.length === 0 ? (
        <p className="mt-4 text-sm text-muted">
          {chosen === undefined
            ? 'هنوز پستی منتشر، رد یا منقضی نشده است.'
            : `در تاریخچه‌ی اخیر پست «${chosen.words}» نیست.`}
        </p>
      ) : (
        <div className="mt-4 flex flex-col gap-5">
          {historyDays(shown).map(({ day, rows }) => (
            <section key={day} aria-label={day}>
              <h3 className="pb-1 text-sm font-bold text-fg">{day}</h3>
              <ul className="flex flex-col">
                {rows.map((posts) => {
                  const first = posts[0]!;
                  return (
                    <li
                      key={first.id}
                      className="flex flex-col gap-1 border-t border-default py-2.5 text-sm md:flex-row md:items-start md:gap-4"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-bold">
                          <Ltr>{matchName(first)}</Ltr>
                        </p>
                        <p className="text-xs text-muted">
                          {KIND_WORDS[first.kind]} ·{' '}
                          <Ltr>
                            {posts.map((p) => (p.network === 'x' ? 'X' : 'Instagram')).join(' + ')}
                          </Ltr>{' '}
                          · {when(historyTime(first))}
                        </p>
                        {[...new Set(posts.map((p) => p.decided_reason))]
                          .filter((reason) => reason !== null)
                          .map((reason) => (
                            <p key={reason} className="text-xs text-muted">
                              <Reason text={reason} />
                            </p>
                          ))}
                      </div>
                      <Badge tone={STATE_TONE[first.state] ?? undefined}>
                        {STATE_WORDS[first.state]}
                      </Badge>
                      <div className="flex flex-col gap-1 md:w-56">
                        {posts.map((p) => (
                          <HistoryLinks key={p.id} post={p} base={base} />
                        ))}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Card>
  );
}

const previousText = (previous: SocialConsoleAuditRow['previous']): string =>
  previous === null
    ? '—'
    : Object.entries(previous)
        .map(([k, v]) => `${k}: ${v === null ? '—' : String(v)}`)
        .join(' · ') || '—';

export function SocialAuditCard({ rows }: { rows: SocialConsoleAuditRow[] }) {
  return (
    <Card title="کارنامه‌ی شبکه‌های اجتماعی">
      {rows.length === 0 ? (
        <p className="text-sm text-muted">هنوز کاری ثبت نشده.</p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((row, i) => {
            const action = auditActionWords(row.action);
            return (
              <li
                key={`${row.at}-${i}`}
                className="grid grid-cols-1 gap-1 border-t border-default py-2 text-sm first:border-t-0 md:grid-cols-[10rem_8rem_1fr]"
              >
                <span className="text-muted">{when(row.at)}</span>
                <span>{row.actor === 'automation' ? 'خودکار' : <Ltr>{row.actor}</Ltr>}</span>
                <span className="min-w-0">
                  <span className="font-bold">
                    {action.known ? action.words : <Ltr>{row.action}</Ltr>}
                  </span>
                  {' · '}
                  <Reason text={row.reason} />
                  <span className="block text-xs text-caption">
                    مقدار قبلی: <Ltr className="break-all">{previousText(row.previous)}</Ltr>
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** The page's tabs (T-2147, the designer's boards of 2026-12-14), each a link `?tab=`. */
export const SOCIAL_TABS = [
  ['queue', 'صف تأیید'],
  ['gen', 'تولید'],
  ['use', 'مصرف منابع'],
  ['set', 'تنظیمات'],
  ['log', 'تاریخچه و کارنامه'],
] as const;
export type SocialTabKey = (typeof SOCIAL_TABS)[number][0];
export const socialTabOf = (value: string | undefined): SocialTabKey =>
  SOCIAL_TABS.find(([key]) => key === value)?.[0] ?? 'queue';

/** The address of a tab (and the usage range) under the console's base. */
const tabHref = (base: string, tab: SocialTabKey, range?: UsageRange): string =>
  `${base}/social?tab=${tab}${range === undefined || range === 1 ? '' : `&range=${range}`}`;

/** «تولید» in one word for the strip: what the two switches make now. */
export function generationWords(view: SocialConsoleView): { words: string; stopped: boolean } {
  const g = view.generation;
  const clips = clipsRun(g);
  if (!g.clips_on && !g.cards_on) return { words: 'متوقف', stopped: true };
  if (clips && g.cards_on) return { words: 'کلیپ و کارت', stopped: false };
  if (g.cards_on) return { words: 'فقط کارت', stopped: false };
  return { words: clips ? 'فقط کلیپ' : 'هیچ (کلیپ خاموش روی سرور)', stopped: !clips };
}

/**
 * The strip at the top of every tab (T-2147), one line of it since T-2214:
 * publishing with its kill switch -- the maintainer kept it here, never
 * behind a tab (2026-12-14) --, generation and today's slots.
 */
export function SummaryStrip({ view, base }: { view: SocialConsoleView; base: string }) {
  const gen = generationWords(view);
  const stopped = view.switch.stopped;
  return (
    <section
      aria-label="وضعیت ارسال"
      className={`flex flex-wrap items-center gap-x-6 gap-y-2 rounded-card border bg-surface px-4 py-2.5 text-sm ${stopped ? 'border-danger' : 'border-default'}`}
    >
      <p className="flex items-center gap-2 font-bold">
        <span
          aria-hidden="true"
          className={`inline-block size-2.5 rounded-pill ${stopped ? 'bg-danger' : 'bg-success'}`}
        />
        ارسال خودکار: {stopped ? 'متوقف' : 'فعال'}
      </p>
      <p className="text-muted">
        تولید:{' '}
        <a
          href={tabHref(base, 'gen')}
          className={`underline underline-offset-4 ${gen.stopped ? 'font-bold text-danger' : 'text-fg'}`}
        >
          {gen.words}
        </a>
      </p>
      <dl
        aria-label="نوبت امروز (روز لندن)"
        className="flex flex-wrap items-center gap-x-5 gap-y-1"
      >
        {view.today.networks.map((n) => (
          <div key={n.network} className="flex items-center gap-2">
            <dt className="text-muted">
              <Ltr>{n.network === 'x' ? 'X' : 'Instagram'}</Ltr>
            </dt>
            <dd className="flex items-center gap-2">
              {fa(n.used)} از {fa(n.cap)}
              <span className="hidden w-20 md:block">
                <Meter
                  n={n.used}
                  total={n.cap}
                  tone="bg-brand"
                  label={`${fa(n.used)} از ${fa(n.cap)} نوبت امروز`}
                />
              </span>
            </dd>
          </div>
        ))}
      </dl>
      <div className="ms-auto flex max-w-full open:basis-full has-[details[open]]:basis-full">
        <SwitchControl view={view} />
      </div>
    </section>
  );
}

/** The tab links: a bar that scrolls inside itself on a phone, plain links, `aria-current`. */
export function TabLinks({
  base,
  tab,
  waiting,
}: {
  base: string;
  tab: SocialTabKey;
  /** How many queue items wait on a person, beside the queue's name. */
  waiting: number;
}) {
  return (
    <nav aria-label="بخش‌های صفحه" className="overflow-x-auto border-b border-default">
      <ul className="flex min-w-max gap-1">
        {SOCIAL_TABS.map(([key, words]) => (
          <li key={key}>
            <a
              href={tabHref(base, key)}
              aria-current={key === tab ? 'page' : undefined}
              className={`inline-flex min-h-touch items-center border-b-2 px-4 text-sm ${key === tab ? 'border-fg font-bold text-fg' : 'border-transparent text-muted'}`}
            >
              {words}
              {key === 'queue' && waiting > 0 && (
                <span className="ms-1.5 rounded-pill bg-brand px-1.5 text-xs font-bold text-on-brand">
                  {fa(waiting)}
                </span>
              )}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The whole page (T-2147): heading, alerts, the strip, the tabs, one tab's content, and the guide. */
export function SocialTab({
  view,
  base = '',
  tab = 'queue',
  range = 1,
  item,
  show,
}: {
  view: SocialConsoleView;
  base?: string;
  tab?: SocialTabKey;
  range?: UsageRange;
  /** The queue's chosen item and network, and the history's filter, from the address (T-2214). */
  item?: string;
  show?: string;
}) {
  const items: QueueItem[] = queueItems(view.queue);
  const stopped = view.switch.stopped;
  const waiting = items.filter((i) => i.posts.some((p) => p.state === 'pending_approval')).length;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <PageTitle>شبکه‌های اجتماعی</PageTitle>
        <a
          href="#social-guide"
          className="inline-flex min-h-touch items-center text-sm text-accent underline underline-offset-4"
        >
          راهنما
        </a>
      </div>
      <SocialBanners view={view} />
      <SummaryStrip view={view} base={base} />
      <TabLinks base={base} tab={tab} waiting={waiting} />
      {tab === 'queue' && (
        <PublishDesk
          items={items}
          stopped={stopped}
          base={base}
          item={item}
          decided={lastDecision([...view.queue, ...view.history], new Date())}
          now={new Date()}
        />
      )}
      {tab === 'gen' && <GenerationPanel view={view} />}
      {tab === 'use' && (
        <UsagePanel usage={view.usage} range={range} rangeHref={(r) => tabHref(base, 'use', r)} />
      )}
      {tab === 'set' && (
        <>
          <Card title="سطح خودکارسازی هر نوع">
            <p className="text-sm text-muted">
              هر نوع پس از ۱۴ پست پاک پشت‌سرهم (بی‌ویرایش، بی‌رد و بی‌خطای ارسال) آماده‌ی خودکار شدن
              می‌شود؛ خودکار کردن و برگرداندن فقط با مالک کنسول است. پست حساس هرگز خودکار نمی‌رود.
              نوع‌های ویدیو هر کدام سطح و شمارش خودشان را دارند و کلیپی که فیلم‌نامه‌اش را مدل زبانی
              نوشته باشد هیچ‌وقت خودکار منتشر نمی‌شود.
            </p>
            <ul className="mt-2">
              {view.automation.map((auto) => (
                <LevelRow key={auto.kind} auto={auto} owner={view.viewer.owner} stopped={stopped} />
              ))}
            </ul>
          </Card>
          <KeyCard view={view} />
          <HealthCard view={view} />
        </>
      )}
      {tab === 'log' && (
        <>
          <HistoryCard history={view.history} base={base} show={show} />
          <SocialAuditCard rows={view.audit} />
        </>
      )}
      <SocialGuide />
    </>
  );
}
