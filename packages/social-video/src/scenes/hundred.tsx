import type { ReactElement } from 'react';
import type { Sides } from '../colours.ts';
import type { ClipLocale, Outcome } from '../props.ts';
import { hundred } from '../story.ts';
import { WORDS, shareDecimals, shareText } from '../text.ts';
import { NARROW, PAPER, PERSIAN } from '../tokens.ts';
import { EASE_IN_OUT, column, faceOf, progress, row } from './kit.tsx';

/**
 * The hundred squares (T-2216, D-540): the model's three shares as a hundred
 * matches, twenty to a row, filling a column at a time, home's first, the
 * draw's, the away's; under them the three figures counting up with their
 * squares. The figures are the stored forecast's, printed as the card prints
 * them (rule 5): one decimal when any share has one. From `HUNDRED_SETTLED`
 * on, every figure is exactly its share.
 */

const OUTCOMES = ['home', 'draw', 'away'] as const;
const ALIGN = ['flex-start', 'center', 'flex-end'] as const;
const TEXT_ALIGN = ['start', 'center', 'end'] as const;
const COLUMNS = 20;
const GAP = 7;

/** When each outcome's squares fill, in frames from the scene's own start. */
export const HUNDRED_TIMING = {
  fill: { home: 20, draw: 50, away: 80 },
  fillFrames: 45,
} as const;
/** The first frame, from the scene's start, on which every figure is final. */
export const HUNDRED_SETTLED = HUNDRED_TIMING.fill.away + HUNDRED_TIMING.fillFrames;

export function Hundred({
  frame,
  percent,
  sides,
  names,
  locale,
  width,
}: {
  /** Frames since the scene began; negative before it. */
  frame: number;
  percent: Record<Outcome, number>;
  sides: Sides;
  /** What each share is of: the two teams' names and the draw's word. */
  names: Record<Outcome, string>;
  locale: ClipLocale;
  width: number;
}): ReactElement {
  const fa = locale === 'fa';
  const decimals = shareDecimals(percent);
  const squares = hundred(percent);
  const fill = (outcome: Outcome): number =>
    progress(frame, HUNDRED_TIMING.fill[outcome], HUNDRED_TIMING.fillFrames, EASE_IN_OUT);
  const cell = (width - GAP * (COLUMNS - 1)) / COLUMNS;
  const cells = OUTCOMES.flatMap((outcome) =>
    Array.from({ length: squares[outcome] }, (_, i) =>
      i < Math.round(squares[outcome] * fill(outcome)) ? sides[outcome] : PAPER.border,
    ),
  );

  return (
    <div style={column({ inlineSize: width, gap: 26 })}>
      <div style={{ fontFamily: faceOf(locale), fontSize: 32, color: PAPER['text-muted'] }}>
        {WORDS[locale].hundred}
      </div>
      <div
        style={{
          display: 'grid',
          gridAutoFlow: 'column',
          gridTemplateRows: `repeat(5, ${cell}px)`,
          gridAutoColumns: cell,
          gap: GAP,
        }}
      >
        {cells.map((colour, i) => (
          <div key={i} style={{ borderRadius: 7, background: colour }} />
        ))}
      </div>
      <div style={row({ inlineSize: width, gap: 20 })}>
        {OUTCOMES.map((outcome, i) => (
          <div
            key={outcome}
            style={column({
              flexGrow: 1,
              flexBasis: 0,
              alignItems: ALIGN[i],
              gap: 8,
              opacity: progress(frame, HUNDRED_TIMING.fill[outcome] - 8, 14),
            })}
          >
            <div
              style={row({
                alignItems: 'baseline',
                fontFamily: fa ? PERSIAN : NARROW,
                fontWeight: 700,
                fontVariantNumeric: 'tabular-nums',
                lineHeight: 1,
                color: outcome === 'draw' ? PAPER['text-muted'] : sides[outcome],
              })}
            >
              {/* Persian figures are wider (five glyphs and the momayyez). */}
              <div style={{ fontSize: fa ? 72 : 92 }}>
                {shareText(percent[outcome] * fill(outcome), decimals, locale)}
              </div>
              <div style={{ fontSize: fa ? 38 : 46 }}>{WORDS[locale].percent}</div>
            </div>
            <div
              style={{
                fontFamily: faceOf(locale),
                fontSize: Array.from(names[outcome]).length > 14 ? 27 : 32,
                fontWeight: 700,
                lineHeight: 1.2,
                textAlign: TEXT_ALIGN[i],
              }}
            >
              {names[outcome]}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
