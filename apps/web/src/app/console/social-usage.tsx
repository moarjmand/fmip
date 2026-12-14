import type { ReactNode } from 'react';
import type { SocialUsage, SocialUsageDay } from '@fmip/contracts';
import { Badge, Card, fa, when } from './ui';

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
const KIND_WORDS: Record<FigureKind, string> = {
  measured: 'اندازه‌گیری‌شده',
  zero: 'صفر، طبق طراحی',
  not_measured: 'اندازه‌گیری نمی‌شود',
  from: 'از این پس اندازه‌گیری می‌شود',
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
export const bytesWords = (bytes: number): string =>
  bytes >= 1024 ** 3
    ? `${fa(Math.round((bytes / 1024 ** 3) * 10) / 10)} گیگابایت`
    : `${fa(Math.round((bytes / 1024 ** 2) * 10) / 10)} مگابایت`;
/** A duration in Persian: seconds under two minutes, else minutes. */
export const msWords = (ms: number): string =>
  ms < 120_000
    ? `${fa(Math.round(ms / 100) / 10)} ثانیه`
    : `${fa(Math.round(ms / 6_000) / 10)} دقیقه`;

function Tile({
  label,
  value,
  sub,
  kind,
}: {
  label: string;
  value: ReactNode;
  sub: ReactNode;
  kind: FigureKind;
}) {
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
          {KIND_WORDS[kind]}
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
  const week = days.slice(0, 7).reverse();
  const values = week.map(value);
  const top = Math.max(1, ...values.filter((v): v is number => v !== null));
  const label = week
    .map((d, i) => `${when(d.day, false)}: ${values[i] === null ? 'ثبت نشده' : fa(values[i]!)}`)
    .join('، ');
  return (
    <figure className="flex min-w-0 flex-col gap-2">
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-bold">{title}</span>
        <span className="text-xs text-muted">{unit}</span>
      </figcaption>
      <div role="img" aria-label={`${title}، ${label}`} className="flex h-28 items-end gap-2">
        {week.map((d, i) => {
          const v = values[i]!;
          return (
            <div key={d.day} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
              <span className="text-xs text-muted">{v === null ? '—' : fa(v)}</span>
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
            {when(d.day, false).replace(/ \d{4}$/, '')}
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
      ? `${what} ${fa(measured)} کلیپ اندازه‌گیری‌شده از ${fa(clips)} کلیپ این بازه.`
      : notYet
        ? 'از نخستین کلیپی که پس از این به‌روزرسانی ساخته شود اندازه‌گیری می‌شود.'
        : 'در این بازه کلیپ اندازه‌گیری‌شده‌ای نیست.';
  const rangeWords: Record<UsageRange, string> = { 1: 'امروز', 7: '۷ روز', 30: '۳۰ روز' };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav aria-label="بازه" className="flex gap-1 rounded-control border border-default p-1">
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
        <span className="text-xs text-caption">روزها به وقت لندن‌اند؛ فقط آنچه ثبت می‌شود.</span>
      </div>
      <Card>
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <DayBars
            title="کلیپ‌های ساخته‌شده در روز"
            unit="کلیپ"
            days={usage.days}
            value={(d) => d.clips.rendered + d.clips.discarded + d.clips.failed}
          />
          <DayBars
            title="زمان ساخت کلیپ‌ها در روز"
            unit="ثانیه"
            days={usage.days}
            value={(d) => (d.render_ms === null ? null : Math.round(d.render_ms / 1000))}
          />
        </div>
        <p className="mt-2 text-xs text-caption">«—» یعنی آن روز اندازه‌گیری نشده، نه صفر.</p>
      </Card>
      <Group title="ویدیو">
        <Tile
          label="کلیپ‌های ساخته‌شده"
          value={fa(clips)}
          sub={`${fa(sum(days, (d) => d.clips.rendered))} نگه‌داشته، ${fa(sum(days, (d) => d.clips.discarded))} دورریخته، ${fa(sum(days, (d) => d.clips.failed))} ناموفق`}
          kind="measured"
        />
        <Tile
          label="زمان ساخت"
          value={renderMs === null ? '—' : msWords(renderMs)}
          sub={costSub('جمع')}
          kind={costKind}
        />
        <Tile
          label="زمان پردازنده"
          value={cpuMs === null ? '—' : msWords(cpuMs)}
          sub={costSub('جمع پردازنده‌ی کانتینر ساخت (همراه مرورگر) برای')}
          kind={costKind}
        />
        <Tile
          label="بیشترین حافظه"
          value={peak === null ? '—' : bytesWords(peak)}
          sub={costSub('بیشینه‌ی حافظه‌ی کانتینر ساخت در')}
          kind={costKind}
        />
        <Tile
          label="فضای دیسک کلیپ‌ها"
          value={bytesWords(usage.disk.bytes)}
          sub={`${fa(usage.disk.files)} فایل کلیپ روی سرور (اکنون؛ پوسترها شمرده نشده‌اند).`}
          kind="measured"
        />
      </Group>
      <Group title="پست و انتشار">
        <Tile
          label="پیش‌نویس‌های ساخته‌شده"
          value={fa(sum(days, (d) => d.posts.card + d.posts.clip))}
          sub={`${fa(sum(days, (d) => d.posts.card))} کارتی، ${fa(sum(days, (d) => d.posts.clip))} ویدیویی`}
          kind="measured"
        />
        <Tile
          label="فراخوانی‌های Buffer"
          value={fa(calls.published + calls.refused + calls.unanswered)}
          sub={`${fa(calls.published)} منتشر شد، ${fa(calls.refused)} رد شد، ${fa(calls.unanswered)} بی‌پاسخ. فقط فراخوانی ساخت پست؛ خواندن کانال‌ها شمرده نمی‌شود.`}
          kind="measured"
        />
        <Tile
          label="تصویرهای کارت کشیده‌شده"
          value="—"
          sub="هر بار که کنسول یا Buffer کارت را بخواهد کشیده می‌شود و این شمار ثبت نمی‌شود."
          kind="not_measured"
        />
        <Tile
          label="حجم فایل‌های فرستاده‌شده"
          value="—"
          sub={
            <>
              کارت‌ها و کلیپ‌ها از راه <bdi dir="ltr">Cloudflare</bdi> فرستاده می‌شوند و این حجم در
              سایت ثبت نمی‌شود.
            </>
          }
          kind="not_measured"
        />
      </Group>
      <Group title="داده و مدل زبانی">
        <Tile
          label="درخواست به ارائه‌دهنده‌ی داده"
          value={fa(0)}
          sub="ساخت پست فقط از پایگاه‌داده‌ی خود سایت می‌خواند."
          kind="zero"
        />
        <Tile
          label="توکن مدل زبانی"
          value={fa(0)}
          sub="هنوز هیچ مرحله‌ای از ساخت پست مدل زبانی به کار نمی‌برد."
          kind="zero"
        />
      </Group>
    </div>
  );
}
