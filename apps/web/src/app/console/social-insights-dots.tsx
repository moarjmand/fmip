'use client';

import { type KeyboardEvent, type PointerEvent, useId, useState } from 'react';
import { useT } from '#console-t';
import { NUMBERS } from './social-insights-words';

/**
 * Every post of one network as a mark (T-2334, D-603): when it went out along
 * the plot, how many saw it up it. A card is a circle, a clip a diamond; a
 * hollow one has no seventh-day count (most are still being counted), so it is
 * not read against the filled ones. The line is the middle of the comparable
 * posts, drawn only where there are enough of them.
 *
 * The plot is stretched to its card and the marks are HTML over it, so they
 * keep their size. Time runs left to right in both languages (`dir="ltr"`).
 * The words of the chosen post have a line of their own under the plot, with
 * a link to its sheet; it stays chosen until another is, so a hand or a key
 * can reach the link. The list of posts under it is the chart's table.
 */
export interface PostDot {
  id: string;
  /** Milliseconds. */
  at: number;
  value: number;
  medium: 'card' | 'clip';
  /** Its value is not a seventh day's: still counting, or read later than that. */
  open: boolean;
  /** The post and its count in words. */
  name: string;
  words: string;
  href: string;
}

export interface PostDotsProps {
  title: string;
  /** What the height counts. */
  unit: string;
  dots: PostDot[];
  from: number;
  to: number;
  top: number;
  ticks: { at: number; label: string }[];
  times: [string, string, string];
  middle: { at: number; label: string } | null;
}

/** A mark's shape: a circle for a card, a diamond for a clip; hollow without a seventh-day count. */
export function PostMark({
  medium,
  open,
  chosen = false,
}: {
  medium: 'card' | 'clip';
  open: boolean;
  chosen?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={`block border-2 ${chosen ? 'size-3.5' : 'size-2.5'} ${
        medium === 'clip' ? 'rotate-45' : 'rounded-pill'
      } ${open ? 'border-muted bg-surface' : 'border-fg bg-fg'}`}
    />
  );
}

export function PostDots({
  title,
  unit,
  dots,
  from,
  to,
  top,
  ticks,
  times,
  middle,
}: PostDotsProps) {
  const t = useT();
  const id = useId();
  const [chosen, setChosen] = useState<number | null>(null);
  const x = (at: number) => ((at - from) / Math.max(1, to - from)) * 100;
  const y = (value: number) => 100 - (Math.min(top, value) / Math.max(1, top)) * 100;
  const dot = chosen === null ? null : (dots[chosen] ?? null);

  const nearest = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0 || dots.length === 0) return;
    const far = (d: PostDot) =>
      Math.hypot(
        (x(d.at) / 100) * box.width - (event.clientX - box.left),
        (y(d.value) / 100) * box.height - (event.clientY - box.top),
      );
    let best = 0;
    dots.forEach((d, i) => {
      if (far(d) < far(dots[best]!)) best = i;
    });
    setChosen(best);
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (event.key === 'Escape') setChosen(null);
    if (step === 0 || dots.length === 0) return;
    event.preventDefault();
    setChosen((i) => Math.min(dots.length - 1, Math.max(0, (i ?? dots.length) + step)));
  };

  return (
    <figure className="flex min-w-0 flex-col gap-2" aria-labelledby={id}>
      <figcaption id={id} className="flex flex-wrap items-baseline justify-between gap-x-3">
        <bdi dir="ltr" lang="en" className="text-sm font-semibold text-fg">
          {title}
        </bdi>
        <span className="text-xs text-muted">{unit}</span>
      </figcaption>
      <div dir="ltr">
        <div
          className="relative h-44 touch-pan-y focus-visible:outline-2 focus-visible:outline-focus"
          role="group"
          tabIndex={0}
          aria-label={t(
            `پست‌های ${title}؛ برای خواندن هر پست کلیدهای چپ و راست را بزنید.`,
            `${title} posts; press the left and right keys to read each one.`,
          )}
          onPointerMove={nearest}
          onPointerDown={nearest}
          onKeyDown={keys}
        >
          {ticks.map((tick) => (
            <span
              key={tick.at}
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 border-t border-caption/25"
              style={{ insetBlockStart: `${String(y(tick.at))}%` }}
            >
              <span
                className={`absolute start-0 pe-1 text-xs text-caption ${NUMBERS} ${tick.at === 0 ? '-translate-y-full' : ''}`}
              >
                {tick.label}
              </span>
            </span>
          ))}
          {middle !== null && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 border-t border-dashed border-muted"
              style={{ insetBlockStart: `${String(y(middle.at))}%` }}
            >
              <span
                dir={t.dir}
                // At the plot's right edge in either language.
                className={`absolute -translate-y-full bg-surface/80 px-1 text-xs text-muted ${t.dir === 'rtl' ? 'start-0' : 'end-0'}`}
              >
                {middle.label}
              </span>
            </span>
          )}
          {dots.map((d, i) => (
            <span
              key={d.id}
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-pill p-0.5"
              style={{
                insetInlineStart: `${String(x(d.at))}%`,
                insetBlockStart: `${String(y(d.value))}%`,
                zIndex: i === chosen ? 1 : 0,
              }}
            >
              <PostMark medium={d.medium} open={d.open} chosen={i === chosen} />
            </span>
          ))}
        </div>
        <div
          aria-hidden="true"
          className={`mt-1 flex justify-between text-xs text-caption ${NUMBERS}`}
        >
          {times.map((time, i) => (
            <span key={i} dir={t.dir}>
              {time}
            </span>
          ))}
        </div>
      </div>
      <p className="flex min-h-touch flex-wrap items-center gap-x-2 text-sm" aria-live="polite">
        {dot === null ? (
          <span className="text-xs text-muted">
            {t('برای دیدن هر پست، روی نشانه‌اش بزنید.', 'Tap or point at a mark to see its post.')}
          </span>
        ) : (
          <>
            <bdi dir="ltr" lang="en" className="font-semibold">
              {dot.name}
            </bdi>
            <span className="text-muted">{dot.words}</span>
            <a
              href={dot.href}
              className="inline-flex min-h-touch items-center text-accent underline underline-offset-4"
            >
              {t('جزئیات پست', 'Post details')}
            </a>
          </>
        )}
      </p>
    </figure>
  );
}
