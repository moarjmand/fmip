import { describe, expect, it } from 'vitest';
import { LIVE_WINDOW_AFTER_MINUTES } from '../ingestion-jobs.service';
import { IN_PLAY_WINDOW_MINUTES, holdsInPlayState } from './state-order';

/**
 * T-2018 (D-486, review rev-2026-12-04-02): with the live tick on its own
 * worker, another job's older answer must not move a match backwards.
 */
describe("the live job's in-play state", () => {
  it('is held against the fixtures and post-match jobs moving a match backwards', () => {
    for (const job of ['fixtures', 'post_match']) {
      // A kick-off or a goal the live tick wrote after the list was fetched.
      expect(holdsInPlayState(job, 'live', 'scheduled', true)).toBe(true);
      expect(holdsInPlayState(job, 'live', 'live', true)).toBe(true);
      expect(holdsInPlayState(job, 'suspended', 'live', true)).toBe(true);
      // A full-time the live tick wrote, put back to live or scheduled.
      expect(holdsInPlayState(job, 'finished', 'live', true)).toBe(true);
      expect(holdsInPlayState(job, 'finished', 'scheduled', true)).toBe(true);
      expect(holdsInPlayState(job, 'awarded', 'live', true)).toBe(true);
    }
  });

  it('lets a match move on to an end, and a finished score be corrected', () => {
    expect(holdsInPlayState('fixtures', 'live', 'finished', true)).toBe(false);
    expect(holdsInPlayState('post_match', 'live', 'finished', true)).toBe(false);
    expect(holdsInPlayState('fixtures', 'live', 'abandoned', true)).toBe(false);
    expect(holdsInPlayState('fixtures', 'finished', 'finished', true)).toBe(false);
    expect(holdsInPlayState('fixtures', 'scheduled', 'live', true)).toBe(false);
    expect(holdsInPlayState('fixtures', 'scheduled', 'postponed', true)).toBe(false);
    expect(holdsInPlayState('fixtures', 'postponed', 'scheduled', true)).toBe(false);
  });

  it('never holds the live job, nor a match outside the live window', () => {
    expect(holdsInPlayState('live', 'finished', 'live', true)).toBe(false);
    expect(holdsInPlayState('live', 'live', 'scheduled', true)).toBe(false);
    // A match left "live" long ago is the fixtures job's to put right.
    expect(holdsInPlayState('fixtures', 'live', 'scheduled', false)).toBe(false);
  });

  it("uses the live job's own window", () => {
    expect(IN_PLAY_WINDOW_MINUTES).toBe(LIVE_WINDOW_AFTER_MINUTES);
  });
});
