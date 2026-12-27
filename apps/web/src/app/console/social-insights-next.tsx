import type { ReactNode } from 'react';
import type { SocialInsightsView, SocialNotReadyReason, SocialSuggestion } from '@fmip/contracts';
import { SOCIAL_SUGGEST_FROM } from '@fmip/contracts/console';
import { useT } from '#console-t';
import { plural, type ConsoleT, type Words } from '@/lib/console-lang';
import { ConsoleLink } from './console-link';
import { Own } from './own';
import {
  COMPARE_WORDS,
  GROUP_WORDS,
  NETWORK_NAME,
  REFUSAL_WORDS,
  minutesWords,
  ratioWords,
  tangleList,
} from './social-insights-words';
import { Ltr } from './social-parts';
import { Card } from './ui';

/**
 * What to try next (T-2334, D-601): each line one thing a person can do, with
 * the numbers it rests on and where it is done. Nothing here is done by
 * itself; with nothing to say the card says why.
 */

/** What is wrong with a network's channel, in a few words; the social page says what to do. */
const CHANNEL_WORDS: Partial<Record<SocialNotReadyReason, Words>> = {
  channel_none: { fa: 'در Buffer وصل نیست', en: 'is not connected in Buffer' },
  channel_many: {
    fa: 'در Buffer بیش از یک کانال دارد',
    en: 'has more than one channel in Buffer',
  },
  channel_paused: { fa: 'در Buffer متوقف شده', en: 'is paused in Buffer' },
};

interface Line {
  key: string;
  title: ReactNode;
  why: ReactNode;
  /** Where it is done, on the console. */
  go: { href: string; words: string } | null;
}

