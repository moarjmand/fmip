import { describe, expect, it } from 'vitest';
import type { TransportResponse } from '../_contract';
import { apiFootballQuotaSignal } from './index';

// What one answer says about the plan's day (T-1997): the watchdog's
// `api_football_refused` reads this, never the envelope itself.

const answer = (
  body: unknown,
  headers?: Record<string, string>,
  status = 200,
): TransportResponse => ({
  status,
  body,
  receivedAt: '2026-11-21T10:30:00Z',
  ...(headers === undefined ? {} : { headers }),
});

const DAY = { requests: 'You have reached the request limit for the day, Go to dashboard' };

describe('apiFootballQuotaSignal', () => {
  it('reads the day’s refusal from the envelope, and a clean answer as served', () => {
    expect(apiFootballQuotaSignal(answer({ errors: DAY, response: [] }))).toEqual({
      refusedForDay: true,
      dailyLimit: null,
      remainingToday: null,
    });
    expect(apiFootballQuotaSignal(answer({ errors: [], response: [{}] })).refusedForDay).toBe(
      false,
    );
  });

  it('says nothing about the day for a per-minute refusal, another error, or no envelope', () => {
    const minute = { rateLimit: 'Too many requests per minute' };
    expect(apiFootballQuotaSignal(answer({ errors: minute, response: [] })).refusedForDay).toBe(
      null,
    );
    expect(
      apiFootballQuotaSignal(answer({ errors: { token: 'bad key' }, response: [] })).refusedForDay,
    ).toBe(null);
    expect(apiFootballQuotaSignal(answer('<html>busy</html>')).refusedForDay).toBe(null);
    // Our own budget answers 429 without asking; so may a gateway. Neither is the day.
    expect(apiFootballQuotaSignal(answer({ message: 'budget' }, {}, 429)).refusedForDay).toBe(null);
    expect(
      apiFootballQuotaSignal(answer({ errors: [], response: [] }, {}, 503)).refusedForDay,
    ).toBe(null);
  });

  it('reads the daily allowance the answer reports, and nothing it cannot read as a count', () => {
    const served = apiFootballQuotaSignal(
      answer(
        { errors: [], response: [] },
        {
          'x-ratelimit-requests-limit': '75000',
          'x-ratelimit-requests-remaining': '61234',
          'x-ratelimit-limit': '450',
        },
      ),
    );
    expect(served).toEqual({ refusedForDay: false, dailyLimit: 75000, remainingToday: 61234 });
    expect(
      apiFootballQuotaSignal(
        answer(
          { errors: DAY, response: [] },
          { 'x-ratelimit-requests-limit': 'unlimited', 'x-ratelimit-requests-remaining': '-1' },
        ),
      ),
    ).toEqual({ refusedForDay: true, dailyLimit: null, remainingToday: null });
  });
});
