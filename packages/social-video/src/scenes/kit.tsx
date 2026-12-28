import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { AbsoluteFill, Easing, interpolate } from 'remotion';
import {
  BALL_LINES,
  BALL_PANEL,
  LETTER_A,
  LETTER_D,
  LETTER_I,
  LETTER_M,
  LETTER_N,
  LETTER_S,
  LETTER_T,
  LOGO_BOX,
  ROOF,
  ROOF_INNER,
} from '../logo.ts';
import type { ClipLocale } from '../props.ts';
import { BLACK, LOGO_DAY, MONO, PAPER, PERSIAN, SANS } from '../tokens.ts';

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

/** The Stadio Mind logo (T-2414, D-630): one drawing, the same way round in every language. */
export function Logo({ height, style }: { height: number; style?: CSSProperties }): ReactElement {
  return (
    <svg
      viewBox={LOGO_BOX.viewBox}
      width={Math.round(height * LOGO_BOX.ratio)}
      height={height}
      aria-hidden="true"
      data-logo=""
      style={style}
    >
      <path d={ROOF} fill={LOGO_DAY.mark} />
      <path d={ROOF_INNER} fill={PAPER.text} />
      <g transform="translate(-305.4 569.6) scale(7.215)" fill={LOGO_DAY.mark} fillRule="evenodd">
        <path d={LETTER_S} />
        <path d={LETTER_T} />
        <path d={LETTER_A} transform="translate(-357.4 0)" />
        <path d={LETTER_D} transform="translate(-312.1 0)" />
        <path d={LETTER_I} transform="translate(-197.1 0)" />
      </g>
      <g transform="translate(-481 569.6) scale(7.215)" fill={PAPER.text} fillRule="evenodd">
        <path d={LETTER_M} />
        <path d={LETTER_I} />
        <path d={LETTER_N} />
        <path d={LETTER_D} />
      </g>
      <g
        transform="translate(1647 779) scale(2.1)"
        stroke={LOGO_DAY['mark-line']}
        strokeWidth={8}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle r={96.5} fill={LOGO_DAY['mark-ball']} stroke={LOGO_DAY.mark} strokeWidth={7} />
        <path d={BALL_PANEL} fill={LOGO_DAY.mark} />
        <path d={BALL_LINES} fill="none" />
      </g>
    </svg>
  );
}

/** The head's own height: the scenes under it are placed by it. */
const HEAD = 64;
const LOGO = 84;

/**
 * The logo, what the clip is, and the rule under them: the model's colour on its
 * clips. The logo's roof rises out of the head, so the rule stays where it is.
 */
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
      <Logo height={LOGO} style={{ marginBlockStart: HEAD - LOGO }} />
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
