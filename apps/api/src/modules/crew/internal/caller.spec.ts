import type { HttpAdapterHost } from '@nestjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IdentityService } from '../../identity/identity.service';
import { CrewCaller, CrewUnansweredError, urlOf } from './caller';
import { ids, type CrewJournalStore } from './journal-store';

/**
 * What the security review of the crew's session asked for (T-2454, D-658): no
 * address leads out of its route, an act ends after everything it asked, and a
 * session that could not be closed does not undo what was done.
 */
const member = { id: 'act', name: 'rabona', user_id: 'u1' };

describe('the caller', () => {
  const events: string[] = [];
  let answer: (body: { statusCode: number; body: string }) => void;
  let logout: () => Promise<void>;

  const caller = new CrewCaller(
    {
      httpAdapter: {
        getInstance: () => ({
          inject: () =>
            new Promise((resolve) => {
              answer = (body) => {
                events.push('answered');
                resolve(body);
              };
            }),
        }),
      },
    } as unknown as HttpAdapterHost,
    {
      startCrewSession: () => Promise.resolve('key'),
      logout: () => {
        events.push('session closed');
        return logout();
      },
    } as unknown as IdentityService,
    { acts: () => Promise.resolve(true) } as unknown as CrewJournalStore,
  );

  beforeEach(() => {
    vi.useFakeTimers();
    events.length = 0;
    logout = () => Promise.resolve();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits for a request it gave up on before the act is over', async () => {
    const act = caller.as(member, (ask) => ask({ route: 'GET /slow' }));
    const failed = expect(act).rejects.toThrow(CrewUnansweredError);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(events).toEqual([]);
    answer({ statusCode: 201, body: '{}' });
    await failed;
    expect(events).toEqual(['answered', 'session closed']);
  });

  it('gives up on one that never ends', async () => {
    const act = caller.as(member, (ask) => ask({ route: 'GET /never' }));
    const failed = expect(act).rejects.toThrow(CrewUnansweredError);
    await vi.advanceTimersByTimeAsync(80_000);
    await failed;
    expect(events).toEqual(['session closed']);
  });

  it('keeps what was done when the session cannot be closed', async () => {
    logout = () => Promise.reject(new Error('no database'));
    const act = caller.as(member, (ask) => ask({ route: 'GET /quick' }));
    await vi.advanceTimersByTimeAsync(1);
    answer({ statusCode: 200, body: '{"id":"x"}' });
    expect(await act).toMatchObject({ status: 200, body: { id: 'x' } });
  });
});

describe('what an act may name', () => {
  it('is no part of an address that leads to another route', () => {
    const follow = (username: string) =>
      urlOf({ route: 'POST /members/:username/follow', params: { username } });
    expect(follow('ada')).toBe('/members/ada/follow');
    for (const dots of ['.', '..']) expect(() => follow(dots)).toThrow('for its username');
  });

  it('is none of the routes closed to the crew', () => {
    for (const route of ['GET /admin/activity', 'POST /auth/login', 'GET /console/members'])
      expect(() => urlOf({ route })).toThrow('closed to the crew');
    expect(urlOf({ route: 'GET /authors' })).toBe('/authors');
  });

  it('is written in the journal by id, never in words', () => {
    expect(ids({ fixture: 'a-1', answer: 'yes' })).toBe('{"fixture":"a-1","answer":"yes"}');
    for (const words of ['Ada Lovelace', 'ada@example.test', '', 'x'.repeat(65)])
      expect(() => ids({ person: words })).toThrow('keeps no words: person');
  });
});
