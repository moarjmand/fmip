import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GoalMark } from './goal-mark';

describe('GoalMark (T-2295, D-581)', () => {
  const draw = (kind: Parameters<typeof GoalMark>[0]['kind']) =>
    renderToStaticMarkup(<GoalMark kind={kind} />);

  it('is a ball for a goal and a scored penalty, and another shape for the two others', () => {
    const shape = (html: string) => html.replace(/data-goal-mark="[^"]+"/, '');
    expect(shape(draw('goal'))).toBe(shape(draw('penalty_goal')));
    expect(draw('own_goal')).toContain('stroke-dasharray');
    const shapes = (['goal', 'own_goal', 'penalty_missed'] as const).map((k) => shape(draw(k)));
    expect(new Set(shapes).size).toBe(3);
  });

  it('is decoration in the ink of its place', () => {
    expect(draw('goal')).toContain('aria-hidden="true"');
    expect(draw('goal')).toContain('stroke="currentColor"');
    expect(draw('goal')).not.toMatch(/accent|danger|success|live/);
  });

  it('is what the timeline, its axis and the line-ups draw', () => {
    for (const file of ['match-incidents', 'match-key-events', 'match-stats-panels'])
      expect(readFileSync(join(__dirname, `${file}.tsx`), 'utf8')).toContain('<GoalMark');
  });
});
