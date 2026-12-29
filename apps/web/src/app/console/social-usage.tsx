import type { ReactNode } from 'react';
import type { SocialLlmUse, SocialUsage, SocialUsageDay } from '@fmip/contracts';
import { LLM_LIST_PRICES } from '@fmip/contracts/console';
import { Badge, Card } from './ui';
import { useT } from '#console-t';
import { plural, type ConsoleT, type Words } from '@/lib/console-lang';

/**
 * «مصرف منابع» (T-2147 over T-2146's figures, D-522 point 5): what generating
 * and publishing used, from what the database records only. Every tile says
 * which kind of figure it is -- measured, zero by design, not measured (with
 * why), or measured from a day on -- so no tile looks populated when it is not
 * (CLAUDE.md rule 3). Server-rendered; the range is a link (`?tab=use&range=`).
 */

export const USAGE_RANGES = [1, 7, 30] as const;
export type UsageRange = (typeof USAGE_RANGES)[number];
export const usageRange = (value: string | undefined): UsageRange =>
  value === '7' ? 7 : value === '30' ? 30 : 1;

type FigureKind = 'measured' | 'zero' | 'not_measured' | 'from';
const KIND_WORDS: Record<FigureKind, Words> = {
  measured: { fa: 'اندازه‌گیری‌شده', en: 'Measured' },
  zero: { fa: 'صفر، طبق طراحی', en: 'Zero, by design' },
  not_measured: { fa: 'اندازه‌گیری نمی‌شود', en: 'Not measured' },
  from: { fa: 'از این پس اندازه‌گیری می‌شود', en: 'Measured from now on' },
};

const sum = (days: SocialUsageDay[], pick: (d: SocialUsageDay) => number): number =>
  days.reduce((n, d) => n + pick(d), 0);
/** A sum over the days that hold the figure; null when none does. */
const sumKnown = (days: SocialUsageDay[], pick: (d: SocialUsageDay) => number | null) => {
  const known = days.map(pick).filter((v): v is number => v !== null);
  return known.length === 0 ? null : known.reduce((n, v) => n + v, 0);
};
const maxKnown = (days: SocialUsageDay[], pick: (d: SocialUsageDay) => number | null) => {
  const known = days.map(pick).filter((v): v is number => v !== null);
  return known.length === 0 ? null : Math.max(...known);
};

/** Bytes in Persian: «۱۹٫۴ مگابایت». */
export const bytesWords = (bytes: number, t: ConsoleT): string =>
  bytes >= 1024 ** 3
    ? t(
        `${t.n(Math.round((bytes / 1024 ** 3) * 10) / 10)} گیگابایت`,
        `${t.n(Math.round((bytes / 1024 ** 3) * 10) / 10)} GB`,
      )
    : t(
        `${t.n(Math.round((bytes / 1024 ** 2) * 10) / 10)} مگابایت`,
        `${t.n(Math.round((bytes / 1024 ** 2) * 10) / 10)} MB`,
      );
/** A duration in Persian: seconds under two minutes, else minutes. */
export const msWords = (ms: number, t: ConsoleT): string =>
  ms < 120_000
    ? t(`${t.n(Math.round(ms / 100) / 10)} ثانیه`, `${t.n(Math.round(ms / 100) / 10)} s`)
    : t(`${t.n(Math.round(ms / 6_000) / 10)} دقیقه`, `${t.n(Math.round(ms / 6_000) / 10)} min`);

function Tile({
  label,
  value,
  sub,
  kind,
}: {
  label: ReactNode;
  value: ReactNode;
  sub: ReactNode;
  kind: FigureKind;
}) {
  const t = useT();
  const quiet = kind === 'not_measured' || kind === 'from';
  return (
    <div
      className={`flex flex-col gap-1 rounded-tile p-3 ${quiet ? 'border border-dashed border-default' : 'bg-surface-raised'}`}
    >
      <div className="text-xs text-muted">{label}</div>
      <div className={`font-bold ${quiet ? 'text-base text-muted' : 'text-xl'}`}>{value}</div>
      <p className="text-xs text-muted">{sub}</p>
      <div>
        <Badge
          tone={kind === 'measured' || kind === 'zero' ? undefined : 'border-warning text-warning'}
        >
          {t(KIND_WORDS[kind])}
        </Badge>
      </div>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="text-sm font-bold">{title}</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </section>
  );
}

