import type { ReactElement } from 'react';
import { interpolateColors } from 'remotion';
import { DISCLOSURE, type ClipLocale } from '../props.ts';
import { pick } from '../text.ts';
import { PAPER } from '../tokens.ts';
import { PAD, lerp, progress, receiptOf, row, type Canvas } from './kit.tsx';

/**
 * The label scene (T-1943, D-454's open question 2): every clip ends with one
 * line saying what it is. The line is the constant `DISCLOSURE` (never a
 * prop, T-2120), quiet at the foot of the frame from the first frame, and in
 * the clip's last seconds it is the thing that moves: a saffron rule draws in
 * above it and the line grows to the frame's ink, so the clip closes on it.
 *
 * No clip holds generated imagery, so no network's AI label is set; this
 * line says what the clip is: a graphic made automatically from our data.
 *
 * `labelProblems` is what `label.spec.ts` holds every composition to.
 */

/** How long before the end the label takes the frame, in frames. */
export const LABEL_FRAMES = 75;
/** The attribute a frame's label carries, so a spec can find it. */
export const LABEL_MARK = 'data-scene="label"';

export function LabelScene({
  canvas,
  locale,
  bottom,
}: {
  canvas: Canvas;
  locale: ClipLocale;
  /** The distance of the line's foot from the frame's bottom edge. */
  bottom: number;
}): ReactElement {
  const fa = locale === 'fa';
  const closing = progress(canvas.frame, canvas.durationInFrames - LABEL_FRAMES, 24);
  return (
    <div
      data-scene="label"
      style={{
        position: 'absolute',
        insetInline: PAD,
        insetBlockEnd: bottom,
      }}
    >
      <div
        style={row({
          blockSize: 3,
          marginBlockEnd: 14,
          opacity: closing,
        })}
      >
        <div
          style={{
            inlineSize: `${lerp(closing, 0, 100)}%`,
            background: PAPER.accent,
            borderRadius: 2,
          }}
        />
      </div>
      <div
        style={{
          fontFamily: receiptOf(locale),
          fontSize: lerp(closing, fa ? 26 : 22, fa ? 36 : 31),
          lineHeight: 1.2,
          color: interpolateColors(closing, [0, 1], [PAPER['text-muted'], PAPER.text]),
        }}
      >
        {pick(DISCLOSURE, locale)}
      </div>
    </div>
  );
}

/**
 * Why a frame's markup does not end a clip properly; empty when it does. The
 * label must be on the frame once, hold the constant line of the frame's
 * language and nothing else, and not be hidden.
 */
export function labelProblems(markup: string, locale: ClipLocale): string[] {
  const starts = [...markup.matchAll(/<div data-scene="label"[^>]*>/g)];
  if (starts.length === 0) return ['no label scene on the frame'];
  if (starts.length > 1) return ['more than one label scene on the frame'];
  const open = starts[0]!;
  // The scene's own markup: from its opening tag to the `</div>` that closes it.
  let depth = 1;
  let end = open.index + open[0].length;
  const tags = /<div\b|<\/div>/g;
  tags.lastIndex = end;
  for (let tag = tags.exec(markup); tag && depth > 0; tag = tags.exec(markup)) {
    depth += tag[0] === '</div>' ? -1 : 1;
    end = tag.index;
  }
  const text = markup
    .slice(open.index + open[0].length, end)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const problems: string[] = [];
  if (text !== pick(DISCLOSURE, locale))
    problems.push(`the label reads "${text}", not the constant line`);
  if (/(opacity:0(\.0+)?|display:none|visibility:hidden)[;"]/.test(open[0]))
    problems.push('the label is hidden');
  return problems;
}
