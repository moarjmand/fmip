'use client';

import { type KeyboardEvent, type PointerEvent, useId, useState } from 'react';
import { useT } from '#console-t';

/**
 * One measure over time (T-2274, D-566): a line for the mean of each bucket,
 * a pale band up to its highest sample, the warning line where the measure
 * has one, and a crosshair that says a point's time and values under the
 * pointer, a finger or the arrow keys. One series to a chart and one axis; a
 * bucket with no sample is a gap in the line, never a zero (rule 3).
 *
 * The plot is stretched to its card and the words are HTML over it, so they
 * keep their size at every width. Time runs left to right, as in the
 * console's other charts, so the plot is `dir="ltr"` whichever way the page runs.
 */
export interface ChartPoint {
  /** Milliseconds. */
  at: number;
  /** The time in words, for the tooltip. */
  when: string;
  value: number | null;
  /** The value in words, for the tooltip: «۴۲٪». */
  words: string;
  peak?: number | null;
  peakWords?: string;
}

export interface ServerChartProps {
  title: string;
  /** The measure now, in words. */
  now: string;
  note?: string;
  points: ChartPoint[];
  from: number;
  to: number;
  bucketMs: number;
  /** The axis: its top, and the ticks to name. The bottom is `floor`, zero unless said. */
  top: number;
  floor?: number;
  ticks: { at: number; label: string }[];
  /** The times under the axis: the start, the middle and the end. */
  times: [string, string, string];
  /** What to say with no point to draw: none stored, or not read. */
  empty: string;
  limit?: { at: number; label: string };
  tone?: 'model' | 'danger';
}

const W = 1000;
const H = 200;