/** Seven days of one figure as bars, oldest at the inline start; «—» for a day not recorded. */
export function DayBars({
  title,
  unit,
  days,
  value,
}: {
  title: string;
  unit: string;
  days: SocialUsageDay[];
  value: (d: SocialUsageDay) => number | null;
}) {
  const t = useT();
  const week = days.slice(0, 7).reverse();
  const values = week.map(value);
  const top = Math.max(1, ...values.filter((v): v is number => v !== null));
  const label = week
    .map(
      (d, i) =>
        `${t.when(d.day, false)}: ${values[i] === null ? t('ثبت نشده', 'Not recorded') : t.n(values[i]!)}`,
    )
    .join(t('، ', ', '));
  return (
    <figure className="flex min-w-0 flex-col gap-2">
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-bold">{title}</span>
        <span className="text-xs text-muted">{unit}</span>
      </figcaption>
      <div
        role="img"
        aria-label={t(`${title}، ${label}`, `${title}, ${label}`)}
        className="flex h-28 items-end gap-2"
      >
        {week.map((d, i) => {
          const v = values[i]!;
          return (
            <div key={d.day} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
              <span className="text-xs text-muted">{v === null ? '—' : t.n(v)}</span>
              {v !== null && v > 0 && (
                <span
                  className="w-full rounded-t-control bg-brand"
                  style={{ blockSize: `${Math.max(2, Math.round((v / top) * 80))}px` }}
                />
              )}
            </div>
          );
        })}
      </div>
      <div className="flex gap-2" aria-hidden="true">
        {week.map((d) => (
          <span key={d.day} className="flex-1 text-center text-xs text-caption">
            {t.when(d.day, false).replace(/ \d{4}$/, '')}
          </span>
        ))}
      </div>
    </figure>
  );
}

