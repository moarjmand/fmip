import type { CompetitionPage, TeamPage } from '@fmip/contracts';
import { describe, expect, it } from 'vitest';
import { ReadCache } from '../../observability/read-cache';
import { CatalogService, competitionPageAt, teamPageAt, type TeamOutcome } from './catalog.service';
import { NEAR_TTL_MS, QUIET_TTL_MS, catalogTtlMs, holdsNearMatch } from './internal/read-ttl';

const HOUR = 60 * 60_000;
const MIN = 60_000;
const KICKOFF = Date.parse('2026-12-09T15:00:00.000Z');

function match(id: string, status: string, kickoff: number) {
  return { id, status, kickoff_at: new Date(kickoff).toISOString(), freshness: null };
}

/** Only the fields the clock derivations read; the rest of the page is carried as it is. */
function teamPage(fixtures: ReturnType<typeof match>[], results: ReturnType<typeof match>[] = []) {
  return {
    team: { id: 't' },
    next_match: null,
    previous_match: null,
    fixtures,
    results,
    competitions: [],
  } as unknown as TeamPage;
}

describe('the catalog TTL (T-2065, D-503)', () => {
  it('is 30 s for a live or suspended match, whenever it kicked off', () => {
    const now = KICKOFF + 30 * HOUR;
    expect(holdsNearMatch({ a: [match('m', 'live', KICKOFF)] }, now)).toBe(true);
    expect(holdsNearMatch({ a: { b: match('m', 'suspended', KICKOFF) } }, now)).toBe(true);
  });

  it('is 30 s from 15 minutes before a kick-off to 15 minutes after the longest match', () => {
    const page = { recent: [match('m', 'finished', KICKOFF)] };
    expect(holdsNearMatch(page, KICKOFF - 15 * MIN - 1)).toBe(false);
    expect(holdsNearMatch(page, KICKOFF - 15 * MIN)).toBe(true);
    expect(holdsNearMatch(page, KICKOFF + 3 * HOUR + 15 * MIN)).toBe(true);
    expect(holdsNearMatch(page, KICKOFF + 3 * HOUR + 15 * MIN + 1)).toBe(false);
    // A next match with no status (the player's availability) counts too.
    expect(holdsNearMatch({ fixture: { kickoff_at: page.recent[0]!.kickoff_at } }, KICKOFF)).toBe(
      true,
    );
  });

  it('keeps only a found page', () => {
    const quiet = { kind: 'ok', page: { list: [match('m', 'finished', KICKOFF)] } };
    expect(catalogTtlMs(quiet, KICKOFF + 10 * HOUR)).toBe(QUIET_TTL_MS);
    expect(catalogTtlMs(quiet, KICKOFF + HOUR)).toBe(NEAR_TTL_MS);
    expect(catalogTtlMs({ kind: 'unknown_team' }, KICKOFF)).toBe(0);
  });

  it('lets a page with a live match go within 30 s', async () => {
    let now = KICKOFF + 40 * MIN;
    const kept = new ReadCache<TeamOutcome>({
      name: 'spec.team.live',
      maxEntries: 10,
      maxBytes: 1_000_000,
      ttlMs: catalogTtlMs,
      now: () => now,
      enabled: true,
    });
    let reads = 0;
    const read = async (): Promise<TeamOutcome> => {
      reads += 1;
      return { kind: 'ok', page: teamPage([match('m', 'live', KICKOFF)]) };
    };
    await kept.get('t', read);
    now += NEAR_TTL_MS - 1;
    await kept.get('t', read);
    expect(reads).toBe(1);
    now += 1;
    await kept.get('t', read);
    expect(reads).toBe(2);
  });
});

