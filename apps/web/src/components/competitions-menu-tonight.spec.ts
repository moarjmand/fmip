import type { ScoresResponse } from '@fmip/contracts';
import { describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  fetchCompetitionDirectory: vi.fn(),
  fetchScores: vi.fn(),
}));
vi.mock('@/lib/api', () => api);

import { menuAnswers } from './competitions-menu';

/** The menu past midnight (T-2292): last night's matches in play are live in it, its others are gone. */
describe('menuAnswers', () => {
  it('asks from the day before, and keeps of it only what is still in play', async () => {
    const card = (id: string, status: string, kickoff_at: string) => ({ id, status, kickoff_at });
    api.fetchCompetitionDirectory.mockResolvedValue({ ok: true, data: { competitions: [] } });
    api.fetchScores.mockResolvedValue({
      ok: true,
      data: {
        pinned: [],
        groups: [
          {
            competition: { id: 'ligue-1' },
            fixtures: [
              card('late', 'live', '2026-12-26T20:00:00.000Z'),
              card('over', 'finished', '2026-12-26T17:30:00.000Z'),
              card('next', 'scheduled', '2026-12-27T14:00:00.000Z'),
            ],
          },
        ],
        total: 3,
      } as unknown as ScoresResponse,
    });
    const now = Date.parse('2026-12-26T20:36:00.000Z');
    const { scores } = await menuAnswers('fa', 'Asia/Tehran', now);
    const asked = new URLSearchParams(api.fetchScores.mock.calls[0]![0] as string);
    expect([asked.get('from'), asked.get('to')]).toEqual(['2026-12-26', '2026-12-27']);
    expect(scores?.groups[0]?.fixtures.map((f) => f.id)).toEqual(['late', 'next']);
  });
});
