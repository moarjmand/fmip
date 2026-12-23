import type { CSSProperties, ReactElement } from 'react';
import type { Sides } from '../colours.ts';
import type { ClipGoal, ClipLocale, Side } from '../props.ts';
import { type StoryPoint, pointsOf, storyOf } from '../story.ts';
import { goalMinute, numberText, persianDigits, pick } from '../text.ts';
import { PAPER } from '../tokens.ts';
import { EASE_BACK, column, faceOf, lerp, progress, row } from './kit.tsx';

/**
 * The match as its score grew (T-2216, D-540): each side's line from the
 * kick-off to the end, a step a goal at its minute, drawn as the minutes run;
 * a goal's dot, its minute and its scorer appear as the line reaches it. It is
 * given every goal of the match or is not drawn at all: the props refuse a
 * list that does not add up to the score, so no settled frame holds a partial
 * one (rule 3). Mirrored for a right-to-left frame.
 */

/** How long the ninety minutes take, in frames. */
export const STEPS_FRAMES = 210;
/** Frames from the scene's start until the line has ended and the last goal has landed. */
export const STEPS_SETTLED = STEPS_FRAMES + 20;

const SIDE = 22;
const TOP = 58;
const AXIS = 54;
/** The height of the drawing with its words, for steps `height` tall. */
export const stepsHeight = (height: number): number => TOP + height + AXIS;

/** A minute's box from its dot: 140 wide, over it, before or after it, or under it past the riser. */
const MINUTE = {
  over: [-70, -58, 'center'],
  before: [-158, -42, 'flex-end'],
  after: [18, -42, 'flex-start'],
  under: [18, 18, 'flex-start'],
} as const;

export function Steps({
  frame,
  goals,
  extraTime,
  sides,
  locale,
  width,
  height,
}: {
  /** Frames since the scene began; negative before it. */
  frame: number;
  goals: ClipGoal[];
  extraTime: boolean;
  sides: Sides;
  locale: ClipLocale;
  width: number;
  /** The steps' own height, without the words over and under them. */
  height: number;
}): ReactElement {
  const fa = locale === 'fa';
  const inner = width - 2 * SIDE;
  const story = storyOf(goals, { width: inner, height, extraTime });
  // At an even pace: the drawing's clock is the match's.
  const run = progress(frame, 0, STEPS_FRAMES, (t) => t);
  const words = (
    key: string,
    start: number,
    top: number,
    boxWidth: number,
    style: CSSProperties,
    text: string,
  ): ReactElement => (
    <div
      key={key}
      style={row({
        position: 'absolute',
        insetInlineStart: start,
        insetBlockStart: top,
        inlineSize: boxWidth,
        justifyContent: 'center',
        fontFamily: faceOf(locale),
        lineHeight: 1,
        ...style,
      })}
    >
      {text}
    </div>
  );
  return (
    <div style={{ position: 'relative', inlineSize: width, blockSize: stepsHeight(height) }}>
      <svg
        width={width}
        height={stepsHeight(height)}
        viewBox={`${-SIDE} ${-TOP} ${width} ${stepsHeight(height)}`}
        aria-hidden="true"
        style={{
          position: 'absolute',
          insetBlockStart: 0,
          insetInlineStart: 0,
          transform: fa ? 'scaleX(-1)' : undefined,
        }}
      >
        {story.ticks.map((tick) => (
          <line
            key={tick.minute}
            x1={tick.x}
            x2={tick.x}
            y1={-10}
            y2={height + 12}
            stroke={tick.half ? PAPER['text-muted'] : PAPER.border}
            strokeWidth={2}
          />
        ))}
        {(['home', 'away'] as const).map((side) => (
          <polyline
            key={side}
            points={pointsOf(drawnTo(story[side], inner * run))}
            fill="none"
            stroke={sides[side]}
            strokeWidth={10}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {story.dots.map((dot, i) => (
          <circle
            key={i}
            cx={dot.x}
            cy={dot.y}
            r={14 * landed(frame, dot.x, inner)}
            fill={sides[dot.side]}
            stroke={PAPER.canvas}
            strokeWidth={5}
          />
        ))}
      </svg>
      {story.ticks.map((tick) =>
        words(
          `tick-${tick.minute}`,
          SIDE + tick.x - 50,
          TOP + height + 26,
          100,
          { fontSize: 28, color: PAPER['text-muted'] },
          `${numberText(tick.minute, locale)}′`,
        ),
      )}
      {story.dots.map((dot, i) => {
        const [dx, dy, justifyContent] = MINUTE[dot.place];
        return words(
          `dot-${i}`,
          SIDE + dot.x + dx,
          TOP + dot.y + dy,
          140,
          {
            fontSize: 31,
            fontWeight: 800,
            color: sides[dot.side],
            justifyContent,
            opacity: reached(frame, dot.x, inner),
          },
          fa ? persianDigits(dot.label) : dot.label,
        );
      })}
    </div>
  );
}

/** A side's line as far as `x`: the corners it has passed, and where it stands now. */
export function drawnTo(corners: readonly StoryPoint[], x: number): StoryPoint[] {
  const passed = corners.filter((corner) => corner.x <= x);
  const now = passed.at(-1) ?? corners[0]!;
  return [...passed, { x: Math.max(x, now.x), y: now.y }];
}

/** The frame on which the line reaches `x`. */
const arrival = (x: number, inner: number): number => (x / inner) * STEPS_FRAMES;
const reached = (frame: number, x: number, inner: number): number =>
  progress(frame, arrival(x, inner), 10);
const landed = (frame: number, x: number, inner: number): number =>
  lerp(progress(frame, arrival(x, inner), 16, EASE_BACK), 0, 1);

/** Who scored, each side in its colour, each as its goal is reached. */
export function Scorers({
  frame,
  goals,
  extraTime,
  sides,
  locale,
  width,
  size,
}: {
  frame: number;
  goals: ClipGoal[];
  extraTime: boolean;
  sides: Sides;
  locale: ClipLocale;
  width: number;
  size: number;
}): ReactElement {
  // The dots' own places, so a scorer comes with the goal and not beside it.
  const { dots } = storyOf(goals, { width: 1, height: 1, extraTime });
  const list = (side: Side) => {
    const at = dots.filter((dot) => dot.side === side);
    return (
      <div
        style={column({
          inlineSize: width / 2 - 16,
          alignItems: side === 'home' ? 'flex-start' : 'flex-end',
          gap: 6,
          color: sides[side],
          fontFamily: faceOf(locale),
          fontSize: size,
          fontWeight: 700,
          lineHeight: 1.2,
        })}
      >
        {goals
          .filter((goal) => goal.side === side)
          .map((goal, i) => (
            <div
              key={i}
              style={row({
                gap: 12,
                maxInlineSize: '100%',
                whiteSpace: 'nowrap',
                opacity: reached(frame, at[i]!.x, 1),
              })}
            >
              <div style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {pick(goal.player, locale)}
              </div>
              <div style={{ flexShrink: 0 }}>{goalMinute(goal, locale)}</div>
            </div>
          ))}
      </div>
    );
  };
  return (
    <div data-scene="scorers" style={row({ inlineSize: width, justifyContent: 'space-between' })}>
      {list('home')}
      {list('away')}
    </div>
  );
}
