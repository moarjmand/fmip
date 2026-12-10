import { describe, expect, it } from 'vitest';
import { ANSWER_WINDOW_MINUTES, AnswerWindow } from './internal/answer-window';

const START = new Date('2026-12-10T12:00:00Z');
const at = (minutes: number, seconds = 0): Date =>
  new Date(START.getTime() + minutes * 60_000 + seconds * 1000);

describe('the answer window (T-2070, D-507)', () => {
  it('counts every answer, its 5xx and its 503s per minute', () => {
    const w = new AnswerWindow(START);
    for (const status of [200, 200, 304, 404, 500, 502, 503, 503]) w.count(status, at(1, 10));
    expect(w.recent(5, at(1, 30))).toEqual({
      answered: 8,
      serverErrors: 4,
      unavailable: 2,
      since: START, // the process started inside the window
    });
  });

  it('reads only the last `minutes`, the current one included', () => {
    const w = new AnswerWindow(START);
    w.count(500, at(0));
    w.count(500, at(3));
    w.count(200, at(7, 59));
    w.count(200, at(8, 1));
    const recent = w.recent(5, at(8, 30)); // minutes 4..8
    expect(recent).toMatchObject({ answered: 2, serverErrors: 0 });
    expect(recent.since).toEqual(at(4));
    expect(w.recent(10, at(8, 30))).toMatchObject({ answered: 4, serverErrors: 2 });
  });

  it('forgets what is older than an hour and keeps a clock that stepped back in the newest minute', () => {
    const w = new AnswerWindow(START);
    w.count(500, at(0));
    w.count(200, at(ANSWER_WINDOW_MINUTES + 1));
    expect(w.recent(600, at(ANSWER_WINDOW_MINUTES + 1))).toMatchObject({
      answered: 1,
      serverErrors: 0,
    });
    w.count(503, at(ANSWER_WINDOW_MINUTES - 5)); // the clock went back
    expect(w.recent(1, at(ANSWER_WINDOW_MINUTES + 1))).toMatchObject({
      answered: 2,
      serverErrors: 1,
      unavailable: 1,
    });
  });

  it('is empty, not an error, before the first answer', () => {
    expect(new AnswerWindow(START).recent(5, at(10))).toEqual({
      answered: 0,
      serverErrors: 0,
      unavailable: 0,
      since: at(6),
    });
  });
});