export function UsagePanel({
  usage,
  range,
  rangeHref,
}: {
  usage: SocialUsage;
  range: UsageRange;
  rangeHref: (range: UsageRange) => string;
}) {
  const t = useT();
  const days = usage.days.slice(0, range);
  const clips = sum(days, (d) => d.clips.rendered + d.clips.discarded + d.clips.failed);
  const measured = sum(days, (d) => d.clips.measured);
  const renderMs = sumKnown(days, (d) => d.render_ms);
  const cpuMs = sumKnown(days, (d) => d.cpu_ms);
  const peak = maxKnown(days, (d) => d.peak_memory_bytes);
  const calls = {
    published: sum(days, (d) => d.publish_calls.published),
    refused: sum(days, (d) => d.publish_calls.refused),
    unanswered: sum(days, (d) => d.publish_calls.unanswered),
  };
  const notYet = usage.measured_since === null;
  const costKind: FigureKind = measured > 0 ? 'measured' : notYet ? 'from' : 'measured';
  const costSub = (what: string) =>
    measured > 0
      ? t(
          `${what} ${t.n(measured)} کلیپ اندازه‌گیری‌شده از ${t.n(clips)} کلیپ این بازه.`,
          `${what} ${plural(measured, 'measured clip')} of ${plural(clips, 'clip')} in this range.`,
        )
      : notYet
        ? t(
            'از نخستین کلیپی که پس از این به‌روزرسانی ساخته شود اندازه‌گیری می‌شود.',
            'Measured from the first clip made after this update.',
          )
        : t('در این بازه کلیپ اندازه‌گیری‌شده‌ای نیست.', 'No measured clip in this range.');
  const rangeWords: Record<UsageRange, string> = {
    1: t('امروز', 'Today'),
    7: t('۷ روز', '7 days'),
    30: t('۳۰ روز', '30 days'),
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav
          aria-label={t('بازه', 'Range')}
          className="flex gap-1 rounded-control border border-default p-1"
        >
          {USAGE_RANGES.map((r) => (
            <a
              key={r}
              href={rangeHref(r)}
              aria-current={r === range ? 'true' : undefined}
              className={`min-h-touch rounded-control px-3 py-2 text-sm ${r === range ? 'bg-surface-raised font-bold' : 'text-muted'}`}
            >
              {rangeWords[r]}
            </a>
          ))}
        </nav>
        <span className="text-xs text-caption">
          {t(
            'روزها به وقت لندن‌اند؛ فقط آنچه ثبت می‌شود.',
            'Days are in London time; only what is recorded.',
          )}
        </span>
      </div>
      <Card>
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <DayBars
            title={t('کلیپ‌های ساخته‌شده در روز', 'Clips made per day')}
            unit={t('کلیپ', 'clips')}
            days={usage.days}
            value={(d) => d.clips.rendered + d.clips.discarded + d.clips.failed}
          />
          <DayBars
            title={t('زمان ساخت کلیپ‌ها در روز', 'Clip render time per day')}
            unit={t('ثانیه', 'seconds')}
            days={usage.days}
            value={(d) => (d.render_ms === null ? null : Math.round(d.render_ms / 1000))}
          />
        </div>
        <p className="mt-2 text-xs text-caption">
          {t(
            '«—» یعنی آن روز اندازه‌گیری نشده، نه صفر.',
            '“—” means that day was not measured, not zero.',
          )}
        </p>
      </Card>
      <Group title={t('ویدیو', 'Video')}>
        <Tile
          label={t('کلیپ‌های ساخته‌شده', 'Clips made')}
          value={t.n(clips)}
          sub={t(
            `${t.n(sum(days, (d) => d.clips.rendered))} نگه‌داشته، ${t.n(sum(days, (d) => d.clips.discarded))} دورریخته، ${t.n(sum(days, (d) => d.clips.failed))} ناموفق`,
            `${t.n(sum(days, (d) => d.clips.rendered))} kept, ${t.n(sum(days, (d) => d.clips.discarded))} discarded, ${t.n(sum(days, (d) => d.clips.failed))} failed`,
          )}
          kind="measured"
        />
        <Tile
          label={t('زمان ساخت', 'Render time')}
          value={renderMs === null ? '—' : msWords(renderMs, t)}
          sub={costSub(t('جمع', 'Total over'))}
          kind={costKind}
        />
        <Tile
          label={t('زمان پردازنده', 'CPU time')}
          value={cpuMs === null ? '—' : msWords(cpuMs, t)}
          sub={costSub(
            t(
              'جمع پردازنده‌ی کانتینر ساخت (همراه مرورگر) برای',
              'Render container CPU total (browser included) over',
            ),
          )}
          kind={costKind}
        />
        <Tile
          label={t('بیشترین حافظه', 'Peak memory')}
          value={peak === null ? '—' : bytesWords(peak, t)}
          sub={costSub(
            t('بیشینه‌ی حافظه‌ی کانتینر ساخت در', 'Highest render container memory across'),
          )}
          kind={costKind}
        />
        <Tile
          label={t('فضای دیسک کلیپ‌ها', 'Clip disk space')}
          value={bytesWords(usage.disk.bytes, t)}
          sub={t(
            `${t.n(usage.disk.files)} فایل کلیپ روی سرور (اکنون؛ پوسترها شمرده نشده‌اند).`,
            `${plural(usage.disk.files, 'clip file')} on the server (now; posters not counted).`,
          )}
          kind="measured"
        />
      </Group>
      <Group title={t('پست و انتشار', 'Posts and publishing')}>
        <Tile
          label={t('پیش‌نویس‌های ساخته‌شده', 'Drafts made')}
          value={t.n(sum(days, (d) => d.posts.card + d.posts.clip))}
          sub={t(
            `${t.n(sum(days, (d) => d.posts.card))} کارتی، ${t.n(sum(days, (d) => d.posts.clip))} ویدیویی`,
            `${t.n(sum(days, (d) => d.posts.card))} card, ${t.n(sum(days, (d) => d.posts.clip))} video`,
          )}
          kind="measured"
        />
        <Tile
          label={t('فراخوانی‌های Buffer', 'Buffer calls')}
          value={t.n(calls.published + calls.refused + calls.unanswered)}
          sub={t(
            `${t.n(calls.published)} منتشر شد، ${t.n(calls.refused)} رد شد، ${t.n(calls.unanswered)} بی‌پاسخ. فقط فراخوانی ساخت پست؛ خواندن کانال‌ها شمرده نمی‌شود.`,
            `${t.n(calls.published)} published, ${t.n(calls.refused)} refused, ${t.n(calls.unanswered)} unanswered. Only post creation calls; reading the channels is not counted.`,
          )}
          kind="measured"
        />
        <Tile
          label={t('تصویرهای کارت کشیده‌شده', 'Card images drawn')}
          value="—"
          sub={t(
            'هر بار که کنسول یا Buffer کارت را بخواهد کشیده می‌شود و این شمار ثبت نمی‌شود.',
            'A card is drawn each time the console or Buffer asks for it, and this count is not recorded.',
          )}
          kind="not_measured"
        />
        <Tile
          label={t('حجم فایل‌های فرستاده‌شده', 'Volume of files sent')}
          value="—"
          sub={
            <>
              {t(
                <>
                  کارت‌ها و کلیپ‌ها از راه <bdi dir="ltr">Cloudflare</bdi> فرستاده می‌شوند و این حجم
                  در سایت ثبت نمی‌شود.
                </>,
                <>
                  Cards and clips are sent through <bdi dir="ltr">Cloudflare</bdi>, and this volume
                  is not recorded on the site.
                </>,
              )}
            </>
          }
          kind="not_measured"
        />
      </Group>
      <LlmGroup usage={usage} range={range} />
    </div>
  );
}

