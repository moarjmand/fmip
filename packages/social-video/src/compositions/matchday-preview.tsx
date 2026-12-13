import type { ReactElement } from 'react';
import { useCurrentFrame, useVideoConfig } from 'remotion';
import { sidesOf } from '../colours.ts';
import { DISCLOSURE, parseClipProps, type MatchdayPreviewProps, type Outcome } from '../props.ts';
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
import { BAR_SETTLED, BAR_TIMING, ProbabilityBar } from '../scenes/probability-bar.tsx';
import { SCORE_SCENE, SCORE_SCENE_HEIGHT, ScoreScene } from '../scenes/score.tsx';
import { WORDS, computedText, countdownText, kickOffText, pick } from '../text.ts';
import { MONO, NIGHT, PERSIAN } from '../tokens.ts';

/**
 * Format 1, the matchday preview (T-1935): the statistical model's three
 * probabilities for one fixture. Type, numbers, a bar, the clubs' colours and
 * the wordmark -- no crest, logo or photo (D-454 point 5). Turquoise is the
 * model's colour and nothing else's (rule 6), and the model is named on the
 * frame with its version from the first frame to the last.
 *
 * The clip in three beats. The first frame is already a whole poster: the two
 * teams, the competition, the kick-off and what the clip is. Then the teams
 * rise to make room and the model's bar fills, the figures counting up with
 * it. Then the largest share takes the model's colour and the frame holds.
 *
 * `MatchdayPreviewFrame` is a plain function of the canvas (the frame number
 * and the size) and the props; `MatchdayPreview` only hands it Remotion's
 * frame. No clock, no randomness, no spring with hidden state.
 */

/** When each beat begins, in frames at 30 a second. */
export const PREVIEW_TIMING = {
  settle: 24,
  rise: 78,
  riseFrames: 34,
  bar: 100,
} as const;
/** The first frame on which the three figures are the stored forecast's. */
export const PREVIEW_SETTLED = PREVIEW_TIMING.bar + BAR_SETTLED;

/** Where the parts stand, by aspect: every number a distance from the top in pixels. */
const LAYOUT = {
  tall: {
    header: 200,
    eyebrow: 300,
    hero: 392,
    /** The hero as a poster: lower and larger. */
    poster: { drop: 150, scale: 1 },
    compact: { drop: 0, scale: 0.74 },
    forecast: 1010,
    bar: 1.15,
    receipt: 1400,
    footer: 300,
  },
  wide: {
    header: 64,
    eyebrow: 152,
    hero: 222,
    poster: { drop: 150, scale: 0.86 },
    compact: { drop: 0, scale: 0.56 },
    forecast: 668,
    bar: 0.96,
    receipt: 1040,
    footer: 64,
  },
} as const;

/** The hero's own height at scale 1: the score scene, the kick-off line and the countdown. */
const HERO = { kickOff: SCORE_SCENE_HEIGHT + 30, countdown: SCORE_SCENE_HEIGHT + 122 } as const;

export function MatchdayPreviewFrame({
  canvas,
  props,
}: {
  canvas: Canvas;
  props: MatchdayPreviewProps;
}): ReactElement {
  const { frame, width } = canvas;
  const locale = props.locale;
  const fa = locale === 'fa';
  const words = WORDS[locale];
  const L = isTall(canvas) ? LAYOUT.tall : LAYOUT.wide;
  const sides = sidesOf(props.home.colour, props.away.colour);
  const { model } = props.prediction;

  // The poster eases a touch closer over the first second, then rises.
  const settle = progress(frame, 0, PREVIEW_TIMING.settle);
  const rise = progress(frame, PREVIEW_TIMING.rise, PREVIEW_TIMING.riseFrames, EASE_IN_OUT);
  const scale = lerp(rise, L.poster.scale, L.compact.scale) * lerp(settle, 1.035, 1);
  const drop = lerp(rise, L.poster.drop, L.compact.drop);
  const heroTop = L.hero + drop;

  const names: Record<Outcome, string> = {
    home: pick(props.home.name, locale),
    draw: words.draw,
    away: pick(props.away.name, locale),
  };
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
        locale={locale}
      />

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
                  inlineSize: 96,
                  blockSize: 96,
                  borderRadius: '50%',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: NIGHT.canvas,
                  border: `3px solid ${NIGHT.accent}`,
                  fontSize: 44,
                  fontWeight: 800,
                  color: NIGHT.text,
                })}
              >
                {words.versus}
              </div>
            }
          />
          <div
            style={{
              position: 'absolute',
              insetBlockStart: HERO.kickOff,
              insetInline: 0,
              textAlign: 'center',
              fontSize: 52,
              fontWeight: 700,
            }}
          >
            {kickOffText(props.kickoff_at, locale)}
          </div>
          <div
            style={row({
              position: 'absolute',
              insetBlockStart: HERO.countdown,
              insetInline: 0,
              alignItems: 'baseline',
              justifyContent: 'center',
              gap: 22,
            })}
          >
            <div
              style={{
                fontFamily: receiptOf(locale),
                fontSize: 30,
                color: NIGHT['text-muted'],
                letterSpacing: fa ? 0 : 1,
              }}
            >
              {fa ? words.countdown : words.countdown.toLocaleUpperCase('en')}
            </div>
            <div
              dir="ltr"
              style={{
                fontFamily: fa ? PERSIAN : MONO,
                fontSize: 68,
                fontWeight: fa ? 700 : 400,
                lineHeight: 1,
                fontVariantNumeric: 'tabular-nums',
                color: NIGHT.accent,
              }}
            >
              {countdownText(props, frame, canvas.fps, locale)}
            </div>
          </div>
        </div>
      </div>

      <Block
        top={L.forecast}
        style={{
          opacity: progress(frame, PREVIEW_TIMING.bar + BAR_TIMING.track, 14),
          transform: `translateY(${lerp(progress(frame, PREVIEW_TIMING.bar, 20), 36, 0)}px)`,
        }}
      >
        <ProbabilityBar
          frame={frame - PREVIEW_TIMING.bar}
          percent={props.prediction.percent}
          sides={sides}
          names={names}
          locale={locale}
          width={width - 2 * PAD}
          scale={L.bar}
        />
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
          {`${model.name}@${model.version}`}
        </div>
        <div
          dir="ltr"
          style={{ fontSize: 23, color: NIGHT.caption, textAlign: fa ? 'end' : 'start' }}
        >
          {computedText(model.computed_at)}
        </div>
      </Block>

      <div
        style={{
          position: 'absolute',
          insetInline: PAD,
          insetBlockEnd: L.footer + 22,
          fontFamily: receiptOf(locale),
          fontSize: fa ? 26 : 22,
          color: NIGHT.caption,
        }}
      >
        {pick(DISCLOSURE, locale)}
      </div>
      <RunRule canvas={canvas} bottom={L.footer} />
    </Stage>
  );
}

export function MatchdayPreview(input: MatchdayPreviewProps): ReactElement {
  // Refused here as well as before the render: no path draws a forbidden clip.
  const props = parseClipProps(input);
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  return (
    <MatchdayPreviewFrame canvas={{ frame, fps, width, height, durationInFrames }} props={props} />
  );
}
