import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The order of leagues as Settings sends it (T-2424); the API's own spec proves its rules. */
const apiRequest = vi.fn();
const revalidatePath = vi.fn();
vi.mock('./api', () => ({
  apiRequest: (...args: unknown[]) => apiRequest(...args),
  savePendingPick: vi.fn(),
}));
vi.mock('./session', () => ({
  applyApiSetCookie: vi.fn(),
  readerAddress: async () => '203.0.113.9',
  sessionCookieHeader: async () => 'fmip_session=abc',
}));
vi.mock('next/cache', () => ({ revalidatePath: (path: string) => revalidatePath(path) }));

const { orderLeaguesAction } = await import('./auth-actions');

const order = (value: string) => {
  const data = new FormData();
  data.set('order', value);
  return data;
};
const sent = () =>
  apiRequest.mock.calls
    .filter(([path]) => path === '/me/competition-order')
    .map(
      ([, request]) => (request as { body: { competition_ids: string[] } }).body.competition_ids,
    );

beforeEach(() => {
  apiRequest.mockReset();
  revalidatePath.mockReset();
});

describe('saving the order of leagues', () => {
  it('sends the whole order once, and nothing to give it up', async () => {
    apiRequest.mockResolvedValue({ ok: true, status: 200, data: { items: [] } });
    await orderLeaguesAction('fa', order('b,a,c'));
    await orderLeaguesAction('fa', order(''));
    expect(sent()).toEqual([['b', 'a', 'c'], []]);
    expect(apiRequest).toHaveBeenCalledTimes(2);
    expect(revalidatePath).toHaveBeenCalledWith('/fa/settings');
  });

  it('saves the rest when one of them is followed no more', async () => {
    apiRequest.mockImplementation(async (path: string) =>
      path === '/me/following'
        ? { ok: true, status: 200, data: { items: [{ entity_id: 'a' }, { entity_id: 'c' }] } }
        : { ok: false, status: 400, error: { error: 'validation', message: '' } },
    );
    await orderLeaguesAction('en', order('b,a,c'));
    expect(sent()).toEqual([
      ['b', 'a', 'c'],
      ['a', 'c'],
    ]);
    expect(revalidatePath).toHaveBeenCalledWith('/en/settings');
  });

  it('does not try again when the API is away', async () => {
    apiRequest.mockResolvedValue({ ok: false, status: 503, error: { error: 'x', message: '' } });
    await orderLeaguesAction('en', order('b,a'));
    expect(sent()).toHaveLength(1);
  });
});
