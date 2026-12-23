import type { ReactElement } from 'react';
import { useCurrentFrame, useVideoConfig } from 'remotion';
import { sidesOf } from '../colours.ts';
import { parseClipProps, type MatchdayPreviewProps, type Outcome } from '../props.ts';
import { HUNDRED_SETTLED, Hundred } from '../scenes/hundred.tsx';
import {
  Block,
  EASE_IN_OUT,
  Header,
  PAD,
  RunRule,
  Stage,
  Where,
  column,
  heavyOf,
  isTall,
  lerp,
  nameSize,
  progress,
  type Canvas,
} from '../scenes/kit.tsx';
import { LabelScene } from '../scenes/label.tsx';
import { WORDS, computedText, kickOffText, pick } from '../text.ts';
import { MONO, PAPER } from '../tokens.ts';

/**
 * Format 1, the matchday preview (T-1935; «قصه‌ی بازی» since T-2216, D-540):
 * the statistical model's three probabilities for one fixture, as a hundred
 * squares shared between them. Type, numbers and the clubs' colours on the
 * light ground -- no crest, logo or photo (D-454 point 5). Turquoise is the
 * model's words and nothing else's (rule 6), and the model is named on the
 * frame with its version from the first frame to the last.
 *
 * The clip in three beats. The first frame is already a whole poster: the two
 * teams, the competition, the kick-off and what the clip is. Then the teams
 * rise to make room and the squares fill, the figures counting up with them.
 * Then the frame holds.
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
  squares: 100,
} as const;
/** The first frame on which the three figures are the stored forecast's. */
export const PREVIEW_SETTLED = PREVIEW_TIMING.squares + HUNDRED_SETTLED;

/** Where the parts stand, by aspect: every number a distance from the top in pixels. */
const LAYOUT = {
  tall: {
    header: 200,
    where: 324,
    names: 384,
    /** The names as a poster stand this much lower, and larger. */
    drop: 240,
    size: { poster: 128, compact: 104 },
    kickOff: 46,
    squares: 830,
    receipt: 1392,
    footer: 300,
  },
  wide: {
    header: 64,
    where: 182,
    names: 236,
    drop: 200,
    size: { poster: 120, compact: 88 },
    kickOff: 42,
    squares: 556,
    receipt: 1050,
    footer: 64,
  },
} as const;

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

  // The poster eases a touch closer over the first second, then rises. No
  // countdown (T-2142): a clip is rendered hours before it is published.
  const settle = progress(frame, 0, PREVIEW_TIMING.settle);
  const rise = progress(frame, PREVIEW_TIMING.rise, PREVIEW_TIMING.riseFrames, EASE_IN_OUT);

  const names: Record<Outcome, string> = {
    home: pick(props.home.name, locale),
    draw: words.draw,
    away: pick(props.away.name, locale),
  };
  const size = nameSize(
    [names.home, names.away],
    width - 2 * PAD,
    lerp(rise, L.size.poster, L.size.compact),
  );

  return (
    <Stage locale={locale}>
      <Header top={L.header} chip={words.chip} colour={PAPER.model} locale={locale} />
      <Where
        top={L.where}
        parts={[props.competition.name, props.competition.round]
          .filter((part) => part !== null)
          .map((part) => pick(part, locale))}
        locale={locale}
      />

      <Block
        top={L.names + lerp(rise, L.drop, 0)}
        style={column({ gap: 24, opacity: lerp(settle, 0.94, 1) })}
      >
        <div style={{ ...heavyOf(locale), fontSize: size, lineHeight: 1.12 }}>
          <div style={{ color: sides.home }}>{names.home}</div>
          <div style={{ color: sides.away }}>{names.away}</div>
        </div>
        <div style={{ fontSize: L.kickOff, fontWeight: 700 }}>
          {kickOffText(props.kickoff_at, locale)}
        </div>
      </Block>

      <Block
        top={L.squares}
        style={{
          opacity: progress(frame, PREVIEW_TIMING.squares, 14),
          transform: `translateY(${lerp(progress(frame, PREVIEW_TIMING.squares, 20), 36, 0)}px)`,
        }}
      >
        <Hundred
          frame={frame - PREVIEW_TIMING.squares}
          percent={props.prediction.percent}
          sides={sides}
          names={names}
          locale={locale}
          width={width - 2 * PAD}
        />
      </Block>

      <Block
        top={L.receipt}
        style={column({
          gap: 10,
          paddingBlockStart: 22,
          borderBlockStart: `2px solid ${PAPER.border}`,
          fontFamily: MONO,
        })}
      >
        <div
          dir="ltr"
          style={{ fontSize: 32, color: PAPER.model, textAlign: fa ? 'end' : 'start' }}
        >
          {`${model.name}@${model.version}`}
        </div>
        <div
          dir="ltr"
          style={{ fontSize: 23, color: PAPER['text-muted'], textAlign: fa ? 'end' : 'start' }}
        >
          {computedText(model.computed_at)}
        </div>
      </Block>

      <LabelScene canvas={canvas} locale={locale} bottom={L.footer + 22} />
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
