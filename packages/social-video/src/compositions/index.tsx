import type { ReactElement } from 'react';
import type { ClipFormat, ClipProps } from '../props.ts';
import type { Canvas } from '../scenes/kit.tsx';
import { FullTimeResult, FullTimeResultFrame } from './full-time-result.tsx';
import { MatchdayPreview, MatchdayPreviewFrame } from './matchday-preview.tsx';
import { WeeklyModelCheck, WeeklyModelCheckFrame } from './weekly-model-check.tsx';

/**
 * Every composition of the package, by format (T-1943). `root.tsx` registers
 * exactly these with Remotion and `label.spec.ts` holds each of them to the
 * label scene, so a format cannot be added to one and miss the other.
 */
export const COMPOSITIONS = {
  'matchday-preview': MatchdayPreview,
  'full-time-result': FullTimeResult,
  'weekly-model-check': WeeklyModelCheck,
} as const satisfies Record<ClipFormat, unknown>;

/** One frame of any format, as a plain function of the canvas and the props. */
export function ClipFrame({ canvas, props }: { canvas: Canvas; props: ClipProps }): ReactElement {
  switch (props.format) {
    case 'matchday-preview':
      return <MatchdayPreviewFrame canvas={canvas} props={props} />;
    case 'full-time-result':
      return <FullTimeResultFrame canvas={canvas} props={props} />;
    case 'weekly-model-check':
      return <WeeklyModelCheckFrame canvas={canvas} props={props} />;
    default: {
      const unknown: never = props;
      throw new Error(`No composition for ${JSON.stringify((unknown as ClipProps).format)}`);
    }
  }
}
