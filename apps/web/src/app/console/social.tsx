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
import { Badge, Card, PageTitle, inputClass } from './ui';
import { auditActionWords } from './words';
import { useT } from '#console-t';
import { plural, type ConsoleT, type Words } from '@/lib/console-lang';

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
function channelFault(
  n: SocialNetworkHealth,
  t: ConsoleT,
): { wrong: ReactNode; todo: ReactNode } | null {
  switch (n.readiness?.reason) {
    case 'channel_none':
      return {
        wrong: (
          <>
            {t(
              <>
                <Net n={n} /> در Buffer وصل نیست؛ هیچ پستی به <Net n={n} /> نمی‌رود.
              </>,
              <>
                <Net n={n} /> is not connected in Buffer; no post goes to <Net n={n} />.
              </>,
            )}
          </>
        ),
        todo: (
          <>
            {t('در Buffer بخش', 'In Buffer, open')} <Ltr>Channels</Ltr>{' '}
            {t(
              <>
                را باز کنید و <Net n={n} /> را دوباره وصل کنید (
              </>,
              <>
                and reconnect <Net n={n} /> (
              </>,
            )}
            <Ltr>Reconnect</Ltr>
            {t(
              ')؛ اگر کانال آنجا قفل است، قفلش را باز کنید.',
              '); if the channel is locked there, unlock it.',
            )}
          </>
        ),
      };
    case 'channel_many':
      return {
        wrong: (
          <>
            {t(
              <>
                بیش از یک کانال <Net n={n} /> در Buffer وصل است؛ سرور نمی‌داند کدام درست است و پستی
                به <Net n={n} /> نمی‌رود.
              </>,
              <>
                More than one <Net n={n} /> channel is connected in Buffer; the server does not know
                which is right, and no post goes to <Net n={n} />.
              </>,
            )}
          </>
        ),
        todo: (
          <>
            {t('در Buffer بخش', 'In Buffer, open')} <Ltr>Channels</Ltr>{' '}
            {t(
              <>
                را باز کنید و فقط کانال درست <Net n={n} /> را نگه دارید.
              </>,
              <>
                and keep only the right <Net n={n} /> channel.
              </>,
            )}
          </>
        ),
      };
    case 'channel_paused':
      return {
        wrong: (
          <>
            {t(
              <>
                صف کانال <Net n={n} /> در Buffer متوقف شده است؛ پستی به <Net n={n} /> نمی‌رود.
              </>,
              <>
                The <Net n={n} /> channel’s queue is paused in Buffer; no post goes to <Net n={n} />
                .
              </>,
            )}
          </>
        ),
        todo: (
          <>
            {t(
              <>
                در Buffer کانال <Net n={n} /> را باز کنید و صفش را از سر بگیرید.
              </>,
              <>
                In Buffer, open the <Net n={n} /> channel and resume its queue.
              </>,
            )}
          </>
        ),
      };
    default:
      return null;
  }
}

/** A network nothing can go out on: which, since when it is known, and what to do. */
function NetworkBanner({ n }: { n: SocialNetworkHealth }) {
  const t = useT();
  const fault = channelFault(n, t);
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
        {t(
          <>
            نخستین بار {t.when(n.readiness.since)} دیده شد · آخرین بررسی{' '}
            {t.when(n.readiness.checked_at)}
          </>,
          <>
            First seen {t.when(n.readiness.since)} · last checked {t.when(n.readiness.checked_at)}
          </>,
        )}
        {n.last_published_at !== null && (
          <>
            {' '}
            {t(
              <>· آخرین انتشار {t.when(n.last_published_at)}</>,
              <>· last publish {t.when(n.last_published_at)}</>,
            )}
          </>
        )}
        {t(
          '. تا این مشکل هست، کنسول حدود هر دو ساعت دوباره از Buffer می‌پرسد و پس از درست شدن، این پیام خودش برداشته می‌شود.',
          '. While it lasts, the console asks Buffer again about every two hours, and this message goes by itself once it is fixed.',
        )}
      </p>
    </div>
  );
}

export function SocialBanners({ view }: { view: SocialConsoleView }) {
  const t = useT();
  const { key } = view;
  return (
    <>
      {view.switch.stopped && (
        <div
          role="alert"
          className="rounded-card border-2 border-danger bg-surface p-4 text-sm text-danger"
        >
          <p className="font-bold">
            {t(
              'ارسال خودکار متوقف است؛ هیچ پستی منتشر نمی‌شود.',
              'Automatic sending is stopped; no post is published.',
            )}
          </p>
          {view.switch.changed_at !== null && (
            <p className="mt-1 text-muted">
              <Ltr>{view.switch.changed_by ?? '—'}</Ltr>{' '}
              {t(
                <>· {t.when(view.switch.changed_at)} · دلیل: </>,
                <>· {t.when(view.switch.changed_at)} · reason: </>,
              )}
              {view.switch.reason === null ? '—' : <Reason text={view.switch.reason} />}
            </p>
          )}
        </div>
      )}
      {key.state === 'rejected' && (
        <div role="alert" className="rounded-card border-2 border-danger bg-surface p-4 text-sm">
          <p className="font-bold text-danger">
            {t(
              'Buffer کلید را نپذیرفت؛ کلید را دوباره وارد کنید. تا آن وقت چیزی منتشر نمی‌شود.',
              'Buffer did not accept the key; enter the key again. Nothing is published until then.',
            )}
          </p>
        </div>
      )}
      {key.state === 'unreadable' && (
        <div role="alert" className="rounded-card border-2 border-danger bg-surface p-4 text-sm">
          <p className="font-bold text-danger">
            {t(
              'کلید ذخیره‌شده خوانده نمی‌شود؛ دوباره وارد کنید. تا آن وقت چیزی منتشر نمی‌شود.',
              'The stored key cannot be read; enter it again. Nothing is published until then.',
            )}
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
  const t = useT();
  const stopped = view.switch.stopped;
  return (
    <details className="group/switch min-w-0 open:basis-full" open={stopped}>
      <summary
        className={`inline-flex min-h-touch cursor-pointer items-center rounded-control border px-4 text-sm font-bold ${stopped ? 'border-strong text-fg' : 'border-danger text-danger'}`}
      >
        {stopped
          ? t('از سرگیری ارسال', 'Resume sending')
          : t('توقف همه‌ی ارسال‌ها', 'Stop all sending')}
      </summary>
      <div className="mt-2 flex flex-col gap-2">
        <p className="text-sm text-muted">
          {t(
            'هر دو حساب کنسول می‌توانند ارسال را متوقف کنند یا از سر بگیرند؛ دلیل در کارنامه می‌ماند و صف تأیید نگه داشته می‌شود.',
            'Both console accounts can stop or resume sending; the reason stays in the log and the approval queue is kept.',
          )}
        </p>
        <ConsoleForm
          action={setSocialSwitch}
          submit={
            stopped
              ? t('ارسال از سر گرفته شود', 'Resume sending')
              : t('ارسال متوقف شود', 'Stop sending')
          }
          submitClassName={stopped ? undefined : DANGER_BUTTON}
          className="flex flex-col gap-2 md:flex-row md:items-end"
        >
          <input type="hidden" name="stop" value={stopped ? 'false' : 'true'} />
          <label className="flex flex-1 flex-col gap-1 text-sm">
            <span className="text-muted">{t('دلیل', 'Reason')}</span>
            <input name="reason" required maxLength={500} className={inputClass} />
          </label>
        </ConsoleForm>
      </div>
    </details>
  );
}

export function HealthCard({ view }: { view: SocialConsoleView }) {
  const t = useT();
  const { health } = view;
  const keyWords = {
    set: t('تنظیم‌شده', 'Set'),
    not_set: t('تنظیم نشده', 'Not set'),
    unreadable: t('خوانده نمی‌شود', 'Cannot be read'),
    rejected: t('رد شده از سوی Buffer', 'Rejected by Buffer'),
  }[health.key];
  return (
    <Card title={t('وضعیت ارسال', 'Sending status')}>
      <ul className="grid grid-cols-1 gap-2 text-sm md:grid-cols-2">
        <li>
          {t(
            <>
              کلید:{' '}
              <span className={health.key === 'set' ? 'text-success' : 'text-danger'}>
                {keyWords}
              </span>
            </>,
            <>
              Key:{' '}
              <span className={health.key === 'set' ? 'text-success' : 'text-danger'}>
                {keyWords}
              </span>
            </>,
          )}
        </li>
        <li>
          {t(
            <>
              کار زمان‌بندی‌شده روی این سرور: {health.scheduled ? 'روشن (هر پنج دقیقه)' : 'خاموش'}
            </>,
            <>
              Scheduled job on this server: {health.scheduled ? 'On (every five minutes)' : 'Off'}
            </>,
          )}
        </li>
        {health.paused_until !== null && (
          <li className="text-warning">
            {t(
              <>Buffer خواسته تا {t.when(health.paused_until)} صبر کنیم.</>,
              <>Buffer has asked us to wait until {t.when(health.paused_until)}.</>,
            )}
          </li>
        )}
        {health.networks.map((n) => (
          <li key={n.network}>
            <Ltr>{n.network === 'x' ? 'X' : 'Instagram'}</Ltr>
            {t(
              <>
                : آخرین انتشار {t.when(n.last_published_at)}
                {n.last_attempt !== null &&
                  ` · آخرین تلاش ${t.when(n.last_attempt.at)} (${t(STATE_WORDS[n.last_attempt.state])})`}
              </>,
              <>
                : last publish {t.when(n.last_published_at)}{' '}
                {n.last_attempt !== null &&
                  ` · last attempt ${t.when(n.last_attempt.at)} (${t(STATE_WORDS[n.last_attempt.state])})`}
              </>,
            )}
            {channelFault(n, t) !== null && (
              <span className="text-danger">
                {' '}
                {t('· کانالش در Buffer آماده نیست', '· its channel in Buffer is not ready')}
              </span>
            )}
            {n.readiness?.reason === 'channel_unread' && (
              <span className="text-warning">
                {' '}
                {t(
                  <>· {t.when(n.readiness.checked_at)} وضعیت کانالش از Buffer خوانده نشد</>,
                  <>
                    · its channel status could not be read from Buffer at{' '}
                    {t.when(n.readiness.checked_at)}
                  </>,
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-caption">
        {t(
          <>خوانده‌شده در {t.when(health.checked_at)}</>,
          <>Read at {t.when(health.checked_at)}</>,
        )}
      </p>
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
  const t = useT();
  const run = Math.min(auto.clean_run, SOCIAL_ELIGIBLE);
  const canRaise = auto.eligible && !stopped;
  return (
    <li className="flex flex-col gap-2 border-b border-default py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold">{t(KIND_WORDS[auto.kind])}</span>
        <Badge tone={auto.level === 'automatic' ? 'border-model text-model' : undefined}>
          {t(LEVEL_WORDS[auto.level])}
        </Badge>
        {auto.eligible && auto.level === 'approval' && (
          <Badge tone="border-success text-success">
            {t('آماده‌ی خودکار شدن (۱۴ پست پاک)', 'Ready to go automatic (14 clean posts)')}
          </Badge>
        )}
      </div>
      <div className="text-sm">
        {t(
          <>
            پست پاک پشت‌سرهم: {t.n(auto.clean_run)} از {t.n(SOCIAL_ELIGIBLE)}
          </>,
          <>
            Clean posts in a row: {t.n(auto.clean_run)} of {t.n(SOCIAL_ELIGIBLE)}
          </>,
        )}
        <Meter
          n={run}
          total={SOCIAL_ELIGIBLE}
          label={t(
            `${t.n(auto.clean_run)} از ${t.n(SOCIAL_ELIGIBLE)} پست پاک`,
            `${t.n(auto.clean_run)} of ${plural(SOCIAL_ELIGIBLE, 'clean post')}`,
          )}
        />
      </div>
      {auto.level_changed_at !== null && (
        <p className="text-xs text-muted">
          {t('آخرین تغییر:', 'Last change:')} <Ltr>{auto.level_changed_by ?? '—'}</Ltr> ·{' '}
          {t.when(auto.level_changed_at)}
        </p>
      )}
      {owner ? (
        <details>
          <summary className="inline-flex min-h-touch cursor-pointer items-center text-sm font-semibold text-accent">
            {t('تغییر سطح', 'Change level')}
          </summary>
          <ConsoleForm
            action={setSocialLevel}
            submit={t('ثبت سطح', 'Save level')}
            className="flex flex-col gap-2 text-sm md:flex-row md:items-end"
          >
            <input type="hidden" name="kind" value={auto.kind} />
            <fieldset className="flex flex-wrap gap-4">
              <legend className="sr-only">{t('سطح خودکارسازی', 'Automation level')}</legend>
              <label className="inline-flex min-h-touch items-center gap-2">
                <input
                  type="radio"
                  name="level"
                  value="approval"
                  defaultChecked={auto.level === 'approval'}
                />{' '}
                {t(LEVEL_WORDS.approval)}
              </label>
              <label className="inline-flex min-h-touch items-center gap-2">
                <input
                  type="radio"
                  name="level"
                  value="automatic"
                  defaultChecked={auto.level === 'automatic'}
                  disabled={auto.level !== 'automatic' && !canRaise}
                />{' '}
                {t(LEVEL_WORDS.automatic)}
              </label>
            </fieldset>
            <label className="flex flex-1 flex-col gap-1">
              <span className="text-muted">{t('دلیل', 'Reason')}</span>
              <input name="reason" required maxLength={500} className={inputClass} />
            </label>
          </ConsoleForm>
        </details>
      ) : null}
      {owner && auto.level === 'approval' && !canRaise && (
        <p className="text-xs text-caption">
          {stopped
            ? t(
                'تا ارسال متوقف است خودکار کردن ممکن نیست.',
                'It cannot be made automatic while sending is stopped.',
              )
            : t(
                `«خودکار» هنوز قفل است: ${t.n(SOCIAL_ELIGIBLE - run)} پست پاک دیگر پشت‌سرهم لازم دارد. هر پستی که بی‌ویرایش تأیید کنید و بی‌خطا منتشر شود، شمارش را یکی جلو می‌برد.`,
                `Automatic is still locked: it needs ${plural(SOCIAL_ELIGIBLE - run, 'more clean post')} in a row. Each post you approve without an edit and that goes out without an error counts one.`,
              )}
        </p>
      )}
    </li>
  );
}

export function KeyCard({ view }: { view: SocialConsoleView }) {
  const t = useT();
  const { key } = view;
  const status =
    key.state === 'not_set' ? (
      t(
        'تنظیم نشده است؛ تا کلیدی وارد نشود چیزی منتشر نمی‌شود.',
        'Not set; nothing is published until a key is entered.',
      )
    ) : (
      <>
        {t(<>تنظیم‌شده در {t.when(key.set_at)} توسط</>, <>Set on {t.when(key.set_at)} by</>)}{' '}
        <Ltr>{key.set_by}</Ltr>
        {key.state === 'unreadable'
          ? t(' — خوانده نمی‌شود؛ دوباره وارد کنید.', ' — cannot be read; enter it again.')
          : key.state === 'rejected'
            ? t(
                ' — Buffer آن را نپذیرفت؛ دوباره وارد کنید.',
                ' — Buffer did not accept it; enter it again.',
              )
            : ''}
      </>
    );
  return (
    <Card title={t('کلید Buffer', 'Buffer key')}>
      <p className="text-sm" data-testid="social-key-status">
        {status}
      </p>
      <p className="mt-1 text-xs text-caption">
        {t(
          'کلید رمزشده نگه داشته می‌شود و هیچ‌جا نشان داده یا برگردانده نمی‌شود.',
          'The key is kept encrypted and is never shown or returned anywhere.',
        )}
      </p>
      {/* Either console person enters or clears it (the maintainer, 2026-11-16). */}
      <details open={key.state !== 'set'} className="mt-2">
        <summary className="inline-flex min-h-touch cursor-pointer items-center text-sm font-semibold text-accent">
          {t('تغییر کلید', 'Change the key')}
        </summary>
        <div className="mt-1 grid grid-cols-1 gap-4 md:grid-cols-2">
          <ConsoleForm
            action={setSocialKey}
            submit={
              key.state === 'not_set'
                ? t('ذخیره‌ی کلید', 'Save key')
                : t('جایگزینی کلید', 'Replace key')
            }
            className="flex flex-col gap-2 text-sm"
          >
            <label className="flex flex-col gap-1">
              <span className="text-muted">{t('کلید تازه', 'New key')}</span>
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
              submit={t('پاک کردن کلید', 'Delete key')}
              submitClassName={DANGER_BUTTON}
              className="flex flex-col gap-2 text-sm"
            >
              <label className="flex flex-col gap-1">
                <span className="text-muted">{t('دلیل پاک کردن', 'Reason for deleting')}</span>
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
  const t = useT();
  const link = linkIn(post.body);
  return (
    <span className="flex flex-wrap gap-3">
      {post.video !== null &&
        (post.video.file_deleted ? (
          <span className="text-xs text-muted">
            {t(
              'فایل این کلیپ سی روز پس از پایان کار پستش پاک شده است',
              'This clip’s file was deleted thirty days after its post was finished with',
            )}
          </span>
        ) : (
          <a
            href={videoSrc(base, post.video.id, 'video.mp4')}
            className="text-accent underline"
            target="_blank"
            rel="noreferrer"
          >
            {t('کلیپ', 'Clip')}
          </a>
        ))}
      {post.state === 'published' && (post.provider_url ?? null) !== null && (
        <a
          href={post.provider_url!}
          className="text-accent underline"
          target="_blank"
          rel="noreferrer"
        >
          {t('دیدن پست در', 'See the post on')}{' '}
          <Ltr>{post.network === 'x' ? 'X' : 'Instagram'}</Ltr>
        </a>
      )}
      {post.video === null && post.state === 'published' && (
        <a
          href={cardSrc(post.id)}
          className="text-accent underline"
          target="_blank"
          rel="noreferrer"
        >
          {t('کارت', 'Card')}
        </a>
      )}
      {link !== null && (
        <a href={link} className="text-accent underline" target="_blank" rel="noreferrer">
          {t('صفحه‌ی بازی', 'Match page')}
        </a>
      )}
    </span>
  );
}

const historyTime = (post: SocialConsolePost) =>
  post.published_at ?? post.decided_at ?? post.updated_at;

/** The history's filters: what went out, what a person turned down, what lapsed. A failed one is still in the queue. */
const HISTORY_SHOWS: { key: string; words: Words; states: readonly SocialPostState[] }[] = [
  { key: 'published', words: { fa: 'منتشرشده', en: 'Published' }, states: ['published'] },
  { key: 'rejected', words: { fa: 'ردشده', en: 'Rejected' }, states: ['rejected'] },
  {
    key: 'lapsed',
    words: { fa: 'منقضی یا جایگزین', en: 'Expired or superseded' },
    states: ['expired', 'superseded'],
  },
];

/** One line of the history: the same match, kind and outcome on the same day, each network's post in it. */
export function historyDays(
  history: readonly SocialConsolePost[],
  t: ConsoleT,
): { day: string; rows: SocialConsolePost[][] }[] {
  const days = new Map<string, Map<string, SocialConsolePost[]>>();
  for (const post of history) {
    const day = t.when(historyTime(post), false);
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
  const t = useT();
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
        {words} <span className="text-xs">{t.n(count)}</span>
      </a>
    </li>
  );
  return (
    <Card title={t('تاریخچه‌ی انتشار', 'Publishing history')}>
      <ul aria-label={t('پالایش تاریخچه', 'Filter the history')} className="flex flex-wrap gap-2">
        {chip(undefined, t('همه', 'All'), history.length)}
        {HISTORY_SHOWS.map((f) =>
          chip(f.key, t(f.words), history.filter((p) => f.states.includes(p.state)).length),
        )}
      </ul>
      {shown.length === 0 ? (
        <p className="mt-4 text-sm text-muted">
          {chosen === undefined
            ? t(
                'هنوز پستی منتشر، رد یا منقضی نشده است.',
                'No post has been published, rejected or expired yet.',
              )
            : t(
                `در تاریخچه‌ی اخیر پست «${chosen.words.fa}» نیست.`,
                `No “${chosen.words.en}” posts in the recent history.`,
              )}
        </p>
      ) : (
        <div className="mt-4 flex flex-col gap-5">
          {historyDays(shown, t).map(({ day, rows }) => (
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
                          {t(KIND_WORDS[first.kind])} ·{' '}
                          <Ltr>
                            {posts.map((p) => (p.network === 'x' ? 'X' : 'Instagram')).join(' + ')}
                          </Ltr>{' '}
                          · {t.when(historyTime(first))}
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
                        {t(STATE_WORDS[first.state])}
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
  const t = useT();
  return (
    <Card title={t('کارنامه‌ی شبکه‌های اجتماعی', 'Social media log')}>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">{t('هنوز کاری ثبت نشده.', 'No action recorded yet.')}</p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((row, i) => {
            const action = auditActionWords(row.action, t);
            return (
              <li
                key={`${row.at}-${i}`}
                className="grid grid-cols-1 gap-1 border-t border-default py-2 text-sm first:border-t-0 md:grid-cols-[10rem_8rem_1fr]"
              >
                <span className="text-muted">{t.when(row.at)}</span>
                <span>
                  {row.actor === 'automation' ? t('خودکار', 'Automatic') : <Ltr>{row.actor}</Ltr>}
                </span>
                <span className="min-w-0">
                  <span className="font-bold">
                    {action.known ? action.words : <Ltr>{row.action}</Ltr>}
                  </span>
                  {' · '}
                  <Reason text={row.reason} />
                  <span className="block text-xs text-caption">
                    {t('مقدار قبلی:', 'Previous value:')}{' '}
                    <Ltr className="break-all">{previousText(row.previous)}</Ltr>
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
  ['queue', { fa: 'صف تأیید', en: 'Approval queue' }],
  ['gen', { fa: 'تولید', en: 'Generation' }],
  ['use', { fa: 'مصرف منابع', en: 'Resource use' }],
  ['set', { fa: 'تنظیمات', en: 'Settings' }],
  ['log', { fa: 'تاریخچه و کارنامه', en: 'History and log' }],
] as const;
export type SocialTabKey = (typeof SOCIAL_TABS)[number][0];
export const socialTabOf = (value: string | undefined): SocialTabKey =>
  SOCIAL_TABS.find(([key]) => key === value)?.[0] ?? 'queue';

/** The address of a tab (and the usage range) under the console's base. */
const tabHref = (base: string, tab: SocialTabKey, range?: UsageRange): string =>
  `${base}/social?tab=${tab}${range === undefined || range === 1 ? '' : `&range=${range}`}`;

/** «تولید» in one word for the strip: what the two switches make now. */
export function generationWords(
  view: SocialConsoleView,
  t: ConsoleT,
): { words: string; stopped: boolean } {
  const g = view.generation;
  const clips = clipsRun(g);
  if (!g.clips_on && !g.cards_on) return { words: t('متوقف', 'Stopped'), stopped: true };
  if (clips && g.cards_on) return { words: t('کلیپ و کارت', 'Clips and cards'), stopped: false };
  if (g.cards_on) return { words: t('فقط کارت', 'Cards only'), stopped: false };
  return {
    words: clips
      ? t('فقط کلیپ', 'Clips only')
      : t('هیچ (کلیپ خاموش روی سرور)', 'None (clips off on the server)'),
    stopped: !clips,
  };
}

/**
 * The strip at the top of every tab (T-2147), one line of it since T-2214:
 * publishing with its kill switch -- the maintainer kept it here, never
 * behind a tab (2026-12-14) --, generation and today's slots.
 */
export function SummaryStrip({ view, base }: { view: SocialConsoleView; base: string }) {
  const t = useT();
  const gen = generationWords(view, t);
  const stopped = view.switch.stopped;
  return (
    <section
      aria-label={t('وضعیت ارسال', 'Sending status')}
      className={`flex flex-wrap items-center gap-x-6 gap-y-2 rounded-card border bg-surface px-4 py-2.5 text-sm ${stopped ? 'border-danger' : 'border-default'}`}
    >
      <p className="flex items-center gap-2 font-bold">
        <span
          aria-hidden="true"
          className={`inline-block size-2.5 rounded-pill ${stopped ? 'bg-danger' : 'bg-success'}`}
        />
        {t(
          <>ارسال خودکار: {stopped ? 'متوقف' : 'فعال'}</>,
          <>Automatic sending: {stopped ? 'stopped' : 'active'}</>,
        )}
      </p>
      <p className="text-muted">
        {t(
          <>
            تولید:{' '}
            <a
              href={tabHref(base, 'gen')}
              className={`underline underline-offset-4 ${gen.stopped ? 'font-bold text-danger' : 'text-fg'}`}
            >
              {gen.words}
            </a>
          </>,
          <>
            Generation:{' '}
            <a
              href={tabHref(base, 'gen')}
              className={`underline underline-offset-4 ${gen.stopped ? 'font-bold text-danger' : 'text-fg'}`}
            >
              {' '}
              {gen.words}{' '}
            </a>
          </>,
        )}
      </p>
      <dl
        aria-label={t('نوبت امروز (روز لندن)', 'Today’s slots (London day)')}
        className="flex flex-wrap items-center gap-x-5 gap-y-1"
      >
        {view.today.networks.map((n) => (
          <div key={n.network} className="flex items-center gap-2">
            <dt className="text-muted">
              <Ltr>{n.network === 'x' ? 'X' : 'Instagram'}</Ltr>
            </dt>
            <dd className="flex items-center gap-2">
              {t(
                <>
                  {t.n(n.used)} از {t.n(n.cap)}
                </>,
                <>
                  {t.n(n.used)} of {t.n(n.cap)}
                </>,
              )}
              <span className="hidden w-20 md:block">
                <Meter
                  n={n.used}
                  total={n.cap}
                  tone="bg-brand"
                  label={t(
                    `${t.n(n.used)} از ${t.n(n.cap)} نوبت امروز`,
                    `${t.n(n.used)} of ${plural(n.cap, 'slot')} used today`,
                  )}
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
  const t = useT();
  return (
    <nav
      aria-label={t('بخش‌های صفحه', 'Parts of the page')}
      className="overflow-x-auto border-b border-default"
    >
      <ul className="flex min-w-max gap-1">
        {SOCIAL_TABS.map(([key, words]) => (
          <li key={key}>
            <a
              href={tabHref(base, key)}
              aria-current={key === tab ? 'page' : undefined}
              className={`inline-flex min-h-touch items-center border-b-2 px-4 text-sm ${key === tab ? 'border-fg font-bold text-fg' : 'border-transparent text-muted'}`}
            >
              {t(words)}
              {key === 'queue' && waiting > 0 && (
                <span className="ms-1.5 rounded-pill bg-brand px-1.5 text-xs font-bold text-on-brand">
                  {t.n(waiting)}
                </span>
              )}
            </a>
          </li>
        ))}
        {/* A page of its own, with its own address and its own reading (T-2334). */}
        <li>
          <a
            href={`${base}/social/analytics`}
            className="inline-flex min-h-touch items-center border-b-2 border-transparent px-4 text-sm text-muted"
          >
            {t('بازخورد پست‌ها', 'How they were received')}
          </a>
        </li>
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
  const t = useT();
  const items: QueueItem[] = queueItems(view.queue);
  const stopped = view.switch.stopped;
  const waiting = items.filter((i) => i.posts.some((p) => p.state === 'pending_approval')).length;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <PageTitle>{t('شبکه‌های اجتماعی', 'Social media')}</PageTitle>
        <a
          href="#social-guide"
          className="inline-flex min-h-touch items-center text-sm text-accent underline underline-offset-4"
        >
          {t('راهنما', 'Guide')}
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
          <Card title={t('سطح خودکارسازی هر نوع', 'Automation level of each type')}>
            <p className="text-sm text-muted">
              {t(
                'هر نوع پس از ۱۴ پست پاک پشت‌سرهم (بی‌ویرایش، بی‌رد و بی‌خطای ارسال) آماده‌ی خودکار شدن می‌شود؛ خودکار کردن و برگرداندن فقط با مالک کنسول است. اگر Buffer دیر جواب بدهد، شمارش دست نمی‌خورد تا معلوم شود پست رفته است یا نه. پست حساس هرگز خودکار نمی‌رود. نوع‌های ویدیو هر کدام سطح و شمارش خودشان را دارند و کلیپی که فیلم‌نامه‌اش را مدل زبانی نوشته باشد هیچ‌وقت خودکار منتشر نمی‌شود.',
                'Each type is ready to go automatic after 14 clean posts in a row (no edit, no rejection and no sending error); only the console owner makes it automatic or sets it back. When Buffer answers late, the count waits until it is known whether the post went out. A sensitive post never goes out automatically. Each video type has its own level and count, and a clip whose script a language model wrote is never published automatically.',
              )}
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
