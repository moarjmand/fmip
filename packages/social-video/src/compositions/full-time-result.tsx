import type { ReactElement } from 'react';
import { useCurrentFrame, useVideoConfig } from 'remotion';
import { sidesOf } from '../colours.ts';
import { parseClipProps, type FullTimeResultProps, type Side } from '../props.ts';
import {
  Block,
  Chip,
  EASE_IN_OUT,
  PAD,
  RunRule,
  Split,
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
import { SCORE_SCENE, SCORE_SCENE_HEIGHT, ScoreScene } from '../scenes/score.tsx';
import { Timeline, timelineSettled, timelineStep } from '../scenes/timeline.tsx';
import { RESULT_WORDS, matchDayText, numberText, pick, resultStatus } from '../text.ts';
import { MONO, NARROW, NIGHT, PERSIAN } from '../tokens.ts';

/**
 * Format 2, the full-time result (T-1936): the score, then the scorers'
 * timeline by minute. The first frame is already the whole result: the two
 * teams, the final score and how the match ended, worded as the result card
 * words it ("FT · HT 1–1", "AET · Pens 4–3"). When every goal's scorer is
 * held, the teams rise and the goals arrive one by one, each with its minute
 * and its mark ("pen.", "o.g."); otherwise the score stands alone and nothing
 * else is drawn. No prediction of any product is on a frame (rule 6), and no
 * crest, logo or photo (D-454 point 5).
 *
 * The score on every frame is the final one: the timeline adds the goals
 * beside it, it never counts the score up through states the match is no
 * longer in.
 */

export const RESULT_TIMING = { settle: 24, rise: 70, riseFrames: 34, timeline: 100 } as const;
/** The first frame on which every goal of `goals` is on the frame. */
export const resultSettled = (goals: number): number =>
  RESULT_TIMING.timeline + timelineSettled(goals);

const LAYOUT = {
  tall: {
    header: 200,
    eyebrow: 300,
    hero: 392,
    poster: { drop: 260, scale: 1 },
    compact: { drop: 0, scale: 0.74 },
    status: 40,
    timeline: { top: 940, height: 580 },
    footer: 300,
  },
  wide: {
    header: 64,
    eyebrow: 152,
    hero: 222,
    poster: { drop: 170, scale: 0.92 },
    compact: { drop: 0, scale: 0.56 },
    // 50 at 0.56 is 28 px on the frame: the compact status line stays readable on a phone.
    status: 50,
    timeline: { top: 668, height: 500 },
    footer: 64,
  },
} as const;

/** The hero's lines under the score scene, at scale 1. */
const HERO = { status: SCORE_SCENE_HEIGHT + 26, day: SCORE_SCENE_HEIGHT + 108 } as const;
/** How far the day line steps down when the status line above it is the larger one. */
const DAY_STEP = 1.3;

/** A lift of the scoring side's figure as its goal lands: up and back in 16 frames. */
const bump = (frame: number, at: number): number => {
  const t = (frame - at) / 16;
  return t <= 0 || t >= 1 ? 0 : Math.sin(Math.PI * t);
};

export function FullTimeResultFrame({
  canvas,
  props,
}: {
  canvas: Canvas;
  props: FullTimeResultProps;
}): ReactElement {
  const { frame, width } = canvas;
  const locale = props.locale;
  const fa = locale === 'fa';
  const words = RESULT_WORDS[locale];
  const L = isTall(canvas) ? LAYOUT.tall : LAYOUT.wide;
  const sides = sidesOf(props.home.colour, props.away.colour);
  // The whole list or none: the props have refused anything in between.
  const goals = props.goals !== null && props.goals.length > 0 ? props.goals : null;

  const settle = progress(frame, 0, RESULT_TIMING.settle);
  // With no timeline to make room for, the result stays where the poster put it.
  const rise = goals
    ? progress(frame, RESULT_TIMING.rise, RESULT_TIMING.riseFrames, EASE_IN_OUT)
    : 0;
  const scale = lerp(rise, L.poster.scale, L.compact.scale) * lerp(settle, 1.035, 1);
  const heroTop = L.hero + lerp(rise, L.poster.drop, L.compact.drop);

  const step = goals ? timelineStep(goals.length) : 0;
  const lift = (side: Side): number =>
    goals
      ? Math.max(
          0,
          ...goals.map((goal, i) =>
            goal.side === side ? bump(frame, RESULT_TIMING.timeline + i * step) : 0,
          ),
        )
      : 0;
  const double = props.score.home > 9 || props.score.away > 9;
  const figure = (side: Side): ReactElement => (
    <div style={{ transform: `scale(${1 + 0.14 * lift(side)})`, transformOrigin: '50% 60%' }}>
      {numberText(props.score[side], locale)}
    </div>
  );
  const eyebrow = [
    props.competition.name,
    ...(props.competition.round ? [props.competition.round] : []),
  ]
    .map((part) => pick(part, locale))
    .join(' · ');

  return (
    <Stage locale={locale}>
      <Split
        sides={sides}
        width={width}
        height={heroTop + (SCORE_SCENE_HEIGHT + 4) * scale}
        top={Math.round(width * 0.6)}
        bottom={Math.round(width * 0.4)}
        // Straight down the centre from just below the marks: never across a name (T-1937).
        bendAt={heroTop + (SCORE_SCENE.mark + 14) * scale}
        lineFrom={L.eyebrow + 52}
        locale={locale}
      />

      <Block top={L.header} style={row({ alignItems: 'center', justifyContent: 'space-between' })}>
        <Wordmark />
        <Chip text={words.chip} colour={NIGHT.text} locale={locale} />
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
        {eyebrow}
      </Block>

      <div
        style={column({
          position: 'absolute',
          insetBlockStart: heroTop,
          insetInline: 0,
          alignItems: 'center',
        })}
      >
        <div
          style={{
            position: 'relative',
            inlineSize: SCORE_SCENE.width,
            transform: `scale(${scale})`,
            transformOrigin: '50% 0%',
          }}
        >
          <ScoreScene
            home={props.home}
            away={props.away}
            sides={sides}
            locale={locale}
            centre={
              <div
                style={row({
                  alignItems: 'center',
                  gap: 8,
                  paddingInline: 16,
                  paddingBlock: 4,
                  borderRadius: 24,
                  background: NIGHT.canvas,
                  border: `4px solid ${NIGHT.accent}`,
                  fontFamily: fa ? PERSIAN : NARROW,
                  fontWeight: 700,
                  fontSize: double ? 84 : fa ? 100 : 120,
                  lineHeight: 1.08,
                  fontVariantNumeric: 'tabular-nums',
                })}
              >
                {figure('home')}
                <div style={{ color: NIGHT['text-muted'] }}>–</div>
                {figure('away')}
              </div>
            }
          />
          <div
            style={row({
              position: 'absolute',
              insetBlockStart: HERO.status,
              insetInline: 0,
              justifyContent: 'center',
            })}
          >
            <div
              style={row({
                alignItems: 'center',
                gap: 16,
                paddingInline: 22,
                paddingBlock: 6,
                borderRadius: 12,
                background: NIGHT.canvas,
                fontFamily: fa ? PERSIAN : MONO,
                fontSize: lerp(rise, 40, L.status),
                letterSpacing: fa ? 0 : 2,
              })}
            >
              {resultStatus(props, locale).map((part, i) => (
                <div key={part.label} style={row({ alignItems: 'center', gap: 16 })}>
                  {i > 0 && <div style={{ color: NIGHT.caption }}>·</div>}
                  <div>{part.label}</div>
                  {part.pair && (
                    <div style={row({ gap: 2 })}>
                      <div>{numberText(part.pair.home, locale)}</div>
                      <div>–</div>
                      <div>{numberText(part.pair.away, locale)}</div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
          <div
            style={{
              position: 'absolute',
              insetBlockStart: HERO.day + (lerp(rise, 40, L.status) - 40) * DAY_STEP,
              insetInline: 0,
              textAlign: 'center',
              fontSize: 40,
              fontWeight: 700,
              color: NIGHT['text-muted'],
            }}
          >
            {matchDayText(props.kickoff_at, locale)}
          </div>
        </div>
      </div>

      {goals && (
        <Block
          top={L.timeline.top}
          style={{ opacity: progress(frame, RESULT_TIMING.timeline - 6, 12) }}
        >
          <Timeline
            frame={frame - RESULT_TIMING.timeline}
            goals={goals}
            sides={sides}
            locale={locale}
            width={width - 2 * PAD}
            height={L.timeline.height}
          />
        </Block>
      )}

      <LabelScene canvas={canvas} locale={locale} bottom={L.footer + 22} />
      <RunRule canvas={canvas} bottom={L.footer} />
    </Stage>
  );
}

export function FullTimeResult(input: FullTimeResultProps): ReactElement {
  // Refused here as well as before the render: no path draws a forbidden clip.
  const props = parseClipProps<FullTimeResultProps>(input);
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  return (
    <FullTimeResultFrame canvas={{ frame, fps, width, height, durationInFrames }} props={props} />
  );
}
