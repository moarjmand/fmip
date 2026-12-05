import { describe, expect, it } from 'vitest';
import {
  LIVE_BACKLOG_CAP,
  MATCH_SOON_MINUTES,
  NOT_STARTED_GRACE_MINUTES,
  backlogLimit,
  matchOn,
} from './match-window';

const NOW = new Date('2026-12-05T18:00:00Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60 * 1000).toISOString();

/** T-2018 (D-486): the post-match backlog stays small while a match is on. */
describe('a match is on', () => {
  it('while one is in play or suspended', () => {
    expect(matchOn([{ status: 'live', kickoffAt: at(-40) }], NOW)).toBe(true);
    expect(matchOn([{ status: 'suspended', kickoffAt: at(-70) }], NOW)).toBe(true);
  });

  it('from 30 minutes before a kick-off, and after one the live job has not yet seen start', () => {
    expect(MATCH_SOON_MINUTES).toBe(30);
    expect(matchOn([{ status: 'scheduled', kickoffAt: at(30) }], NOW)).toBe(true);
    expect(matchOn([{ status: 'scheduled', kickoffAt: at(5) }], NOW)).toBe(true);
    expect(matchOn([{ status: 'scheduled', kickoffAt: at(-3) }], NOW)).toBe(true);
    expect(matchOn([{ status: 'scheduled', kickoffAt: at(31) }], NOW)).toBe(false);
  });

  it('not for a match still scheduled more than 15 minutes after its kick-off', () => {
    expect(NOT_STARTED_GRACE_MINUTES).toBe(15);
    expect(matchOn([{ status: 'scheduled', kickoffAt: at(-15) }], NOW)).toBe(true);
    expect(matchOn([{ status: 'scheduled', kickoffAt: at(-16) }], NOW)).toBe(false);
    expect(matchOn([{ status: 'scheduled', kickoffAt: at(-180) }], NOW)).toBe(false);
  });

  it('not for matches that are over or will not be played', () => {
    const over = ['finished', 'postponed', 'cancelled', 'abandoned', 'awarded'].map((status) => ({
      status,
      kickoffAt: at(-20),
    }));
    expect(matchOn(over, NOW)).toBe(false);
    expect(matchOn([], NOW)).toBe(false);
  });

  it('not on a kick-off it cannot read', () => {
    expect(matchOn([{ status: 'scheduled', kickoffAt: 'soon' }], NOW)).toBe(false);
  });
});

describe('the backlog limit', () => {
  it('is the deployment batch in a quiet hour', () => {
    expect(backlogLimit(200, false)).toBe(200);
    expect(backlogLimit(20, false)).toBe(20);
  });

  it('is capped at twenty while a match is on, never raised', () => {
    expect(LIVE_BACKLOG_CAP).toBe(20);
    expect(backlogLimit(200, true)).toBe(20);
    expect(backlogLimit(10, true)).toBe(10);
  });
});
