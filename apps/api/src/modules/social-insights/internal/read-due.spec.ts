import { describe, expect, it } from 'vitest';
import type { SocialReadRefusal } from '@fmip/contracts';
import { SOCIAL_READ_REFUSALS } from '@fmip/contracts/console';
import { type LastRead, REQUESTS_A_DAY, readDue } from './read-due';

const NOW = new Date('2026-12-20T12:10:00Z');
const ago = (hours: number): Date => new Date(NOW.getTime() - hours * 3_600_000);
const last = (hours: number, refusal: SocialReadRefusal | null = null): LastRead => ({
  run: { at: ago(hours), refusal },
  keySetAt: ago(1000),
  requests: 3,
});

describe('when the counts are read again (D-600)', () => {
  it('at once the first time, then twice a day', () => {
    expect(readDue({ run: null, keySetAt: null, requests: 0 }, NOW)).toBe(true);
    expect(readDue(last(10.9), NOW)).toBe(false);
    expect(readDue(last(11), NOW)).toBe(true);
  });

  it('three hours after a refusal that may pass, a day after one only a key ends', () => {
    const waits = Object.fromEntries(
      SOCIAL_READ_REFUSALS.map((refusal) => [
        refusal,
        [2.9, 3, 23.9, 24].find((hours) => readDue(last(hours, refusal), NOW)),
      ]),
    );
    expect(waits).toEqual({
      not_set: 24,
      unreadable: 24,
      rejected: 24,
      no_permission: 24,
      paused: 3,
      unreachable: 3,
      refused: 3,
      unexpected: 3,
    });
  });

  it('at once when a key was entered since', () => {
    expect(readDue({ ...last(2, 'no_permission'), keySetAt: ago(1) }, NOW)).toBe(true);
    expect(readDue({ ...last(2, 'no_permission'), keySetAt: ago(3) }, NOW)).toBe(false);
  });

  it("never past the day's requests, whatever else says so", () => {
    expect(readDue({ ...last(30), requests: REQUESTS_A_DAY }, NOW)).toBe(false);
    expect(readDue({ run: null, keySetAt: null, requests: REQUESTS_A_DAY }, NOW)).toBe(false);
  });
});
