import type { ReactElement } from 'react';
import { useCurrentFrame, useVideoConfig } from 'remotion';
import { parseClipProps, type WeeklyModelCheckProps } from '../props.ts';
import {
  Block,
  Chip,
  EASE_IN_OUT,
  PAD,
  RunRule,
  Stage,
  Wordmark,
  column,
  isTall,
  lerp,
  progress,
  receiptOf,
  row,
  type Canvas,
} from '../scenes/kit.tsx';
import { LabelScene } from '../scenes/label.tsx';
import { WEEKLY_WORDS, digits, weekRangeText } from '../text.ts';
import { BLACK, MONO, NARROW, NIGHT } from '../tokens.ts';

/**
 * Format 3, the weekly model check (T-1937, the designer's boards of
 * 2026-12-16): the statistical model's record over one complete ISO week, as
 * the public accuracy page counts it. One cell a match: filled where the most
 * likely outcome happened, hollow where it did not, the first third outlined
 * as a uniform guess would get them; the Brier score beside a uniform guess's
 * 2/3. Turquoise is the model's colour and nothing else's (rule 6); the model
 * is named with its version from the first frame to the last; no crest, logo
 * or photo, and no other product's figure.
 *
 * Three beats like the others: a whole poster first (the week, the matches,
 * the question, every cell empty -- nothing claimed yet); then the cells fill
 * row by row as the count rises, and the Brier marker slides from the uniform
 * guess's score to the week's; then the frame holds. The numbers between are
 * animation; only the settled frame is the week's.
 */

export const WEEK_TIMING = {
  settle: 24,
  fill: 78,
  fillFrames: 90,
  brier: 176,
  brierFrames: 30,
} as const;
/** The first frame on which every figure is the week's. */
export const WEEK_SETTLED = WEEK_TIMING.brier + WEEK_TIMING.brierFrames;

/** A uniform forecast (one in three each) scores 2/3 on any match. */
const UNIFORM_BRIER = 2 / 3;

const LAYOUT = {
  tall: {
    header: 200,
    eyebrow: 300,
    title: 372,
    grid: 640,
    maxRows: 12,
    maxCell: 64,
    brier: 1232,
    receipt: 1400,
    footer: 300,
  },
  wide: {
    header: 64,
    eyebrow: 152,
    title: 214,
    grid: 500,
    maxRows: 6,
    maxCell: 40,
    brier: 730,
    receipt: 1030,
    footer: 64,
  },
} as const;

/** The cells' grid for a number of matches: columns enough to keep the rows within the frame. */
export function cellGrid(matches: number, width: number, maxRows: number, maxCell: number) {
  const gap = 4;
  const cols = Math.max(1, Math.ceil(matches / maxRows));
  const cell = Math.max(6, Math.min(maxCell, Math.floor((width - gap * (cols - 1)) / cols)));
  const rows = Math.ceil(matches / cols);
  return { cols, rows, cell, gap, height: rows * cell + (rows - 1) * gap };
}

