import { describe, expect, it } from 'vitest';
import { seasonIdsOf } from './ingestion-jobs.service';

// rev-2026-12-06-01: a merge once handed the squads sweep the competitions'
// ids, which `squadsDue` (filtering `f.season_id`) matched to no club.
describe('seasonIdsOf', () => {
  it('hands the squads sweep each polled season once, never a competition id', () => {
    const targets = [
      { seasonId: 's-2026', competitionId: 'c-laliga' },
      { seasonId: 's-2025', competitionId: 'c-laliga' },
      { seasonId: 's-2026', competitionId: 'c-laliga' },
    ];
    expect(seasonIdsOf(targets)).toEqual(['s-2026', 's-2025']);
  });
});
