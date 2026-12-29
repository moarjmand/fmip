import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FollowedEntity } from '@fmip/contracts';

/** The order of leagues as Settings sends it (T-2424); the API's own spec proves its rules. */
const apiRequest = vi.fn();
const revalidatePath = vi.fn();
const fetchFollowing = vi.fn();
const fetchCompetitionDirectory = vi.fn();
vi.mock('./api', () => ({
  apiRequest: (...args: unknown[]) => apiRequest(...args),
  fetchFollowing: (...args: unknown[]) => fetchFollowing(...args),
  fetchCompetitionDirectory: () => fetchCompetitionDirectory(),
  savePendingPick: vi.fn(),
}));
vi.mock('./session', () => ({
  applyApiSetCookie: vi.fn(),
  readerAddress: async () => '203.0.113.9',
  sessionCookieHeader: async () => 'fmip_session=abc',
}));
vi.mock('next/cache', () => ({ revalidatePath: (path: string) => revalidatePath(path) }));

const { orderLeaguesAction } = await import('./auth-actions');

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const sent = () =>
  apiRequest.mock.calls.map(
    ([, request]) => (request as { body: { competition_ids: string[] } }).body.competition_ids,
  );

/** What the API holds: the member's leagues, in their own order once one is saved. */
let order: string[] = [];
let followed: string[] = [];
const press = (league: string, move: string) => orderLeaguesAction('en', form({ league, move }));

beforeEach(() => {
  order = [];
  followed = ['a', 'b', 'c', 'd'];
  for (const mock of [apiRequest, revalidatePath, fetchFollowing, fetchCompetitionDirectory])
    mock.mockReset();
  fetchFollowing.mockImplementation(async () =>
    followed.map((entity_id): FollowedEntity => ({
      entity_type: 'competition',
      entity_id,
      name: entity_id,
      favourite: false,
      followed_at: '2026-12-29T00:00:00Z',
      ...(order.includes(entity_id) ? { place: order.indexOf(entity_id) + 1 } : {}),
    })),
  );
  fetchCompetitionDirectory.mockResolvedValue({
    ok: true,
    data: { competitions: ['a', 'b', 'c', 'd'].map((id) => ({ id })) },
  });
  apiRequest.mockImplementation(
    async (path: string, request: { method: string; body: { competition_ids: string[] } }) => {
      expect([path, request.method]).toEqual(['/me/competition-order', 'PUT']);
      order = request.body.competition_ids;
      return { ok: true, status: 200, data: { items: [] } };
    },
  );
});

describe('saving the order of leagues', () => {
  it('moves the league on the order as it is now, so quick presses add up', async () => {
    await press('d', 'up');
    await press('d', 'up');
    await press('d', 'up');
    expect(order).toEqual(['d', 'a', 'b', 'c']);
    // Another league, pressed on a page drawn before those three.
    await press('b', 'down');
    expect(order).toEqual(['d', 'a', 'c', 'b']);
    expect(revalidatePath).toHaveBeenCalledWith('/en/settings');
  });

  it('leaves out a league unfollowed meanwhile, and does nothing for it or past an end', async () => {
    order = ['c', 'a', 'b', 'd'];
    followed = ['a', 'b', 'd'];
    await press('d', 'up');
    expect(order).toEqual(['a', 'd', 'b']);
    apiRequest.mockClear();
    await press('c', 'up');
    await press('a', 'up');
    await press('b', 'down');
    await press('a', 'sideways');
    expect(sent()).toEqual([]);
  });

  it('gives the order up only when asked to', async () => {
    await orderLeaguesAction('fa', form({}));
    expect(sent()).toEqual([]);
    await orderLeaguesAction('fa', form({ reset: '1' }));
    expect(sent()).toEqual([[]]);
    expect(revalidatePath).toHaveBeenCalledWith('/fa/settings');
  });

  it('saves nothing when the order it starts from cannot be read', async () => {
    fetchCompetitionDirectory.mockResolvedValue({ ok: false, status: 503 });
    await press('b', 'up');
    fetchFollowing.mockResolvedValue(null);
    await press('b', 'up');
    expect(sent()).toEqual([]);
  });
});
