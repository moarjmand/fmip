/**
 * T-2118: `bounded` keeps at most its limit of tasks in flight, in order, and
 * the player page never holds more than PLAYER_PAGE_READS pool connections.
 */
import { describe, expect, it } from 'vitest';
import { CatalogService, PLAYER_PAGE_READS } from './catalog.service';
import { bounded } from './internal/bounded';

const tick = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('bounded (T-2118)', () => {
  it('keeps at most `limit` tasks in flight and returns results in task order', async () => {
    let inFlight = 0;
    let most = 0;
    const task = (value: number, ms: number) => async () => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await tick(ms);
      inFlight -= 1;
      return value;
    };
    const out = await bounded(2, [task(1, 15), task(2, 1), task(3, 5), task(4, 1), task(5, 1)]);
    expect(out).toEqual([1, 2, 3, 4, 5]);
    expect(most).toBe(2);
  });

  it('rejects on the first failure and starts no further task', async () => {
    const started: number[] = [];
    const run = bounded(1, [
      async () => {
        started.push(1);
        throw new Error('boom');
      },
      async () => {
        started.push(2);
        return 2;
      },
    ]);
    await expect(run).rejects.toThrow('boom');
    expect(started).toEqual([1]);
  });

  it('refuses a limit below one', async () => {
    await expect(bounded(0, [async () => 1])).rejects.toThrow(RangeError);
  });
});

describe('the player page’s reads (T-2118)', () => {
  it(`hold at most ${String(PLAYER_PAGE_READS)} pool connections at once`, async () => {
    let inFlight = 0;
    let most = 0;
    const read =
      <T>(value: T) =>
      async (): Promise<T> => {
        inFlight += 1;
        most = Math.max(most, inFlight);
        await tick(5);
        inFlight -= 1;
        return value;
      };
    const players = {
      person: async () => ({
        id: 'p',
        full_name: 'P',
        known_as: null,
        localised_name: null,
        date_of_birth: null,
        nationality: null,
        height_cm: null,
        preferred_foot: null,
      }),
      spells: read([]),
      record: read({ rows: [], eventsShort: 0 }),
      recent: read({ matches: [], lastUpdatedAt: null }),
      availability: read(null),
      positionSources: read({ squad: null, lineup: null }),
      clubSources: read({ squad: null, move: null, lineup: null }),
      nationalTeam: read(null),
    };
    // Every media lookup answers "none".
    const none = new Proxy(
      {},
      { get: (_target, key) => (key === 'then' ? undefined : () => null) },
    );
    const media = { index: async () => none };
    const service = new CatalogService(
      ...([null, null, null, players, null, media] as unknown as ConstructorParameters<
        typeof CatalogService
      >),
    );
    (service as unknown as { mergedInto: () => Promise<null> }).mergedInto = async () => null;

    const outcome = await service.player('p', 'en');
    expect(outcome.kind).toBe('ok');
    expect(PLAYER_PAGE_READS).toBe(3);
    expect(most).toBe(PLAYER_PAGE_READS);
  });
});
