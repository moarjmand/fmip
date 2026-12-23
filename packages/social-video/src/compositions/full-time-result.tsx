import type { ReactElement } from 'react';
import { useCurrentFrame, useVideoConfig } from 'remotion';
import { sidesOf } from '../colours.ts';
import { parseClipProps, type FullTimeResultProps, type Side } from '../props.ts';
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
  row,
  type Canvas,
} from '../scenes/kit.tsx';
import { LabelScene } from '../scenes/label.tsx';
import { STEPS_SETTLED, Scorers, Steps, stepsHeight } from '../scenes/steps.tsx';
import { RESULT_WORDS, matchDayText, numberText, pick, resultStatus } from '../text.ts';
import { PAPER } from '../tokens.ts';

/**
 * Format 2, the full-time result (T-1936; «قصه‌ی بازی» since T-2216, D-540).
 * The first frame is already the whole result: the two teams, the final score
 * and how the match ended, worded as the result card words it. When every
 * goal's scorer is held, the teams rise and the match runs under them: each
 * side's line climbs a step a goal at its minute, with its scorer; otherwise
 * the score stands alone and nothing else is drawn. No prediction of any
 * product is on a frame (rule 6), and no crest, logo or photo (D-454 point 5).
 *
 * The score on every frame is the final one: the steps tell how it grew
 * beside it, the score itself is never counted up through states the match is
 * no longer in.
 */

export const RESULT_TIMING = { settle: 24, rise: 70, riseFrames: 34, steps: 100 } as const;
/** The first frame on which every goal is on the frame. */
export const RESULT_SETTLED = RESULT_TIMING.steps + STEPS_SETTLED;

const LAYOUT = {
  tall: {
    header: 200,
    where: 324,
    names: 380,
    drop: 250,
    row: { poster: 230, compact: 148 },
    name: { poster: 104, compact: 82 },
    figure: { poster: 240, compact: 150 },
    steps: 760,
    /** The steps and the scorers end above this. */
    end: 1510,
    tallest: 460,
    footer: 300,
  },
  wide: {
    header: 64,
    where: 182,
    names: 234,
    drop: 160,
    row: { poster: 200, compact: 122 },
    name: { poster: 100, compact: 74 },
    figure: { poster: 210, compact: 124 },
    steps: 552,
    end: 1192,
    tallest: 400,
    footer: 64,
  },
} as const;

export function FullTimeResultFrame({
  canvas,
  props,
}: {
  canvas: Canvas;
  props: FullTimeResultProps;
}): ReactElement {
  const { frame, width } = canvas;
  const locale = props.locale;
  const L = isTall(canvas) ? LAYOUT.tall : LAYOUT.wide;
  const inner = width - 2 * PAD;
  const sides = sidesOf(props.home.colour, props.away.colour);
  // The whole list or none: the props have refused anything in between.
  const goals = props.goals !== null && props.goals.length > 0 ? props.goals : null;

  const settle = progress(frame, 0, RESULT_TIMING.settle);
  // With no steps to make room for, the result stays where the poster put it.
  const rise = goals
    ? progress(frame, RESULT_TIMING.rise, RESULT_TIMING.riseFrames, EASE_IN_OUT)
    : 0;
  const figure = lerp(rise, L.figure.poster, L.figure.compact);
  const names = { home: pick(props.home.name, locale), away: pick(props.away.name, locale) };
  const double = props.score.home > 9 || props.score.away > 9;
  const size = nameSize(
    [names.home, names.away],
    inner - figure * (double ? 1.6 : 0.9),
    lerp(rise, L.name.poster, L.name.compact),
  );
  const side = (which: Side): ReactElement => (
    <div
      style={row({
        blockSize: lerp(rise, L.row.poster, L.row.compact),
        alignItems: 'center',
        justifyContent: 'space-between',
        color: sides[which],
        lineHeight: 1,
        whiteSpace: 'nowrap',
        ...heavyOf(locale),
      })}
    >
      <div style={{ fontSize: size }}>{names[which]}</div>
      <div style={{ fontSize: figure }}>{numberText(props.score[which], locale)}</div>
    </div>
  );
  const status = resultStatus(props, locale);

  const rows = goals
    ? Math.max(
        goals.filter((goal) => goal.side === 'home').length,
        goals.filter((goal) => goal.side === 'away').length,
      )
    : 0;
  const scorerSize = rows <= 3 ? 36 : rows <= 5 ? 31 : rows <= 8 ? 27 : 23;
  const scorers = rows * (scorerSize * 1.2 + 6);
  const height = Math.round(
    Math.max(120, Math.min(L.tallest, L.end - L.steps - stepsHeight(0) - 18 - scorers)),
  );

  return (
    <Stage locale={locale}>
      <Header top={L.header} chip={RESULT_WORDS[locale].chip} colour={PAPER.text} locale={locale} />
      <Where
        top={L.where}
        parts={[props.competition.name, props.competition.round]
          .filter((part) => part !== null)
          .map((part) => pick(part, locale))}
        locale={locale}
      />

      <Block
        top={L.names + lerp(rise, L.drop, 0)}
        style={column({ opacity: lerp(settle, 0.94, 1) })}
      >
        {side('home')}
        {side('away')}
        <div
          style={row({
            alignItems: 'baseline',
            // Extra time, a shoot-out and the half-time score together take a second line on the poster.
            flexWrap: 'wrap',
            gap: '0 14px',
            marginBlockStart: lerp(rise, 30, 4),
            fontSize: lerp(rise, 44, 34),
            fontWeight: 700,
            lineHeight: 1.3,
          })}
        >
          <div>{matchDayText(props.kickoff_at, locale)}</div>
          {status.map((part) => (
            <div key={part.label} style={row({ alignItems: 'baseline', gap: 14 })}>
              <div style={{ color: PAPER['text-muted'] }}>·</div>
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
      </Block>

      {goals && (
        <Block
          top={L.steps}
          style={column({ gap: 18, opacity: progress(frame, RESULT_TIMING.steps - 6, 12) })}
        >
          <Steps
            frame={frame - RESULT_TIMING.steps}
            goals={goals}
            extraTime={props.after_extra_time}
            sides={sides}
            locale={locale}
            width={inner}
            height={height}
          />
          <Scorers
            frame={frame - RESULT_TIMING.steps}
            goals={goals}
            extraTime={props.after_extra_time}
            sides={sides}
            locale={locale}
            width={inner}
            size={scorerSize}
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
