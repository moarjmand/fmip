import type { ReactElement } from 'react';
import { isFaint, type Sides } from '../colours.ts';
import type { ClipGoal, ClipLocale } from '../props.ts';
import { goalMinute, pick } from '../text.ts';
import { MONO, NIGHT, PERSIAN } from '../tokens.ts';
import { EASE_BACK, lerp, progress, row } from './kit.tsx';

/**
 * The scorers' timeline (T-1936): every goal of the match by minute, the
 * home side's at the start of the line and the away side's at its end, the
 * minute between them. It is given the whole list or is not drawn at all:
 * the props refuse a list that does not add up to the score, so a frame never
 * holds a partial one (rule 3).
 */

/** The frames between one goal's arrival and the next, by how many there are. */
export const timelineStep = (goals: number): number =>
  Math.max(8, Math.min(24, Math.floor(200 / Math.max(1, goals))));
/** Frames from the scene's start until the last goal has landed. */
export const timelineSettled = (goals: number): number => (goals - 1) * timelineStep(goals) + 20;

export function Timeline({
  frame,
  goals,
  sides,
  locale,
  width,
  height,
}: {
  /** Frames since the scene began; negative before it. */
  frame: number;
  goals: ClipGoal[];
  sides: Sides;
  locale: ClipLocale;
  width: number;
  /** The room the list may take; the rows shrink to fit it. */
  height: number;
}): ReactElement {
  const fa = locale === 'fa';
  const rowHeight = Math.min(92, Math.floor(height / Math.max(1, goals.length)));
  const size = Math.round(rowHeight * 0.46);
  const centre = Math.round(size * (fa ? 6.2 : 5.4));
  const step = timelineStep(goals.length);

  return (
    <div style={{ position: 'relative', inlineSize: width, blockSize: rowHeight * goals.length }}>
      {/* The line the minutes sit on. */}
      <div
        style={{
          position: 'absolute',
          insetBlock: 0,
          insetInlineStart: width / 2 - 1,
          inlineSize: 2,
          background: NIGHT.border,
          transform: `scaleY(${progress(frame, 0, Math.max(20, goals.length * step))})`,
          transformOrigin: '50% 0%',
        }}
      />
      {goals.map((goal, i) => {
        const at = i * step;
        const shown = progress(frame, at, 14);
        const landed = progress(frame, at, 20, EASE_BACK);
        const home = goal.side === 'home';
        const tick = sides.bar[goal.side];
        const name = (
          <div
            style={row({
              flexGrow: 1,
              flexBasis: 0,
              minInlineSize: 0,
              alignItems: 'center',
              justifyContent: home ? 'flex-end' : 'flex-start',
              flexDirection: home ? 'row' : 'row-reverse',
              gap: Math.round(size * 0.4),
              // Each goal slides in from its own side; the sign flips with the direction.
              transform: `translateX(${(home ? -1 : 1) * (fa ? -1 : 1) * lerp(shown, 40, 0)}px)`,
            })}
          >
            <div
              style={{
                fontSize: size,
                fontWeight: 700,
                lineHeight: 1.1,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {pick(goal.player, locale)}
            </div>
            <div
              style={{
                inlineSize: Math.round(size * 0.24),
                blockSize: Math.round(size * 0.9),
                flexShrink: 0,
                borderRadius: 3,
                background: isFaint(tick) ? NIGHT['text-muted'] : tick,
              }}
            />
          </div>
        );
        const blank = <div style={{ flexGrow: 1, flexBasis: 0 }} />;
        return (
          <div
            key={i}
            style={row({
              position: 'absolute',
              insetInline: 0,
              insetBlockStart: i * rowHeight,
              blockSize: rowHeight,
              alignItems: 'center',
              opacity: shown,
            })}
          >
            {home ? name : blank}
            <div
              style={row({
                inlineSize: centre,
                flexShrink: 0,
                justifyContent: 'center',
              })}
            >
              <div
                style={{
                  paddingInline: Math.round(size * 0.4),
                  paddingBlock: Math.round(size * 0.12),
                  borderRadius: 10,
                  background: NIGHT.canvas,
                  border: `2px solid ${NIGHT.border}`,
                  fontFamily: fa ? PERSIAN : MONO,
                  fontSize: Math.round(size * 0.78),
                  lineHeight: 1.1,
                  whiteSpace: 'nowrap',
                  color: NIGHT.accent,
                  transform: `scale(${lerp(landed, 0.7, 1)})`,
                }}
              >
                {goalMinute(goal, locale)}
              </div>
            </div>
            {home ? blank : name}
          </div>
        );
      })}
    </div>
  );
}
