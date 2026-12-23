import { describe, expect, it } from 'vitest';
import * as clips from './story.ts';
import { drawnTo } from './scenes/steps.tsx';

// T-2216: the clips' geometry is the social cards' own, so a clip and a card of one match agree.
// By a name TypeScript does not follow: the web app is outside this package's own files.
const theirs = new URL('../../../apps/web/src/lib/social-story.ts', import.meta.url).href;
const cards = (await import(theirs)) as typeof clips;

const goal = (side: 'home' | 'away', minute: number, added: number | null = null) => ({
  side,
  minute,
  added,
});
const MATCHES = [
  [],
  [goal('away', 9), goal('away', 37)],
  [goal('home', 4), goal('home', 45, 2), goal('away', 52), goal('away', 61)],
  [goal('home', 90, 4), goal('home', 50), goal('home', 52), goal('away', 27)],
];

describe("the clips' story", () => {
  it('is the cards’ story, match for match', () => {
    for (const goals of MATCHES)
      for (const extraTime of [false, true]) {
        const box = { width: 900, height: 400, extraTime };
        expect(clips.storyOf(goals, box)).toEqual(cards.storyOf(goals, box));
      }
    for (const percent of [
      { home: 24.8, draw: 35.2, away: 40 },
      { home: 33.3, draw: 33.3, away: 33.3 },
      { home: 0.4, draw: 0.4, away: 99.2 },
    ])
      expect(clips.hundred(percent)).toEqual(cards.hundred(percent));
  });

  it('draws a line only as far as the minute it has reached', () => {
    const { away } = clips.storyOf(MATCHES[1]!, { width: 900, height: 400, extraTime: false });
    expect(drawnTo(away, 45)).toEqual([away[0], { x: 45, y: away[0]!.y }]);
    expect(drawnTo(away, 100).at(-1)).toEqual({ x: 100, y: away[2]!.y });
    expect(drawnTo(away, 900).at(-1)).toEqual(away.at(-1));
  });
});
