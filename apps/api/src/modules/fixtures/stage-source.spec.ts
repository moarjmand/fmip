import type { StageSource } from '@fmip/contracts';
import { describe, expect, it } from 'vitest';
import { toRow } from './internal/scores-store';

/** A score card's row with a stage, whose link is the feed's, the editor's or unsaid. */
const card = (stage_source?: StageSource) =>
  toRow({
    id: '00000000-0000-4000-8000-000000000001',
    kickoff_at: new Date('2026-12-06T15:00:00Z'),
    status: 'scheduled',
    minute: null,
    competition_id: '00000000-0000-4000-8000-000000000002',
    competition_name: 'FA Cup',
    competition_short_name: null,
    competition_order: null,
    country_id: null,
    country_name: null,
    country_code: null,
    season_id: '00000000-0000-4000-8000-000000000003',
    season_label: '2026/27',
    stage_id: '00000000-0000-4000-8000-000000000006',
    stage_name: 'Second Round Proper',
    stage_kind: 'knockout',
    ...(stage_source === undefined ? {} : { stage_source }),
    round: 'Round of 128',
    leg: null,
    venue_id: null,
    venue_name: null,
    venue_city: null,
    scores_coverage: 'available',
    home_id: '00000000-0000-4000-8000-000000000004',
    home_name: 'Home',
    home_short_name: null,
    home_code: null,
    away_id: '00000000-0000-4000-8000-000000000005',
    away_name: 'Away',
    away_short_name: null,
    away_code: null,
    scores: null,
    incidents: null,
    last_updated_at: new Date('2026-12-01T00:00:00Z'),
    live_answered_at: null,
  }).card;

describe("the score card's stage source (T-2191, D-480)", () => {
  it("says whose link the stage is, and keeps the provider's round as data", () => {
    expect(card('editor').stage).toEqual({
      id: '00000000-0000-4000-8000-000000000006',
      name: 'Second Round Proper',
      kind: 'knockout',
      source: 'editor',
    });
    expect(card('editor').round).toBe('Round of 128');
    expect(card('provider').stage?.source).toBe('provider');
  });

  it('says nothing for a row read without it', () => {
    expect(card().stage).not.toHaveProperty('source');
  });
});