/** The runs of points with no gap between them, as SVG paths. */
export function linePaths(
  points: { at: number; value: number | null }[],
  x: (at: number) => number,
  y: (value: number) => number,
  bucketMs: number,
): { line: string; runs: { at: number; value: number }[][] } {
  const runs: { at: number; value: number }[][] = [];
  for (const p of points) {
    if (p.value === null) continue;
    const run = runs.at(-1);
    const last = run?.at(-1);
    if (run === undefined || last === undefined || p.at - last.at > bucketMs * 1.5) {
      runs.push([{ at: p.at, value: p.value }]);
    } else run.push({ at: p.at, value: p.value });
  }
  const line = runs
    .map((run) =>
      run
        .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.at).toFixed(1)},${y(p.value).toFixed(1)}`)
        .join(' ')
        // A lone point is drawn as a dot by the round cap of a line of no length.
        .concat(run.length === 1 ? ' h0.01' : ''),
    )
    .join(' ');
  return { line, runs };
}

export function ServerChart({
  title,
  now,
  note,
  points,
  from,
  to,
  bucketMs,
  top,
  floor = 0,
  ticks,
  times,
  limit,
  empty,
  tone = 'model',
}: ServerChartProps) {
  const t = useT();
  const [chosen, setChosen] = useState<number | null>(null);
  const id = useId();
  const x = (at: number) => ((at - from) / Math.max(1, to - from)) * W;
  const y = (v: number) => H - ((Math.min(top, Math.max(floor, v)) - floor) / (top - floor)) * H;
  const { line } = linePaths(points, x, y, bucketMs);
  const { runs: peaks } = linePaths(
    points.map((p) => ({ at: p.at, value: p.peak ?? null })),
    x,
    y,
    bucketMs,
  );
  const mean = new Map(points.map((p) => [p.at, p.value ?? floor]));
  const band = peaks
    .filter((run) => run.length > 1)
    .map(
      (run) =>
        `${run.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.at).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')} ${[
          ...run,
        ]
          .reverse()
          .map((p) => `L${x(p.at).toFixed(1)},${y(mean.get(p.at) ?? floor).toFixed(1)}`)
          .join(' ')} Z`,
    )
    .join(' ');
  const point = chosen === null ? null : (points[chosen] ?? null);
  const stroke = tone === 'danger' ? 'stroke-danger' : 'stroke-model';
  const fill = tone === 'danger' ? 'fill-danger' : 'fill-model';

  const nearest = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0 || points.length === 0) return;
    const at = from + ((event.clientX - box.left) / box.width) * (to - from);
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(p.at - at) < Math.abs((points[best]?.at ?? 0) - at)) best = i;
    });
    setChosen(best);
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (event.key === 'Escape') setChosen(null);
    if (step === 0 || points.length === 0) return;
    event.preventDefault();
    setChosen((i) => Math.min(points.length - 1, Math.max(0, (i ?? points.length) + step)));
  };
  const share = point === null ? 0 : (x(point.at) / W) * 100;

  return (
    <figure className="flex min-w-0 flex-col gap-2" aria-labelledby={id}>
      <figcaption id={id} className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="text-sm font-semibold text-fg">{title}</span>
        <span className="text-sm font-bold tabular-nums text-fg">{now}</span>
      </figcaption>
      {points.length === 0 ? (
        <p className="flex h-40 items-center justify-center rounded-tile bg-surface-raised p-4 text-center text-sm text-muted">
          {empty}
        </p>
      ) : (
        <div dir="ltr">
          <div
            className="relative h-40 touch-pan-y focus-visible:outline-2 focus-visible:outline-focus"
            role="group"
            tabIndex={0}
            aria-label={t(
              `${title}. برای خواندن هر نقطه کلیدهای چپ و راست را بزنید.`,
              `${title}. Press the left and right keys to read each point.`,
            )}
            onPointerMove={nearest}
            onPointerDown={nearest}
            onPointerLeave={() => setChosen(null)}
            onBlur={() => setChosen(null)}
            onKeyDown={keys}
          >
            <svg
              viewBox={`0 0 ${String(W)} ${String(H)}`}
              preserveAspectRatio="none"
              className="absolute inset-0 h-full w-full overflow-visible"
              aria-hidden="true"
            >
              {ticks.map((tick) => (
                <line
                  key={tick.at}
                  x1={0}
                  x2={W}
                  y1={y(tick.at)}
                  y2={y(tick.at)}
                  className="stroke-caption"
                  strokeOpacity={0.22}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {band !== '' && <path d={band} className={fill} fillOpacity={0.16} />}
              {limit !== undefined && limit.at <= top && (
                <line
                  x1={0}
                  x2={W}
                  y1={y(limit.at)}
                  y2={y(limit.at)}
                  className="stroke-warning"
                  strokeDasharray="5 4"
                  vectorEffect="non-scaling-stroke"
                />
              )}
              <path
                d={line}
                fill="none"
                className={stroke}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            {ticks.map((tick) => (
              <span
                key={tick.at}
                aria-hidden="true"
                className={`pointer-events-none absolute start-0 pe-1 text-xs text-caption tabular-nums ${
                  tick.at === floor ? '-translate-y-full' : ''
                }`}
                style={{ insetBlockStart: `${String((y(tick.at) / H) * 100)}%` }}
              >
                {tick.label}
              </span>
            ))}
            {limit !== undefined && limit.at <= top && (
              <span
                aria-hidden="true"
                dir={t.dir}
                // At the plot's right edge: its own start in Persian, its own end in English.
                className={`pointer-events-none absolute ${t.dir === 'rtl' ? 'start-0' : 'end-0'} -translate-y-full bg-surface/80 px-1 text-xs text-warning`}
                style={{ insetBlockStart: `${String((y(limit.at) / H) * 100)}%` }}
              >
                {limit.label}
              </span>
            )}
            {point !== null && (
              <>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 w-px bg-caption"
                  style={{ insetInlineStart: `${String(share)}%` }}
                />
                {point.value !== null && (
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-pill border-2 border-surface ${
                      tone === 'danger' ? 'bg-danger' : 'bg-model'
                    }`}
                    style={{
                      insetInlineStart: `${String(share)}%`,
                      insetBlockStart: `${String((y(point.value) / H) * 100)}%`,
                    }}
                  />
                )}
              </>
            )}
          </div>
          <div
            aria-hidden="true"
            className="mt-1 flex justify-between text-xs text-caption tabular-nums"
          >
            {times.map((time, i) => (
              <span key={i} dir={t.dir}>
                {time}
              </span>
            ))}
          </div>
        </div>
      )}
      {/* The point's words have a line of their own, so nothing covers the plot under a finger. */}
      <p className="min-h-5 text-xs text-muted" aria-live="polite">
        {point === null ? (
          note
        ) : (
          <>
            {point.when}: <b className="text-fg">{point.words}</b>
            {point.peakWords !== undefined &&
              t(` · بیشترین ${point.peakWords}`, ` · highest ${point.peakWords}`)}
          </>
        )}
      </p>
    </figure>
  );
}