/** Each purpose's Persian name (T-2150). */
export const LLM_PURPOSE_WORDS: Record<string, Words> = {
  ask: { fa: 'پرسش و پاسخ', en: 'Questions and answers' },
  briefing: { fa: 'بریفینگ', en: 'Briefing' },
  moderation: { fa: 'کمک به نظارت', en: 'Moderation help' },
  summary: { fa: 'خلاصه‌ها', en: 'Summaries' },
  social_script: { fa: 'متن کلیپ‌ها', en: 'Clip texts' },
  crew: { fa: 'نوشته‌های ربات‌های کاربر', en: 'Texts of the robot members' },
  other: { fa: 'دیگر', en: 'Other' },
};

/** The tokens of a range, summed per purpose and model. */
export function llmTotals(usage: SocialUsage, range: UsageRange): SocialLlmUse[] {
  const totals = new Map<string, SocialLlmUse>();
  for (const day of (usage.llm?.days ?? []).slice(0, range)) {
    for (const u of day.purposes) {
      const key = `${u.purpose}|${u.model}`;
      const t = totals.get(key) ?? { ...u, calls: 0, failed: 0, input_tokens: 0, output_tokens: 0 };
      t.calls += u.calls;
      t.failed += u.failed;
      t.input_tokens += u.input_tokens;
      t.output_tokens += u.output_tokens;
      totals.set(key, t);
    }
  }
  return [...totals.values()].sort(
    (a, b) => b.input_tokens + b.output_tokens - (a.input_tokens + a.output_tokens),
  );
}

/** USD at the models' list prices; null when a model used has no known price. */
export function llmCost(uses: SocialLlmUse[]): number | null {
  let cost = 0;
  for (const u of uses) {
    const price = LLM_LIST_PRICES[u.model];
    if (price === undefined) return null;
    cost += (u.input_tokens * price.input + u.output_tokens * price.output) / 1_000_000;
  }
  return cost;
}

const tokens = (u: SocialLlmUse[]) => u.reduce((n, x) => n + x.input_tokens + x.output_tokens, 0);