export function WeeklyModelCheckFrame({
  canvas,
  props,
}: {
  canvas: Canvas;
  props: WeeklyModelCheckProps;
}): ReactElement {
  const { frame, width } = canvas;
  const locale = props.locale;
  const fa = locale === 'fa';
  const words = WEEKLY_WORDS[locale];
  const L = isTall(canvas) ? LAYOUT.tall : LAYOUT.wide;
  const { record } = props;
  const inner = width - 2 * PAD;

  const fill = progress(frame, WEEK_TIMING.fill, WEEK_TIMING.fillFrames, EASE_IN_OUT);
  const brierRun = progress(frame, WEEK_TIMING.brier, WEEK_TIMING.brierFrames, EASE_IN_OUT);
  const shownHits = Math.round(record.hits * fill);
  const shownBrier = lerp(brierRun, UNIFORM_BRIER, record.brier);
  const settled = frame >= WEEK_SETTLED;
  const share = record.matches > 0 ? (record.hits / record.matches) * 100 : 0;
  const uniformCells = Math.round(record.matches / 3);
  const grid = cellGrid(record.matches, inner, L.maxRows, L.maxCell);
  const version = `${record.model.name}@${record.model.versions.join(', ')}`;

  return (
    <Stage locale={locale}>
      <Block top={L.header} style={row({ alignItems: 'center', justifyContent: 'space-between' })}>
        <Wordmark />
        <Chip text={words.chip} colour={NIGHT.model} locale={locale} />
      </Block>
      <Block
        top={L.eyebrow}
        style={{
          fontFamily: receiptOf(locale),
          fontSize: fa ? 34 : 28,
          color: NIGHT.accent,
          letterSpacing: fa ? 0 : 1,
          textTransform: 'uppercase',
        }}
      >
        {words.week(weekRangeText(props.week, locale), props.week.key)}
      </Block>

      <Block top={L.title} style={column({ gap: 12 })}>
        <div style={{ fontSize: fa ? 48 : 52, fontWeight: 800, lineHeight: 1.15 }}>
          {words.question}
        </div>
        <div style={row({ alignItems: 'baseline', gap: 18 })}>
          <span
            style={{
              fontFamily: NARROW,
              fontSize: 120,
              fontWeight: 800,
              lineHeight: 1,
              color: settled ? NIGHT.model : NIGHT.text,
            }}
          >
            {digits(shownHits, locale)}
          </span>
          <span style={{ fontSize: 40, color: NIGHT['text-muted'] }}>
            {words.of(digits(record.matches, locale))}
          </span>
          <span
            style={{
              fontFamily: MONO,
              fontSize: 34,
              color: NIGHT['text-muted'],
              opacity: settled ? 1 : 0,
            }}
          >
            {digits(Number(share.toFixed(1)), locale, 1)}
            {words.percent}
          </span>
        </div>
      </Block>

      <Block top={L.grid} style={column({ gap: 16 })}>
        <div
          aria-label={words.cells}
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${grid.cols}, ${grid.cell}px)`,
            gap: grid.gap,
            direction: fa ? 'rtl' : 'ltr',
          }}
        >
          {Array.from({ length: record.matches }, (_, i) => {
            const hit = i < shownHits;
            const uniform = i < uniformCells;
            return (
              <div
                key={i}
                style={{
                  inlineSize: grid.cell,
                  blockSize: grid.cell,
                  borderRadius: Math.min(6, grid.cell / 4),
                  background: hit ? NIGHT.model : 'transparent',
                  border: `2px ${uniform ? 'dashed' : 'solid'} ${uniform ? NIGHT.accent : NIGHT.caption}`,
                  boxSizing: 'border-box',
                }}
              />
            );
          })}
        </div>
        <div style={row({ gap: 28, fontSize: 24, color: NIGHT['text-muted'], flexWrap: 'wrap' })}>
          <span style={row({ alignItems: 'center', gap: 10 })}>
            <Swatch fill={NIGHT.model} border={NIGHT.model} /> {words.hit}
          </span>
          <span style={row({ alignItems: 'center', gap: 10 })}>
            <Swatch fill="transparent" border={NIGHT.caption} /> {words.miss}
          </span>
          <span style={row({ alignItems: 'center', gap: 10 })}>
            <Swatch fill="transparent" border={NIGHT.accent} dashed />{' '}
            {words.uniform(digits(uniformCells, locale))}
          </span>
        </div>
      </Block>

      <Block
        top={L.brier}
        style={column({
          gap: 14,
          opacity: progress(frame, WEEK_TIMING.brier - 20, 16),
        })}
      >
        <div style={row({ alignItems: 'baseline', justifyContent: 'space-between' })}>
          <span style={{ fontSize: 34, fontWeight: 700 }}>{words.brier}</span>
          <span
            style={{ fontFamily: BLACK, fontSize: 56, color: settled ? NIGHT.model : NIGHT.text }}
          >
            {digits(Number(shownBrier.toFixed(3)), locale, 3)}
          </span>
        </div>
        <div
          style={{ position: 'relative', blockSize: 18, background: NIGHT.border, borderRadius: 9 }}
        >
          <div
            style={{
              position: 'absolute',
              insetBlock: 0,
              insetInlineStart: 0,
              inlineSize: `${Math.min(1, shownBrier / UNIFORM_BRIER) * 100}%`,
              background: NIGHT.model,
              borderRadius: 9,
            }}
          />
        </div>
        <div style={{ fontSize: 24, color: NIGHT['text-muted'] }}>
          {words.brierNote(digits(Number(UNIFORM_BRIER.toFixed(3)), locale, 3))}
        </div>
      </Block>

      <Block
        top={L.receipt}
        style={column({
          gap: 10,
          paddingBlockStart: 26,
          borderBlockStart: `2px solid ${NIGHT.border}`,
          fontFamily: MONO,
        })}
      >
        <div
          dir="ltr"
          style={{ fontSize: 32, color: NIGHT.model, textAlign: fa ? 'end' : 'start' }}
        >
          {version}
        </div>
        <div style={{ fontSize: 23, color: NIGHT.caption, fontFamily: receiptOf(locale) }}>
          {words.source}
        </div>
      </Block>

      <LabelScene canvas={canvas} locale={locale} bottom={L.footer + 22} />
      <RunRule canvas={canvas} bottom={L.footer} />
    </Stage>
  );
}

function Swatch({
  fill,
  border,
  dashed = false,
}: {
  fill: string;
  border: string;
  dashed?: boolean;
}) {
  return (
    <span
      style={{
        display: 'inline-block',
        inlineSize: 22,
        blockSize: 22,
        borderRadius: 4,
        background: fill,
        border: `2px ${dashed ? 'dashed' : 'solid'} ${border}`,
        boxSizing: 'border-box',
      }}
    />
  );
}

export function WeeklyModelCheck(input: WeeklyModelCheckProps): ReactElement {
  // Refused here as well as before the render: no path draws a forbidden clip.
  const props = parseClipProps<WeeklyModelCheckProps>(input);
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  return (
    <WeeklyModelCheckFrame canvas={{ frame, fps, width, height, durationInFrames }} props={props} />
  );
}
