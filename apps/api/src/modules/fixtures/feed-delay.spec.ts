import { describe, expect, it } from 'vitest';
import type { CompetitionPage, Covered } from '@fmip/contracts';
import { behind, competitionPageAt } from '../catalog/catalog.service';
import { FeedStateService } from '../feed-state/feed-state.service';
import { withFeedDelay } from './internal/feed-delay';
import { listFreshnessOf } from './internal/freshness';

// The outage of 2026-12-21 (ops-2026-12-22-01): refused from 20:32Z.
const REFUSED = new Date('2026-12-21T20:32:00Z');
const NOW = new Date('2026-12-21T21:00:00Z');
const card = (status: 'scheduled' | 'live' | 'finished', kickoff_at: string) => ({
  status,
  kickoff_at,
  coverage: 'available' as const,
  freshness: null,
  last_updated_at: '2026-12-21T06:00:00.000Z',
});

describe('match cards while the provider refuses every request (T-2198, D-534)', () => {
  it('says a match past its kick-off is delayed and awaits an update, keeping its last change', () => {
    const at = withFeedDelay(card('scheduled', '2026-12-21T20:45:00Z'), REFUSED, NOW);
    expect(at).toMatchObject({
      coverage: 'delayed',
      freshness: 'awaiting_update',
      last_updated_at: '2026-12-21T06:00:00.000Z',
    });
  });

  it('says a match in play is delayed and leaves its own freshness', () => {
    const live = { ...card('live', '2026-12-21T20:00:00Z'), freshness: 'stale' as const };
    expect(withFeedDelay(live, REFUSED, NOW)).toMatchObject({
      coverage: 'delayed',
      freshness: 'stale',
    });
  });

  it('leaves a finished match, a match to come, and every match while the provider serves', () => {
    const finished = card('finished', '2026-12-21T18:00:00Z');
    const later = card('scheduled', '2026-12-22T18:00:00Z');
    const past = card('scheduled', '2026-12-21T20:45:00Z');
    expect(withFeedDelay(finished, REFUSED, NOW)).toBe(finished);
    expect(withFeedDelay(later, REFUSED, NOW)).toBe(later);
    expect(withFeedDelay(past, null, NOW)).toBe(past);
  });

  it('never turns a score that was never supplied into a late one', () => {
    const none = {
      ...card('scheduled', '2026-12-21T20:45:00Z'),
      coverage: 'not_supplied' as const,
    };
    expect(withFeedDelay(none, REFUSED, NOW).coverage).toBe('not_supplied');
  });

  it('gives the lists of a competition or team page the same word', () => {
    expect(listFreshnessOf('scheduled', '2026-12-21T20:45:00Z', NOW, REFUSED)).toBe(
      'awaiting_update',
    );
    expect(listFreshnessOf('scheduled', '2026-12-21T20:45:00Z', NOW)).toBeNull();
  });
});

describe('tables while the provider refuses every request (T-2198, D-534)', () => {
  const table: Covered<string[]> = {
    coverage: 'available',
    last_updated_at: '2026-12-20T22:00:00.000Z',
    data: ['row'],
  };

  it('keeps the rows and their date and says delayed; never one not supplied', () => {
    expect(behind(table)).toEqual({ ...table, coverage: 'delayed' });
    const none = { coverage: 'not_supplied' as const, last_updated_at: null, data: null };
    expect(behind(none)).toBe(none);
  });

  it('marks the season that waits for a result and no other', () => {
    const page = {
      season: { id: 's' },
      table,
      group_tables: null,
      conference_tables: null,
      fixtures: [],
    } as unknown as CompetitionPage;
    expect(competitionPageAt(page, NOW, REFUSED, new Set(['s'])).table.coverage).toBe('delayed');
    expect(competitionPageAt(page, NOW, REFUSED, new Set(['x'])).table.coverage).toBe('available');
    expect(competitionPageAt(page, NOW).table.coverage).toBe('available');
  });
});

describe('FeedStateService', () => {
  it('answers null until a reading is connected, then the reading', () => {
    const feed = new FeedStateService();
    expect(feed.refusedSince()).toBeNull();
    feed.connect(() => REFUSED);
    expect(feed.refusedSince()).toBe(REFUSED);
  });
});
