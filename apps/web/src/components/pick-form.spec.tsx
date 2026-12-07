import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { type Describable, PickForm, controlNames, tie, untie } from './pick-form';

/**
 * A refused field's error is tied to its control (T-2032,
 * des-2026-12-06-02): the controls are the server's markup, so the form marks
 * them after each answer. A stand-in element is enough to prove the wiring;
 * the effect only finds the controls by name and calls these.
 */
class Element implements Describable {
  readonly attributes = new Map<string, string>();
  constructor(initial: Record<string, string> = {}) {
    for (const [name, value] of Object.entries(initial)) this.attributes.set(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
}

describe('PickForm field errors', () => {
  it('ties the exact score to both goal boxes, and any other field to its own control', () => {
    expect(controlNames('score')).toEqual(['score_home', 'score_away']);
    expect(controlNames('confidence')).toEqual(['confidence']);
    expect(controlNames('reason_tags')).toEqual(['reason_tags']);
  });

  it('marks a refused control invalid and names its error, keeping what it named before', () => {
    const goals = new Element({ 'aria-describedby': 'goals-hint' });
    tie(goals, 'pick-error-r1-score');
    expect(goals.getAttribute('aria-invalid')).toBe('true');
    expect(goals.getAttribute('aria-describedby')).toBe('goals-hint pick-error-r1-score');
    // A second refusal of the same field does not name the error twice.
    tie(goals, 'pick-error-r1-score');
    expect(goals.getAttribute('aria-describedby')).toBe('goals-hint pick-error-r1-score');
  });

  it('clears its own marks once the field is accepted, and only its own', () => {
    const goals = new Element({ 'aria-describedby': 'goals-hint' });
    tie(goals, 'pick-error-r1-score');
    untie(goals, 'pick-error-r1-');
    expect(goals.getAttribute('aria-invalid')).toBeNull();
    expect(goals.getAttribute('aria-describedby')).toBe('goals-hint');

    const bare = new Element();
    tie(bare, 'pick-error-r1-score');
    untie(bare, 'pick-error-r1-');
    expect(bare.getAttribute('aria-describedby')).toBeNull();
  });

  it('draws nothing of its own before an answer', () => {
    const html = renderToStaticMarkup(
      <PickForm action={async () => null} testId="pick-detail-form">
        <input type="number" name="score_home" />
      </PickForm>,
    );
    expect(html).not.toContain('aria-invalid');
    expect(html).not.toContain('role="alert"');
    expect(html).toContain('name="score_home"');
  });
});
