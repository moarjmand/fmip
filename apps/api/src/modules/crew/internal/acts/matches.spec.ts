import { describe, expect, it, vi } from 'vitest';
import type { Moment } from '../moment';
import { matchesFrom } from './matches';

describe('the matches one of the crew looks at', () => {
  const at = async (now: string, kickoffs: string[]) => {
    const see = vi.fn((_: { query: { from: string; to: string } }) =>
      Promise.resolve({
        pinned: [],
        groups: [{ fixtures: kickoffs.map((kickoff_at) => ({ kickoff_at })) }],
      }),
    );
    const moment = { now: new Date(now), persona: { language: 'en' }, see } as unknown as Moment;
    const seen = (await matchesFrom(moment, 1)).map((match) => match.kickoff_at);
    const { from, to } = see.mock.calls[0]![0].query;
    return { from, to, seen };
  };
  const [noon, evening, night, next] = [
    '2026-12-29T12:00:00.000Z',
    '2026-12-29T19:00:00.000Z',
    '2026-12-29T22:30:00.000Z',
    '2026-12-30T15:00:00.000Z',
  ];

  it('holds a match that began before midnight and is still played after it (T-2487)', async () => {
    expect(await at('2026-12-30T00:20:00Z', [noon, evening, night, next])).toEqual({
      from: '2026-12-29',
      to: '2026-12-31',
      seen: [night, next],
    });
  });

  it('holds all of today, and by the morning nothing of yesterday', async () => {
    expect((await at('2026-12-29T23:50:00Z', [noon, evening, night])).seen).toHaveLength(3);
    expect(await at('2026-12-30T09:00:00Z', [next])).toMatchObject({ from: '2026-12-30' });
  });
});
