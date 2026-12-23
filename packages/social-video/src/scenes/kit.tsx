import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { AbsoluteFill, Easing, interpolate } from 'remotion';
import type { ClipLocale } from '../props.ts';
import { BLACK, MARK_BARS, MARK_DAY, MONO, PAPER, PERSIAN, SANS } from '../tokens.ts';

/**
 * What every scene shares (T-1935). A scene is a plain function of a
 * `Canvas` (the frame number and the composition's size) and its props: no
 * hook, no clock, no randomness, so a frame can be drawn to markup in a spec
 * as well as in Remotion's browser. Layout uses logical properties and `dir`
 * only; the two physical values are a mirrored drawing (`scaleX(-1)`) and the
 * sign of a horizontal slide, both flipped by the locale.
 */
export type Canvas = {
  frame: number;
  fps: number;
  width: number;
  height: number;
  durationInFrames: number;
};

/** 9:16 keeps clear of the networks' own chrome at the top and the bottom. */
export const isTall = (canvas: Canvas): boolean => canvas.height > 1500;
export const PAD = 72;

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
export const EASE_OUT = Easing.out(Easing.cubic);
export const EASE_IN_OUT = Easing.inOut(Easing.cubic);
/** A little past the mark and back: for a part that lands. */
export const EASE_BACK = Easing.out(Easing.back(1.6));

/** 0 before `start`, 1 after `start + frames`, eased. */
export const progress = (
  frame: number,
  start: number,
  frames = 18,
  easing: (t: number) => number = EASE_OUT,
): number => interpolate(frame, [start, start + frames], [0, 1], { ...clamp, easing });

export const lerp = (p: number, from: number, to: number): number => from + (to - from) * p;

export const row = (style: CSSProperties = {}): CSSProperties => ({ display: 'flex', ...style });
export const column = (style: CSSProperties = {}): CSSProperties =>
  row({ flexDirection: 'column', ...style });

export const faceOf = (locale: ClipLocale): string => (locale === 'fa' ? PERSIAN : SANS);
/** The small receipt lines: the mono face in English, Vazirmatn in Persian. */
export const receiptOf = (locale: ClipLocale): string => (locale === 'fa' ? PERSIAN : MONO);

/** The frame's ground: the light one, the locale's direction and face. */
export function Stage({
  locale,
  children,
}: {
  locale: ClipLocale;
  children: ReactNode;
}): ReactElement {
  return (
    <AbsoluteFill
      dir={locale === 'fa' ? 'rtl' : 'ltr'}
      lang={locale}
      style={{
        background: PAPER.canvas,
        color: PAPER.text,
        fontFamily: faceOf(locale),
        overflow: 'hidden',
      }}
    >
      {children}
    </AbsoluteFill>
  );
}

/** A block placed from the top of the frame, across its padded width. */
export function Block({
  top,
  children,
  style,
}: {
  top: number;
  children: ReactNode;
  style?: CSSProperties;
}): ReactElement {
  return (
    <div style={{ position: 'absolute', insetBlockStart: top, insetInline: PAD, ...style }}>
      {children}
    </div>
  );
}

/** The Stadiomind mark and wordmark, always left to right. */
export function Wordmark({ size = 64 }: { size?: number }): ReactElement {
  return (
    <div dir="ltr" style={row({ alignItems: 'center', gap: Math.round(size * 0.3) })}>
      <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
        {MARK_BARS.map(({ y, width, colour }) => (
          <rect key={colour} x={3} y={y} width={width} height={4} rx={2} fill={MARK_DAY[colour]} />
        ))}
      </svg>
      <div
        style={{
          fontFamily: BLACK,
          fontWeight: 900,
          fontSize: Math.round(size * 0.47),
          letterSpacing: 1,
        }}
      >
        STADIOMIND
      </div>
    </div>
  );
}

/** The product's name, what the clip is, and the rule under them: the model's colour on its clips. */
export function Header({
  top,
  chip,
  colour,
  locale,
}: {
  top: number;
  chip: string;
  colour: string;
  locale: ClipLocale;
}): ReactElement {
  return (
    <Block
      top={top}
      style={row({
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingBlockEnd: 22,
        borderBlockEnd: `8px solid ${colour}`,
      })}
    >
      <Wordmark />
      <div style={{ fontFamily: faceOf(locale), fontSize: 34, fontWeight: 700, color: colour }}>
        {chip}
      </div>
    </Block>
  );
}

/** Where the match belongs: the competition and its round. */
export function Where({
  top,
  parts,
  locale,
}: {
  top: number;
  parts: string[];
  locale: ClipLocale;
}): ReactElement {
  return (
    <Block
      top={top}
      style={{
        fontFamily: faceOf(locale),
        fontSize: 32,
        fontWeight: 700,
        lineHeight: 1.3,
        color: PAPER['text-muted'],
      }}
    >
      {parts.join(' · ')}
    </Block>
  );
}

/** A club's name on one line of `width`, at most `most`: Archivo Black runs about 0.68 em a letter. */
export const nameSize = (names: string[], width: number, most: number): number =>
  Math.min(
    most,
    Math.floor(width / (Math.max(1, ...names.map((n) => Array.from(n).length)) * 0.68)),
  );

/** The face of the names and the figures: Archivo Black, and Vazirmatn at its heaviest. */
export const heavyOf = (locale: ClipLocale): CSSProperties => ({
  fontFamily: locale === 'fa' ? PERSIAN : BLACK,
  fontWeight: 900,
});

/** The saffron hairline at the foot of the frame: how far the clip has run. */
export function RunRule({ canvas, bottom }: { canvas: Canvas; bottom: number }): ReactElement {
  const run = canvas.frame / Math.max(1, canvas.durationInFrames - 1);
  return (
    <div
      style={row({
        position: 'absolute',
        insetInline: PAD,
        insetBlockEnd: bottom,
        blockSize: 4,
        background: PAPER.border,
        borderRadius: 2,
      })}
    >
      <div style={{ inlineSize: `${run * 100}%`, background: PAPER.accent, borderRadius: 2 }} />
    </div>
  );
}
