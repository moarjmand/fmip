import { describe, expect, it } from 'vitest';
import { type StoryGoal, boxesMeet, goalAt, hundred, minuteBox, storyOf } from './social-story';

/** T-2215 (D-540): what the social cards draw is the match, minute by minute, and nothing else. */

const goal = (side: 'home' | 'away', minute: number, added: number | null = null): StoryGoal => ({
  side,
  minute,
  added,
});
const box = { width: 900, height: 400, extraTime: false };

describe('the steps of a match', () => {
  it('ends each line at its side’s goals, and starts both at none', () => {
    const story = storyOf([goal('away', 9), goal('away', 37)], box);
    expect(story.away).toHaveLength(6);
    expect(story.home).toHaveLength(2);
    // The away side holds the top, two goals up; the home side never leaves the floor.
    expect(story.away.at(-1)!.y).toBeCloseTo(5);
    expect(new Set(story.home.map((c) => c.y))).toEqual(new Set([395]));
    expect(story.away[1]!.x).toBeCloseTo(90);
    expect(story.dots.map((d) => d.label)).toEqual(['9′', '37′']);
  });

  it('places a period’s added time at that period’s end, and the match’s own past its last minute', () => {
    expect(goalAt(goal('home', 45, 3), 90)).toBe(45);
    expect(goalAt(goal('home', 90, 4), 90)).toBe(94);
    // With extra time the 90th minute is not the end.
    expect(goalAt(goal('home', 90, 4), 120)).toBe(90);
    expect(goalAt(goal('home', 120, 2), 120)).toBe(122);
    const story = storyOf([goal('home', 90, 4)], box);
    expect(story.dots[0]!.x).toBeLessThan(900);
    expect(story.dots[0]!.label).toBe('90+4′');
    expect(story.ticks.at(-1)).toMatchObject({ minute: 90 });
    expect(story.ticks.at(-1)!.x).toBeLessThan(900);
  });

  it('puts goals in order whatever order they came in, and draws none for a goalless match', () => {
    const story = storyOf([goal('home', 80), goal('home', 12), goal('home', 45, 2)], box);
    expect(story.dots.map((d) => d.label)).toEqual(['12′', '45+2′', '80′']);
    const none = storyOf([], box);
    expect(none.dots).toEqual([]);
    expect(none.home[0]!.y).not.toBe(none.away[0]!.y);
  });

  it('never writes two minutes over each other, and none off the page', () => {
    for (const [goals, extraTime] of [
      [[goal('home', 60), goal('away', 62)], false],
      [[goal('away', 60), goal('home', 60)], false],
      [[goal('home', 98), goal('away', 101)], true],
      [[goal('home', 88), goal('away', 90, 3)], false],
      [[goal('away', 1), goal('home', 3)], false],
      [
        [10, 30, 50, 70]
          .map((m) => goal('home', m))
          .concat([12, 55, 58].map((m) => goal('away', m))),
        false,
      ],
      [
        [4, 45, 62].map((m) => goal('home', m)).concat([goal('away', 45, 2), goal('away', 64)]),
        false,
      ],
    ] as const) {
      const { dots } = storyOf([...goals], { ...box, extraTime });
      const boxes = dots.map((dot) => minuteBox(dot, dot.place));
      boxes.forEach((a, i) => {
        expect(a.left, dots[i]!.label).toBeGreaterThanOrEqual(-40);
        expect(a.right, dots[i]!.label).toBeLessThanOrEqual(box.width + 40);
        boxes
          .slice(i + 1)
          .forEach((b, k) =>
            expect(boxesMeet(a, b), `${dots[i]!.label} and ${dots[i + 1 + k]!.label}`).toBe(false),
          );
      });
    }
  });

  it('names the extra time’s minutes', () => {
    const story = storyOf([goal('away', 111)], { ...box, extraTime: true });
    expect(story.ticks.map((t) => t.minute)).toEqual([0, 45, 90, 105, 120]);
  });

  it('writes a minute clear of its side’s next step and of the other side’s line', () => {
    const near = storyOf([goal('home', 50), goal('home', 52)], box);
    expect(near.dots.map((d) => d.place)).toEqual(['before', 'over']);
    const under = storyOf(
      [goal('away', 27), ...[5, 19, 51, 60, 70, 80, 85].map((m) => goal('home', m))],
      { ...box, height: 250 },
    );
    expect(under.dots.find((d) => d.label === '27′')!.place).toBe('under');
  });
});

describe('a hundred squares', () => {
  it('are always a hundred, the largest remainder rounding up', () => {
    expect(hundred({ home: 45.4, draw: 23.9, away: 30.7 })).toEqual({
      home: 45,
      draw: 24,
      away: 31,
    });
    for (const percent of [
      { home: 33.3, draw: 33.3, away: 33.3 },
      { home: 17.7, draw: 25.3, away: 57 },
      { home: 0.4, draw: 0.4, away: 99.2 },
      { home: 33, draw: 34, away: 33 },
    ]) {
      const { home, draw, away } = hundred(percent);
      expect(home + draw + away).toBe(100);
    }
  });
});
