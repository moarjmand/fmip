import type { ReactElement } from 'react';
import { Composition } from 'remotion';
import resultFixture from '../fixtures/full-time-result.json';
import previewFixture from '../fixtures/matchday-preview.json';
import { FullTimeResult } from './compositions/full-time-result.tsx';
import { MatchdayPreview } from './compositions/matchday-preview.tsx';
import { loadFonts } from './fonts.ts';
import { parseClipProps, type FullTimeResultProps } from './props.ts';
import { ASPECTS, CLIP, type Aspect } from './tokens.ts';

void loadFonts();

/** Each format's fixture is its default; a render passes its own props over it. */
const preview = parseClipProps(previewFixture);
const result = parseClipProps<FullTimeResultProps>(resultFixture);

/** One composition per format and aspect (D-454 point 10): 15 s at 30 frames a second. */
export function Root(): ReactElement {
  return (
    <>
      {(Object.keys(ASPECTS) as Aspect[]).map((aspect) => {
        const size = {
          width: ASPECTS[aspect].width,
          height: ASPECTS[aspect].height,
          fps: CLIP.fps,
          durationInFrames: CLIP.fps * CLIP.seconds,
        };
        return [
          <Composition
            key={`matchday-preview-${aspect}`}
            id={`matchday-preview-${aspect}`}
            component={MatchdayPreview}
            defaultProps={preview}
            {...size}
          />,
          <Composition
            key={`full-time-result-${aspect}`}
            id={`full-time-result-${aspect}`}
            component={FullTimeResult}
            defaultProps={result}
            {...size}
          />,
        ];
      })}
    </>
  );
}