/** `held`: whether we have counts from before, however old. */
function lineOf(s: SocialSuggestion, t: ConsoleT, held: boolean): Line {
  const queue = { href: '/social', words: t('صف تأیید', 'Approval queue') };
  const settings = { href: '/social?tab=set', words: t('تنظیمات', 'Settings') };
  const net = 'network' in s ? <Ltr>{NETWORK_NAME[s.network]}</Ltr> : null;
  const group = (key: keyof typeof GROUP_WORDS) => t(GROUP_WORDS[key]);
  switch (s.kind) {
    case 'turn_on':
      return {
        key: s.kind,
        title: t('خواندن آمار پست‌ها را روشن کنید', 'Turn on the reading of the posts’ counts'),
        why: held
          ? t(
              'خواندن خاموش است و عددهای صفحه دیگر نو نمی‌شوند؛ پست‌های تازه هم عددی نمی‌گیرند.',
              'Reading is off: the numbers here no longer change, and new posts get none.',
            )
          : t(
              'تا روشن نشود نمی‌دانیم چند نفر پست‌ها را دیده‌اند. سرور روزی یکی‌دو بار از Buffer می‌پرسد.',
              'Until then we do not know how many saw the posts. The server asks Buffer once or twice a day.',
            ),
        go: { href: '#reading', words: t('روشن کردن', 'Turn it on') },
      };
    case 'conclude':
      return {
        key: `${s.kind}:${s.experiment}`,
        title: t(
          <>
            نتیجه‌ی آزمایش «<Own>{s.title}</Own>» را بنویسید
          </>,
          <>
            Write down what the experiment “<Own>{s.title}</Own>” showed
          </>,
        ),
        why: t(
          'روزهایش تمام شده و همه‌ی پست‌هایش به هفت روز رسیده‌اند. تا نتیجه نوشته نشود آزمایش بعدی این شبکه شروع نمی‌شود.',
          'Its days are over and all its posts are seven days old. The network’s next experiment can start once this is written.',
        ),
        go: { href: '#experiments', words: t('آزمایش‌ها', 'Experiments') },
      };
    case 'reading_refused':
      return {
        key: s.kind,
        title: t('خواندن آمار را راه بیندازید', 'Get the reading of counts going again'),
        why: (
          <>
            {t(REFUSAL_WORDS[s.refusal])}{' '}
            {t(`از ${t.when(s.since)} چنین است.`, `This has been so since ${t.when(s.since)}.`)}
          </>
        ),
        go:
          s.refusal === 'paused' || s.refusal === 'unreachable' || s.refusal === 'refused'
            ? null
            : settings,
      };
    case 'no_counts':
      return {
        key: s.kind,
        title: t('اجازه‌ی کلید Buffer را بررسی کنید', 'Check what the Buffer key is allowed to do'),
        why: t(
          `${t.n(s.posts)} پست بیش از دو روز دارند و Buffer برای هیچ‌کدام آماری نداده است؛ شاید کلید اجازه‌ی خواندن آمار را ندارد.`,
          `${plural(s.posts, 'post')} over two days old, and Buffer gave no counts for any; the key may not be allowed to read them.`,
        ),
        go: settings,
      };
    case 'connect': {
      const fault = CHANNEL_WORDS[s.reason] ?? {
        fa: 'اکنون پستی نمی‌پذیرد',
        en: 'takes no posts now',
      };
      return {
        key: `${s.kind}:${s.network}`,
        title: t(<>{net} را دوباره وصل کنید</>, <>Reconnect {net}</>),
        why: t(
          <>
            {net} از {t.when(s.since, false)} {fault.fa}
            {s.waiting > 0 && ` و ${t.n(s.waiting)} پست تأییدشده منتظر آن است`}.
          </>,
          <>
            {net} {fault.en} (since {t.when(s.since, false)})
            {s.waiting > 0 && `; ${plural(s.waiting, 'approved post')} waiting for it`}.
          </>,
        ),
        go: { href: '/social', words: t('شبکه‌های اجتماعی', 'Social media') },
      };
    }
    case 'too_many':
      return {
        key: `${s.kind}:${s.network}`,
        title: t(
          <>برای {net} دیگر پستی تأیید نکنید، یا انتخاب کنید کدام برود</>,
          <>Approve no more for {net}, or choose which ones go</>,
        ),
        why: t(
          `${t.n(s.waiting)} پست تأییدشده منتظرند و پیش از پایان اعتبارشان فقط برای ${t.n(s.room)} تا نوبت هست.`,
          `${plural(s.waiting, 'approved post')} waiting, and there is room for only ${t.n(s.room)} before they expire.`,
        ),
        go: queue,
      };
    case 'approve_sooner':
      return {
        key: s.kind,
        title: t('پست‌ها را زودتر تأیید کنید', 'Approve the posts sooner'),
        why: t(
          `${t.n(s.lost)} از ${t.n(s.approved)} پست تأییدشده وقتی تأیید شدند که دیگر نوبتی نمانده بود.${s.wait_minutes === null ? '' : ` فاصله‌ی معمول از پیش‌نویس تا تأیید ${minutesWords(s.wait_minutes, t)} است.`}`,
          `${t.n(s.lost)} of ${plural(s.approved, 'approved post')} were approved when no slot was left.${s.wait_minutes === null ? '' : ` The usual time from draft to approval is ${minutesWords(s.wait_minutes, t)}.`}`,
        ),
        go: queue,
      };
    case 'choose_fewer':
      return {
        key: `${s.kind}:${s.network}`,
        title: t(
          <>برای {net} کمتر و گزیده‌تر تأیید کنید</>,
          <>Approve fewer, better ones for {net}</>,
        ),
        why: t(
          `${t.n(s.lost)} از ${t.n(s.approved)} پست تأییدشده نرفتند، چون نوبت‌ها یا سقف روز به پست‌های دیگر رسید.`,
          `${t.n(s.lost)} of ${plural(s.approved, 'approved post')} did not go out: other posts took the slots or the day’s limit.`,
        ),
        go: queue,
      };
    case 'more_of': {
      const ratio = ratioWords(s.ratio, t);
      return {
        key: `${s.kind}:${s.network}:${s.by}`,
        title: t(
          <>
            در {net} بیشتر سراغ «{group(s.group)}» بروید
          </>,
          <>
            On {net}, do more of “{group(s.group)}”
          </>,
        ),
        why: t(
          `از «${group(s.over)}» بیشتر دیده شده: ${ratio === null ? '' : `میانه‌اش ${ratio} است و `}در ${t.percent(Math.round(s.wins * 100))} از جفت‌ها جلوتر. بر پایه‌ی ${t.n(s.posts[0])} و ${t.n(s.posts[1])} پست.`,
          `Seen more than “${group(s.over)}”: ${ratio === null ? '' : `its middle is ${ratio} as high, and it is `}ahead in ${t.percent(Math.round(s.wins * 100))} of pairs. From ${t.n(s.posts[0])} and ${t.n(s.posts[1])} posts.`,
        ),
        go: { href: '#compare', words: t('مقایسه‌ها', 'Comparisons') },
      };
    }
    case 'untangle':
      return {
        key: `${s.kind}:${s.network}:${s.by}`,
        title: t(
          <>
            در {net} روشن کنید چرا «{group(s.group)}» جلوتر است
          </>,
          <>
            On {net}, find out why “{group(s.group)}” is ahead
          </>,
        ),
        why: t(
          `از «${group(s.over)}» بیشتر دیده شده، ولی این دو در ${tangleList(s.with, t)} هم فرق دارند. چند پست بسازید که فقط در یکی فرق کنند.`,
          `Seen more than “${group(s.over)}”, but the two also differ in ${tangleList(s.with, t)}. Publish some that differ in one thing only.`,
        ),
        go: { href: '#compare', words: t('مقایسه‌ها', 'Comparisons') },
      };
    case 'keep_collecting':
      return {
        key: `${s.kind}:${s.network}`,
        title: t(
          <>برای نخستین نتیجه در {net} کمی صبر کنید</>,
          <>Wait a little for the first answer on {net}</>,
        ),
        why: t(
          `نزدیک‌ترین پرسش «${t(COMPARE_WORDS[s.by])}» است: ${t.n(s.have)} از ${t.n(s.need)} پست لازم در گروه کوچک‌تر جمع شده است.`,
          `The nearest question is “${t(COMPARE_WORDS[s.by])}”: ${t.n(s.have)} of the ${t.n(s.need)} posts needed in its smaller group.`,
        ),
        go: { href: '#compare', words: t('مقایسه‌ها', 'Comparisons') },
      };
  }
}

