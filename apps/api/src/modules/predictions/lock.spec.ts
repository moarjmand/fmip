import { describe, expect, it } from 'vitest';
import { lockReached, type LockState } from './internal/lock';
import type { PostgresPredictionStore } from './internal/prediction-store';
import { PredictionsService } from './predictions.service';

/**
 * The lock by kick-off and by the match's state (T-051, T-2026, D-493),
 * without a database. The schema's own guard and the settlement cut-off are
 * `lock.http.spec.ts`.
 */

const NOW = new Date('2026-12-06T12:00:00Z');
const LATER = new Date('2026-12-09T19:00:00Z');
const EARLIER = new Date('2026-10-10T19:00:00Z');

const state = (over: Partial<LockState>): LockState => ({
  kickoffAt: LATER,
  firstLiveAt: null,
  status: 'scheduled',
  ...over,
});

describe('lockReached', () => {
  it('leaves a scheduled match open until kick-off, and locks it on the instant', () => {
    expect(lockReached(state({}), NOW)).toBe(false);
    expect(lockReached(state({ kickoffAt: NOW }), NOW)).toBe(true);
    expect(lockReached(state({ kickoffAt: EARLIER }), NOW)).toBe(true);
  });

  it('locks every status but scheduled and postponed, whatever the kick-off', () => {
    for (const status of ['live', 'suspended', 'finished', 'abandoned', 'cancelled', 'awarded']) {
      expect(lockReached(state({ status }), NOW)).toBe(true);
    }
  });

  it('locks a match once in play even when it reads scheduled with a later kick-off', () => {
    expect(lockReached(state({ firstLiveAt: EARLIER }), NOW)).toBe(true);
    expect(lockReached(state({ firstLiveAt: EARLIER, status: 'postponed' }), NOW)).toBe(true);
  });

  it('keeps a match postponed before it was played open until its new date', () => {
    expect(lockReached(state({ status: 'postponed' }), NOW)).toBe(false);
    expect(lockReached(state({ status: 'postponed' }), LATER)).toBe(true);
  });
});

describe('PredictionsService.submit lock', () => {
  function serviceOver(fixture: LockState) {
    const writes: string[] = [];
    const store = {
      fixtureLock: async (id: string) => ({ id, ...fixture }),
      submit: async (_user: string, fixtureId: string) => {
        writes.push(fixtureId);
        throw new Error('not reached');
      },
    } as unknown as PostgresPredictionStore;
    const service = new PredictionsService(store, {} as never, {} as never, {} as never);
    service.clock = () => NOW;
    return { service, writes };
  }

  const who = { id: 'member', emailVerified: true };
  const call = { outcome: 'home', confidence: 3 };

  it('answers locked for a suspended match whose kick-off was moved later, and writes nothing', async () => {
    const { service, writes } = serviceOver(state({ status: 'suspended' }));
    expect(await service.submit(who, 'f1', call)).toEqual({
      kind: 'locked',
      locksAt: LATER.toISOString(),
    });
    expect(writes).toEqual([]);
  });

  it('answers locked for a live match with a future kick-off', async () => {
    const { service, writes } = serviceOver(state({ status: 'live', firstLiveAt: EARLIER }));
    expect((await service.submit(who, 'f1', call)).kind).toBe('locked');
    expect(writes).toEqual([]);
  });

  it('answers locked for a match once in play that reads scheduled again', async () => {
    const { service } = serviceOver(state({ firstLiveAt: EARLIER }));
    expect((await service.submit(who, 'f1', call)).kind).toBe('locked');
  });

  it('lets a postponed match never played through to the store', async () => {
    const { service, writes } = serviceOver(state({ status: 'postponed' }));
    await expect(service.submit(who, 'f1', call)).rejects.toThrow('not reached');
    expect(writes).toEqual(['f1']);
  });
});
