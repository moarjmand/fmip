import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { AbsoluteFill, Easing, interpolate } from 'remotion';
import type { Paint, Sides } from '../colours.ts';
import type { ClipLocale, ClipTeam } from '../props.ts';
import { badgeLetters } from '../text.ts';
import { BLACK, MARK_BARS, MARK_NIGHT, MONO, NIGHT, PERSIAN, SANS } from '../tokens.ts';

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

/** The frame's ground: Night, the locale's direction and face. */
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
        background: NIGHT.canvas,
        color: NIGHT.text,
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
          <rect
            key={colour}
            x={3}
            y={y}
            width={width}
            height={4}
            rx={2}
            fill={MARK_NIGHT[colour]}
          />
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

/** The pill that says what the clip is, in the colour of what it names. */
export function Chip({
  text,
  colour,
  locale,
}: {
  text: string;
  colour: string;
  locale: ClipLocale;
}): ReactElement {
  return (
    <div
      style={row({
        blockSize: 56,
        alignItems: 'center',
        paddingInline: 24,
        borderRadius: 28,
        border: `2px solid ${colour}`,
        background: NIGHT.canvas,
        color: colour,
        fontFamily: receiptOf(locale),
        fontSize: 24,
        letterSpacing: locale === 'fa' ? 0 : 1,
      })}
    >
      {text}
    </div>
  );
}

/**
 * A team's mark: the one slot a team's sign is drawn in. Today a round disc
 * in the club's colour with its code, ringed in the Night ink; never a crest,
 * a shield or a picture (D-454 point 5). A later decision about what stands
 * for a team changes this component and nothing around it.
 */
export function TeamMark({
  team,
  paint,
  size,
}: {
  team: ClipTeam;
  paint: Paint;
  size: number;
}): ReactElement {
  const letters = badgeLetters(team);
  return (
    <div
      dir="ltr"
      style={row({
        inlineSize: size,
        blockSize: size,
        flexShrink: 0,
        boxSizing: 'border-box',
        borderRadius: '50%',
        border: `${Math.max(4, Math.round(size * 0.032))}px solid ${NIGHT.text}`,
        background: paint.fill,
        color: paint.text,
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: BLACK,
        fontWeight: 900,
        fontSize: Math.round(size * (Array.from(letters).length > 2 ? 0.3 : 0.36)),
        letterSpacing: 1,
      })}
    >
      {letters}
    </div>
  );
}

/**
 * The two halves behind the teams: each club's colour washed into Night, the
 * away half cut in by a saffron diagonal. Shapes only. Mirrored for a
 * right-to-left frame, where the home side is at the right.
 */
export function Split({
  sides,
  width,
  height,
  top,
  bottom,
  bendAt,
  lineFrom = 0,
  locale,
}: {
  sides: Sides;
  width: number;
  height: number;
  /** Where the cut meets the top and the bottom edge, from the home side. */
  top: number;
  bottom: number;
  /**
   * T-1937: the height where the cut stops being diagonal and runs straight
   * down the centre, between the two names, so no name -- however long --
   * is ever crossed. The bottom edge is then the centre, not `bottom`.
   */
  bendAt?: number;
  /** With `bendAt`: where the saffron line begins, below the eyebrow, so it crosses no words. */
  lineFrom?: number;
  locale: ClipLocale;
}): ReactElement {
  const h = Math.round(height);
  if (bendAt !== undefined) {
    const cx = Math.round(width / 2);
    const by = Math.max(0, Math.min(h, Math.round(bendAt)));
    // Where the 10-pixel saffron band's two edges meet the bend and the foot.
    return (
      <svg
        width={width}
        height={h}
        viewBox={`0 0 ${width} ${h}`}
        aria-hidden="true"
        style={{
          position: 'absolute',
          insetBlockStart: 0,
          insetInlineStart: 0,
          transform: locale === 'fa' ? 'scaleX(-1)' : undefined,
        }}
      >
        <rect width={width} height={h} fill={sides.wash.home} />
        <polygon
          points={`${top},0 ${width},0 ${width},${h} ${cx},${h} ${cx},${by}`}
          fill={sides.wash.away}
        />
        <polyline
          points={`${Math.round(top + ((cx - top) * Math.min(lineFrom, by)) / Math.max(1, by))},${Math.min(lineFrom, by)} ${cx},${by} ${cx},${h}`}
          fill="none"
          stroke={NIGHT.accent}
          strokeWidth={10}
          strokeLinejoin="round"
        />
        <rect y={h - 2} width={width} height={2} fill={NIGHT.border} />
      </svg>
    );
  }
  return (
    <svg
      width={width}
      height={h}
      viewBox={`0 0 ${width} ${h}`}
      aria-hidden="true"
      style={{
        position: 'absolute',
        insetBlockStart: 0,
        insetInlineStart: 0,
        transform: locale === 'fa' ? 'scaleX(-1)' : undefined,
      }}
    >
      <rect width={width} height={h} fill={sides.wash.home} />
      <polygon points={`${top},0 ${width},0 ${width},${h} ${bottom},${h}`} fill={sides.wash.away} />
      <polygon
        points={`${top - 5},0 ${top + 5},0 ${bottom + 5},${h} ${bottom - 5},${h}`}
        fill={NIGHT.accent}
      />
      <rect y={h - 2} width={width} height={2} fill={NIGHT.border} />
    </svg>
  );
}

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
        background: NIGHT.border,
        borderRadius: 2,
      })}
    >
      <div style={{ inlineSize: `${run * 100}%`, background: NIGHT.accent, borderRadius: 2 }} />
    </div>
  );
}