describe('freshness after the cache (rule 4, T-2065)', () => {
  it('derives a kept team page’s freshness and next match from the reading clock', async () => {
    // A match still scheduled 3 h after kick-off turns awaiting_update while
    // the page is kept: the kept page must not freeze the label.
    const late = match('late', 'scheduled', KICKOFF);
    const after = match('after', 'scheduled', KICKOFF + 7 * 24 * HOUR);
    let now = KICKOFF + 3 * HOUR - 10_000;
    const kept = new ReadCache<TeamOutcome>({
      name: 'spec.team.fresh',
      maxEntries: 10,
      maxBytes: 1_000_000,
      ttlMs: catalogTtlMs,
      now: () => now,
      enabled: true,
    });
    let reads = 0;
    const read = async (): Promise<TeamOutcome> => {
      reads += 1;
      return { kind: 'ok', page: teamPage([late, after]) };
    };
    const answer = async () => {
      const outcome = await kept.get('t', read);
      if (outcome.kind !== 'ok') throw new Error('not found');
      return teamPageAt(outcome.page, new Date(now));
    };

    const first = await answer();
    expect(first.fixtures.map((f) => f.freshness)).toEqual([null, null]);
    expect(first.next_match?.id).toBe('late');

    now += 20_000; // within the 30 s TTL, past the three hours
    const second = await answer();
    expect(reads).toBe(1);
    expect(second.fixtures.map((f) => f.freshness)).toEqual(['awaiting_update', null]);
    expect(second.next_match?.id).toBe('after');
  });

  it('drops a void match from the ones ahead once its kick-off has passed', () => {
    const page = teamPage([
      match('void', 'cancelled', KICKOFF),
      match('next', 'scheduled', KICKOFF + HOUR),
    ]);
    expect(teamPageAt(page, new Date(KICKOFF - 1)).fixtures.map((f) => f.id)).toEqual([
      'void',
      'next',
    ]);
    const later = teamPageAt(page, new Date(KICKOFF + 1));
    expect(later.fixtures.map((f) => f.id)).toEqual(['next']);
    expect(later.next_match?.id).toBe('next');
  });

  it('says an opponent’s level is behind while its league waits for results (T-2426)', () => {
    const level = { coverage: 'available', last_updated_at: null, data: null, reason: null };
    const page = teamPage([
      { ...match('owed', 'scheduled', KICKOFF), season: { id: 's' }, opponent_level: level },
      { ...match('cup', 'scheduled', KICKOFF + HOUR), season: { id: 'c' }, opponent_level: level },
    ] as unknown as Parameters<typeof teamPage>[0]);
    const read = (owed: ReadonlySet<string>) =>
      teamPageAt(page, new Date(KICKOFF - 1), null, owed).fixtures.map(
        (f) => f.opponent_level?.coverage,
      );
    expect(read(new Set(['s']))).toEqual(['delayed', 'available']);
    expect(read(new Set())).toEqual(['available', 'available']);
  });

  it('derives a competition page’s fixture freshness from the reading clock, not the kept one', () => {
    const page = {
      season: { id: 's' },
      table: { coverage: 'available', last_updated_at: null, data: [] },
      group_tables: null,
      conference_tables: null,
      fixtures: [{ ...match('late', 'scheduled', KICKOFF), freshness: null }],
    } as unknown as CompetitionPage;
    expect(competitionPageAt(page, new Date(KICKOFF + HOUR)).fixtures[0]?.freshness).toBeNull();
    expect(competitionPageAt(page, new Date(KICKOFF + 3 * HOUR + 1)).fixtures[0]?.freshness).toBe(
      'awaiting_update',
    );
    // The kept page itself is never changed.
    expect(page.fixtures[0]?.freshness).toBeNull();
  });
});

describe('a member’s follow on a kept team page (T-2065)', () => {
  it('shows the new follower count at once while the rest comes from the cache', async () => {
    const before = process.env.API_READ_CACHE;
    process.env.API_READ_CACHE = 'on';
    let followers = 3;
    const teams = { followers: async (id: string) => (id === 't' ? followers : -1) };
    let service: CatalogService;
    try {
      service = new CatalogService(
        ...([
          null,
          null,
          teams,
          null,
          null,
          null,
          { refusedSince: () => null },
        ] as unknown as ConstructorParameters<typeof CatalogService>),
      );
    } finally {
      if (before === undefined) delete process.env.API_READ_CACHE;
      else process.env.API_READ_CACHE = before;
    }
    let reads = 0;
    // The page's own read, without the database: counted, with a stale count.
    (service as unknown as { teamRead: () => Promise<TeamOutcome> }).teamRead = async () => {
      reads += 1;
      return { kind: 'ok', page: { ...teamPage([]), followers: 0 } };
    };

    const first = await service.team('t', 'en');
    expect(first.kind === 'ok' && first.page.followers).toBe(3);
    followers = 4; // a member follows the team
    const second = await service.team('t', 'en');
    expect(second.kind === 'ok' && second.page.followers).toBe(4);
    expect(reads).toBe(1);
  });
});