/** The language model's tiles (T-2150): what posts used, what the site used, an estimate, and what is not seen. */
function LlmGroup({ usage, range }: { usage: SocialUsage; range: UsageRange }) {
  const t = useT();
  const recorded = usage.llm !== undefined && usage.llm.since !== null;
  const all = llmTotals(usage, range);
  const posts = all.filter((u) => u.purpose === 'social_script');
  const cost = llmCost(all);
  const notYet = t(
    'از این به‌روزرسانی به بعد هر فراخوانی ثبت می‌شود؛ پیش از آن ثبت نشده است.',
    'Every call is recorded from this update on; before it, none was.',
  );
  return (
    <Group title={t('داده و مدل زبانی', 'Data and language model')}>
      <Tile
        label={t('درخواست به ارائه‌دهنده‌ی داده', 'Requests to the data provider')}
        value={t.n(0)}
        sub={t(
          'ساخت پست فقط از پایگاه‌داده‌ی خود سایت می‌خواند.',
          'Making posts reads only from the site’s own database.',
        )}
        kind="zero"
      />
      <Tile
        label={t('توکن مدل زبانی برای ساخت پست', 'Language model tokens for making posts')}
        value={recorded ? t.n(tokens(posts)) : '—'}
        sub={
          !recorded
            ? notYet
            : posts.length === 0
              ? t(
                  'کارت‌ها و کلیپ‌ها را کد می‌کشد و متن‌ها از قالب ثابت است؛ مدل زبانی فقط وقتی متن کلیپ را بنویسد که آن را روشن کرده باشید.',
                  'Cards and clips are drawn by code and the texts come from a fixed template; a language model writes clip text only if you have turned that on.',
                )
              : t(
                  `${t.n(posts.reduce((n, u) => n + u.calls, 0))} فراخوانی برای متن کلیپ‌ها.`,
                  `${plural(
                    posts.reduce((n, u) => n + u.calls, 0),
                    'call',
                  )} for clip texts.`,
                )
        }
        kind={recorded ? (posts.length === 0 ? 'zero' : 'measured') : 'from'}
      />
      <Tile
        label={t('توکن مدل زبانی کل سایت', 'Language model tokens, whole site')}
        value={recorded ? t.n(tokens(all)) : '—'}
        sub={
          !recorded ? (
            notYet
          ) : all.length === 0 ? (
            t('در این بازه فراخوانی‌ای نبوده است.', 'There were no calls in this range.')
          ) : (
            <>
              {all.map((u) => (
                <span key={`${u.purpose}${u.model}`} className="block">
                  {t(
                    <>
                      {t.or(LLM_PURPOSE_WORDS[u.purpose], u.purpose)}: {t.n(u.input_tokens)} ورودی و{' '}
                      {t.n(u.output_tokens)} خروجی در {t.n(u.calls)} فراخوانی
                      {u.failed > 0 ? `، ${t.n(u.failed)} ناموفق` : ''} (
                      <bdi dir="ltr">{u.model}</bdi>)
                    </>,
                    <>
                      {t.or(LLM_PURPOSE_WORDS[u.purpose], u.purpose)}: {t.n(u.input_tokens)} input
                      and {t.n(u.output_tokens)} output in {plural(u.calls, 'call')}
                      {u.failed > 0 ? `, ${t.n(u.failed)} failed` : ''} (
                      <bdi dir="ltr">{u.model}</bdi>)
                    </>,
                  )}
                </span>
              ))}
            </>
          )
        }
        kind={recorded ? 'measured' : 'from'}
      />
      <Tile
        label={t('هزینه‌ی تخمینی، اگر پولی بود', 'Estimated cost, if it were paid')}
        value={
          !recorded || cost === null ? (
            '—'
          ) : (
            <bdi dir="ltr">{`$${cost.toFixed(cost < 1 ? 4 : 2)}`}</bdi>
          )
        }
        sub={
          cost === null && recorded ? (
            t(
              'قیمت فهرستی مدلی که به کار رفته را نداریم.',
              'We do not have the list price of the model used.',
            )
          ) : (
            <>
              {t(
                <>
                  از قیمت فهرستی <bdi dir="ltr">Mistral</bdi> (۰٫۲ دلار برای هر میلیون توکن ورودی یا
                  خروجی، ۲۴ آذر ۱۴۰۵)؛ تخمین است، صورت‌حساب نیست.
                </>,
                <>
                  At <bdi dir="ltr">Mistral</bdi>’s list price ($0.2 per million input or output
                  tokens, 15 December 2026); an estimate, not a bill.
                </>,
              )}
            </>
          )
        }
        kind={recorded && cost !== null ? 'measured' : 'from'}
      />
      <Tile
        label={
          <>
            {t(
              <>
                نشست‌های <bdi dir="ltr">Claude</bdi> روی رایانه
              </>,
              <>
                <bdi dir="ltr">Claude</bdi> sessions on the computer
              </>,
            )}
          </>
        }
        value="—"
        sub={
          <>
            {t(
              <>
                عامل‌های <bdi dir="ltr">Claude</bdi> (مثل عامل شبکه‌های اجتماعی) روی رایانه‌ی شما
                کار می‌کنند و مصرفشان در حساب <bdi dir="ltr">Claude</bdi> شماست؛ سرور آن را
                نمی‌بیند.
              </>,
              <>
                <bdi dir="ltr">Claude</bdi> agents (such as the social media agent) run on your
                computer and their use is on your <bdi dir="ltr">Claude</bdi> account; the server
                does not see it.
              </>,
            )}
          </>
        }
        kind="not_measured"
      />
    </Group>
  );
}
