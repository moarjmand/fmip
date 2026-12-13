import type { ReactElement } from 'react';
import { interpolateColors } from 'remotion';
import { needsEdge, type Sides } from '../colours.ts';
import type { ClipLocale, Outcome } from '../props.ts';
import { WORDS, shareDecimals, shareRank, shareText } from '../text.ts';
import { NARROW, NIGHT, PERSIAN } from '../tokens.ts';
import { EASE_BACK, EASE_IN_OUT, column, lerp, progress, receiptOf, row } from './kit.tsx';

/**
 * The probability bar (T-1935): the model's three shares as one bar that
 * fills, each segment in its side's colour with the draw neutral, and under
 * it the three figures counting up with their segment. When the bar is full
 * the largest share takes the model's turquoise (rule 6: the colour of the
 * model's words and nothing else's) and the others step back.
 *
 * The figures are the stored forecast's, printed as the card prints them
 * (rule 5): one decimal when any share has one. At and after `at.rank` the
 * count-up has ended and every figure is exactly its share.
 */

const OUTCOMES = ['home', 'draw', 'away'] as const;
const ALIGN = ['flex-start', 'center', 'flex-end'] as const;
const TEXT_ALIGN = ['start', 'center', 'end'] as const;
const ORIGIN = ['0% 100%', '50% 100%', '100% 100%'] as const;
const ORIGIN_RTL = ['100% 100%', '50% 100%', '0% 100%'] as const;
const GAP = 6;

/** When the bar's parts move, in frames from the scene's own start. */
export const BAR_TIMING = {
  track: 0,
  fill: { home: 20, draw: 50, away: 80 },
  fillFrames: 45,
  rank: 150,
  rankFrames: 24,
} as const;
/** The first frame, from the scene's start, on which every figure is final. */
export const BAR_SETTLED = BAR_TIMING.fill.away + BAR_TIMING.fillFrames;

export function ProbabilityBar({
  frame,
  percent,
  sides,
  names,
  locale,
  width,
  scale = 1,
}: {
  /** Frames since the scene began; negative before it. */
  frame: number;
  percent: Record<Outcome, number>;
  sides: Sides;
  /** What each share is of: the two teams' names and the draw's word. */
  names: Record<Outcome, string>;
  locale: ClipLocale;
  width: number;
  scale?: number;
}): ReactElement {
  const fa = locale === 'fa';
  const decimals = shareDecimals(percent);
  const fill = (outcome: Outcome): number =>
    progress(frame, BAR_TIMING.fill[outcome], BAR_TIMING.fillFrames, EASE_IN_OUT);
  const ranked = progress(frame, BAR_TIMING.rank, BAR_TIMING.rankFrames);
  const landed = progress(frame, BAR_TIMING.rank, BAR_TIMING.rankFrames, EASE_BACK);
  const barHeight = Math.round(64 * scale);
  const inner = width - 2 * GAP;

  return (
    <div style={column({ inlineSize: width, gap: Math.round(26 * scale) })}>
      <div
        style={row({
          inlineSize: width,
          blockSize: barHeight,
          gap: GAP,
          borderRadius: 16,
          background: NIGHT.surface,
          boxShadow: `inset 0 0 0 2px ${NIGHT.border}`,
          overflow: 'hidden',
          opacity: progress(frame, BAR_TIMING.track, 14),
        })}
      >
        {OUTCOMES.map((outcome) => {
          const colour = sides.bar[outcome];
          return (
            <div
              key={outcome}
              style={{
                inlineSize: (inner * percent[outcome] * fill(outcome)) / 100,
                blockSize: '100%',
                background: colour,
                // An inset shadow, not a border: an empty segment then shows nothing at all.
                boxShadow: needsEdge(colour) ? `inset 0 0 0 4px ${NIGHT['text-muted']}` : undefined,
              }}
            />
          );
        })}
      </div>
      <div style={row({ inlineSize: width })}>
        {OUTCOMES.map((outcome, i) => {
          const first = shareRank(percent, outcome) === 1;
          const colour = sides.bar[outcome];
          return (
            <div
              key={outcome}
              style={column({
                flexGrow: 1,
                flexBasis: 0,
                alignItems: ALIGN[i],
                gap: Math.round(10 * scale),
                opacity: progress(frame, BAR_TIMING.fill[outcome] - 8, 14),
              })}
            >
              <div
                style={row({
                  alignItems: 'flex-start',
                  fontFamily: fa ? PERSIAN : NARROW,
                  fontWeight: 700,
                  fontVariantNumeric: 'tabular-nums',
                  color: interpolateColors(
                    ranked,
                    [0, 1],
                    [NIGHT.text, first ? NIGHT.model : NIGHT['text-muted']],
                  ),
                  transform: `scale(${first ? lerp(landed, 1, 1.06) : lerp(ranked, 1, 0.94)})`,
                  transformOrigin: (fa ? ORIGIN_RTL : ORIGIN)[i],
                })}
              >
                {/* Persian figures are wider (five glyphs and the momayyez). */}
                <div style={{ fontSize: Math.round((fa ? 84 : 124) * scale), lineHeight: 1 }}>
                  {shareText(percent[outcome] * fill(outcome), decimals, locale)}
                </div>
                <div
                  style={{
                    fontSize: Math.round((fa ? 40 : 52) * scale),
                    marginBlockStart: Math.round(10 * scale),
                    lineHeight: 1,
                  }}
                >
                  {WORDS[locale].percent}
                </div>
              </div>
              <div style={row({ alignItems: 'center', gap: 12, maxInlineSize: 300 })}>
                <div
                  style={{
                    inlineSize: 22,
                    blockSize: 22,
                    flexShrink: 0,
                    boxSizing: 'border-box',
                    borderRadius: 6,
                    background: colour,
                    border: needsEdge(colour) ? `2px solid ${NIGHT['text-muted']}` : undefined,
                  }}
                />
                <div
                  style={{
                    fontFamily: receiptOf(locale),
                    fontSize: Math.round((fa ? 30 : 26) * Math.max(scale, 0.9)),
                    lineHeight: 1.2,
                    color: NIGHT['text-muted'],
                    textAlign: TEXT_ALIGN[i],
                    textTransform: 'uppercase',
                  }}
                >
                  {names[outcome]}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