/** A link to another page of the console, or to a part of this one. */
function Go({ href, words }: { href: string; words: string }) {
  const look =
    'inline-flex min-h-touch w-fit items-center text-sm text-accent underline underline-offset-4';
  return href.startsWith('#') ? (
    <a href={href} className={look}>
      {words}
    </a>
  ) : (
    <ConsoleLink href={href} className={look}>
      {words}
    </ConsoleLink>
  );
}

export function NextSteps({ view }: { view: SocialInsightsView }) {
  const t = useT();
  const lines = view.suggestions.map((s) => lineOf(s, t, view.reading.newest_as_of !== null));
  return (
    <Card title={t('قدم بعدی', 'What to try next')}>
      {lines.length === 0 ? (
        <p className="text-sm text-muted">
          {t(
            `اکنون چیزی برای پیشنهاد نیست. «بیشتر سراغ این بروید» فقط وقتی می‌آید که از هر گروه دست‌کم ${t.n(SOCIAL_SUGGEST_FROM)} پست هفت‌روزه باشد و فرقشان روشن باشد.`,
            `Nothing to suggest now. “Do more of this” comes only when each group has at least ${t.n(SOCIAL_SUGGEST_FROM)} posts seven days old and a clear difference.`,
          )}
        </p>
      ) : (
        <ol className="flex flex-col divide-y divide-default">
          {lines.map((line, i) => (
            <li key={line.key} className="flex gap-3 py-3 first:pt-0 last:pb-0">
              <span
                aria-hidden="true"
                className="flex size-6 shrink-0 items-center justify-center rounded-pill bg-surface-raised text-xs font-bold"
              >
                {t.n(i + 1)}
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <h3 className="text-sm font-bold">{line.title}</h3>
                <p className="max-w-measure text-sm text-muted">{line.why}</p>
                {line.go !== null && <Go {...line.go} />}
              </div>
            </li>
          ))}
        </ol>
      )}
      <p className="mt-3 text-xs text-caption">
        {t(
          'این‌ها فقط پیشنهادند؛ سرور هیچ‌کدام را خودش انجام نمی‌دهد.',
          'These are suggestions only; the server does none of them by itself.',
        )}
      </p>
    </Card>
  );
}
