import type { ReactElement } from 'react';
import { Composition } from 'remotion';
import resultFixture from '../fixtures/full-time-result.json';
import previewFixture from '../fixtures/matchday-preview.json';
import weeklyFixture from '../fixtures/weekly-model-check.json';
import { COMPOSITIONS } from './compositions/index.tsx';
import { loadFonts } from './fonts.ts';
import { FORMATS, parseClipProps, type ClipFormat, type ClipProps } from './props.ts';
import { ASPECTS, CLIP, type Aspect } from './tokens.ts';

void loadFonts();

/** Each format's fixture is its default; a render passes its own props over it. */
const DEFAULTS: Record<ClipFormat, ClipProps> = {
  'matchday-preview': parseClipProps<ClipProps>(previewFixture),
  'full-time-result': parseClipProps<ClipProps>(resultFixture),
  'weekly-model-check': parseClipProps<ClipProps>(weeklyFixture),
};

/** One composition per format and aspect (D-454 point 10): 15 s at 30 frames a second. */
export function Root(): ReactElement {
  return (
    <>
      {FORMATS.flatMap((format) =>
        (Object.keys(ASPECTS) as Aspect[]).map((aspect) => (
          <Composition
            key={`${format}-${aspect}`}
            id={`${format}-${aspect}`}
            // Each component parses its own props and refuses another format's.
            component={COMPOSITIONS[format] as (props: ClipProps) => ReactElement}
            defaultProps={DEFAULTS[format]}
            width={ASPECTS[aspect].width}
            height={ASPECTS[aspect].height}
            fps={CLIP.fps}
            durationInFrames={CLIP.fps * CLIP.seconds}
          />
        )),
      )}
    </>
  );
}
