import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlayerPage, PlayerSeasonRecord } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The compare page names each player's club, national team, position and age
 * (T-1630). The maintainer found it showed neither the club nor the position:
 * it read both from an open spell, and production holds none. Rendered whole
 * with the API mocked.
 */

const api = vi.hoisted(() => ({
  fetchPlayer: vi.fn(),
  fetchSearch: vi.fn(),
  fetchMe: vi.fn(async () => null),
}));
vi.mock('@/lib/api', () => api);
vi.mock('@/lib/session', () => ({ sessionCookieHeader: async () => undefined }));
vi.mock('@/lib/reader-time-zone-server', () => ({
  pageTimeZone: async () => ({ timeZone: 'Europe/London', chosen: false }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
  permanentRedirect: (url: string) => {
    throw new Error(`permanent redirect to ${url}`);
  },
}));

const { default: ComparePlayersPage, generateMetadata } = await import('./page');

const MBAPPE = '420771d9-e919-40f4-849c-b5e837c57b21';
const UNKNOWN = '00000000-0000-4000-8000-00000000c002';
const MADRID = '00000000-0000-4000-8000-000000000603';
const FRANCE = '00000000-0000-4000-8000-0000000006f1';
const PHYSICAL = /\b(?:m|p|border|rounded)-?[lr]-|\b(?:left|right)-\d|text-(?:left|right)\b/;

function player(id: string, name: string, over: Partial<PlayerPage> = {}): PlayerPage {
  return {
    person: {
      id,
      full_name: name,
      known_as: null,
      localised_name: null,
      date_of_birth: null,
      nationality: null,
      height_cm: null,
      preferred_foot: null,
    },
    current_spell: null,
    spells: [],
    record: { coverage: 'not_supplied', last_updated_at: null, data: null },
    recent_matches: { coverage: 'not_supplied', last_updated_at: null, data: null },
    availability: {
      team: null,
      fixture: null,
      listing: { coverage: 'not_supplied', last_updated_at: null, data: null },
      reason: 'no_team',
    },
    last_updated_at: null,
    ...over,
  };
}

const mbappe = player(MBAPPE, 'Kylian Mbappé', {
  person: {
    ...player(MBAPPE, 'Kylian Mbappé').person,
    date_of_birth: '1998-12-20',
  },
  position: {
    coverage: 'limited',
    last_updated_at: '2026-10-25T19:00:00.000Z',
    data: { value: 'forward', basis: 'lineup' },
  },
  club: {
    coverage: 'limited',
    last_updated_at: '2026-10-25T19:00:00.000Z',
    data: {
      team: {
        id: MADRID,
        name: 'Real Madrid',
        short_name: null,
        crest: { coverage: 'available', url: '/api/media/team/madrid.png' },
      },
      basis: 'lineup',
      since: '2026-10-25',
      on_loan: false,
    },
  },
  national_team: {
    team: {
      id: FRANCE,
      name: 'France',
      short_name: null,
      crest: { coverage: 'not_supplied', url: null },
    },
    last_lineup: '2026-10-05',
  },
});

const unknown = player(UNKNOWN, 'Nobody Known', {
  position: { coverage: 'not_supplied', last_updated_at: null, data: null },
  club: { coverage: 'not_supplied', last_updated_at: null, data: null },
  national_team: null,
});

async function render(locale: string): Promise<string> {
  const element = await ComparePlayersPage({
    params: Promise.resolve({ locale, id: MBAPPE }),
    searchParams: Promise.resolve({ with: UNKNOWN }),
  });
  return renderToStaticMarkup(element);
}

/** The markup of one player's identity block, by its order on the page. */
function identity(html: string, index: number): string {
  const chunk = html.split('data-testid="compare-player"')[index + 1] ?? '';
  return chunk.split('</dl>')[0] ?? '';
}

describe('the compare page names who each player is (T-1630)', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-28T12:00:00Z'));
  });
  afterAll(() => {
    vi.useRealTimers();
  });
  beforeEach(() => {
    api.fetchPlayer.mockImplementation(async (id: string) => ({
      ok: true,
      data: id === MBAPPE ? mbappe : unknown,
    }));
  });

  it('shows the club with its crest and what says so, the national team, the position and the age', async () => {
    const a = identity(await render('en'), 0);
    expect(a).toMatch(/data-testid="compare-position"[^>]*>Forward</);
    expect(a).toMatch(/data-testid="compare-club".*href="\/en\/team\/[^"]*000603".*Real Madrid/);
    expect(a).toContain('src="/api/media/team/madrid.png');
    expect(a).toContain('from the latest club line-up that names this player, 25 October 2026');
    expect(a).toMatch(
      /data-testid="compare-national".*National team.*href="\/en\/team\/[^"]*0006f1".*France/,
    );
    expect(a).toMatch(/data-testid="compare-age"[^>]*>Age 27</);
  });

  it('says what it does not hold instead of leaving it blank', async () => {
    const b = identity(await render('en'), 1);
    expect(b).toContain('No current team on record');
    expect(b).toContain('Position not recorded');
    expect(b).toContain('Age not supplied');
    expect(b).not.toContain('compare-national');
  });

  it('says it in Persian, with Persian digits', async () => {
    const html = await render('fa');
    const a = identity(html, 0);
    expect(a).toContain('سن ۲۷');
    expect(a).toContain('تیم ملی');
    expect(a).toContain('بر پایه‌ی آخرین ترکیب باشگاهی که نام این بازیکن در آن آمده');
    expect(identity(html, 1)).toContain('سن ارائه نشده');
  });

  it('stamps the last data update in the reader’s zone, never in UTC (T-1797)', async () => {
    api.fetchPlayer.mockImplementation(async (id: string) => ({
      ok: true,
      data: { ...(id === MBAPPE ? mbappe : unknown), last_updated_at: '2026-10-28T09:15:00Z' },
    }));
    const html = await render('en');
    expect(html).toContain('<time dateTime="2026-10-28T09:15:00Z">');
    // Europe/London keeps GMT after 25 October; the stamp is the zone's, with no "UTC" said.
    expect(html).toContain('09:15</time>');
    expect(html).not.toContain(' UTC</time>');
  });

  it('lays the blocks out with logical properties only', () => {
    const source = readFileSync(join(__dirname, 'page.tsx'), 'utf8');
    expect(source).not.toMatch(PHYSICAL);
  });
});

describe('a filter you can use and a table you can read (T-1804, D-402)', () => {
  const LEAGUE = '00000000-0000-4000-8000-00000000d001';
  const CUP = '00000000-0000-4000-8000-00000000d002';
  const S27 = '00000000-0000-4000-8000-00000000d027';
  const S26 = '00000000-0000-4000-8000-00000000d026';
  const season = (
    seasonId: string,
    competitionId: string,
    over: Partial<PlayerSeasonRecord> = {},
  ): PlayerSeasonRecord => ({
    season: { id: seasonId, label: seasonId === S27 ? '2026/27' : '2025/26' },
    competition: {
      id: competitionId,
      name: competitionId === LEAGUE ? 'Premier League' : 'EFL Cup',
      short_name: null,
    },
    team: { id: MADRID, name: 'Real Madrid' },
    starts: 7,
    sub_appearances: 1,
    goals: 9,
    assists: 0,
    yellow_cards: 2,
    red_cards: 0,
    minutes: {
      coverage: 'available',
      total: 600,
      matches: 8,
      matches_with_minutes: 8,
      supplied_minutes: 600,
    },
    ...over,
  });
  const recordOf = (rows: PlayerSeasonRecord[]): PlayerPage['record'] => ({
    coverage: 'available',
    last_updated_at: '2026-11-07T16:56:00.000Z',
    data: rows,
  });
  const a = {
    ...mbappe,
    record: recordOf([season(S27, LEAGUE), season(S27, CUP), season(S26, LEAGUE)]),
  };
  const b = {
    ...unknown,
    record: recordOf([season(S27, LEAGUE, { goals: 3, assists: 0, yellow_cards: 5 })]),
  };

  beforeEach(() => {
    api.fetchPlayer.mockImplementation(async (id: string) => ({
      ok: true,
      data: id === MBAPPE ? a : b,
    }));
  });

  it('folds every scope into one closed details, grouped by season, naming the choice', async () => {
    const html = await render('en');
    expect(html).toMatch(/<details[^>]*>\s*<summary[^>]*min-h-12/);
    expect(html).not.toMatch(/<details[^>]*open/);
    expect(html).toMatch(/compare-scope-toggle.*Season.*2026\/27 · Premier League/);
    const seasons = html.split('data-testid="compare-season"').slice(1);
    expect(seasons).toHaveLength(2);
    expect(seasons[0]).toContain('2026/27');
    expect(seasons[0]).toContain('EFL Cup');
    expect(seasons[0]).toContain('(one player only)');
    expect(seasons[1]).toContain('2025/26');
    // The table follows the filter; who the players are comes after it.
    expect(html.indexOf('compare-figures')).toBeLessThan(html.indexOf('compare-players'));
    expect(html.indexOf('compare-scopes')).toBeLessThan(html.indexOf('compare-figures'));
  });

  it('bolds the larger figure with a longer bar, and marks nobody on cards or a tie', async () => {
    const html = await render('en');
    const rowOf = (key: string) =>
      html.split('data-testid="compare-row"').find((r) => r.includes(`>${key}<`)) ?? '';
    const goals = rowOf('Goals');
    expect(goals).toContain('data-ahead="a"');
    expect(goals).toMatch(/font-bold[^>]*>9<span class="sr-only"> higher<\/span>/);
    expect(goals).toContain('inline-size:100%');
    expect(goals).toContain('inline-size:33%');
    expect(rowOf('Yellow cards')).toContain('data-ahead="none"');
    expect(rowOf('Yellow cards')).not.toContain('inline-size');
    // 0 against 0: no mark, no bar.
    expect(rowOf('Assists')).toContain('data-ahead="none"');
    expect(rowOf('Assists')).not.toContain('inline-size');
  });

  it('heads each column with the name, the club and the position', async () => {
    const heads = (await render('en')).split('data-testid="compare-head"').slice(1);
    expect(heads[0]).toMatch(/Kylian Mbappé.*Real Madrid.* · .*Forward/);
    expect(heads[1]).toMatch(/Nobody Known.*No current team on record.* · .*Position not recorded/);
  });
});

describe('the picker tells namesakes apart (T-1804, D-402)', () => {
  beforeEach(() => {
    api.fetchPlayer.mockImplementation(async (id: string) =>
      id === MBAPPE
        ? { ok: true, data: mbappe }
        : id === UNKNOWN
          ? { ok: true, data: unknown }
          : { ok: false, status: 503 },
    );
    api.fetchSearch.mockResolvedValue({
      ok: true,
      data: {
        query: 'kn',
        types: ['person'],
        results: [
          { type: 'person', id: UNKNOWN, name: 'Nobody Known', secondary: null },
          { type: 'person', id: FRANCE, name: 'Other Known', secondary: 'Somewhere FC' },
        ],
        stories: null,
        groups: null,
        members: null,
      },
    });
  });

  it("gives each candidate his position and club from his own page, else the search's line", async () => {
    const html = renderToStaticMarkup(
      await ComparePlayersPage({
        params: Promise.resolve({ locale: 'en', id: MBAPPE }),
        searchParams: Promise.resolve({ q: 'known' }),
      }),
    );
    const [first = '', second = ''] = html.split('data-testid="compare-candidate"').slice(1);
    expect(first).toMatch(
      /compare-candidate-line[^>]*>Position not recorded · No current team on record/,
    );
    expect(second).not.toContain('compare-candidate-line');
    expect(second).toContain('Somewhere FC');
  });
});

describe('the title of a comparison that does not exist (T-2404)', () => {
  const title = async (id: string, query: Record<string, string> = {}) => {
    const { title: text } = await generateMetadata({
      params: Promise.resolve({ locale: 'en', id }),
      searchParams: Promise.resolve(query),
    });
    return JSON.stringify(text);
  };
  beforeEach(() => {
    api.fetchPlayer.mockImplementation(async (id: string) =>
      id === MBAPPE ? { ok: true, data: mbappe } : { ok: false, status: 404, error: 'x' },
    );
  });

  it('is the not-found title for an unknown player, with or without a second one', async () => {
    expect(await title(UNKNOWN)).toContain('Page not found');
    expect(await title(UNKNOWN, { with: MBAPPE })).toContain('Page not found');
    expect(await title(MBAPPE, { with: UNKNOWN })).toContain('Page not found');
  });

  it("stays the picker's for a player who exists, and on an error that is not a 404", async () => {
    expect(await title(MBAPPE)).toContain('Compare players');
    expect(await title(MBAPPE, { with: MBAPPE })).toContain('Compare players');
    api.fetchPlayer.mockResolvedValue({ ok: false, status: 503, error: 'x' });
    expect(await title(UNKNOWN)).toContain('Compare players');
  });
});

describe('a merged-away player is compared as his survivor (T-1865b, D-453)', () => {
  const LOSER = '00000000-0000-4000-8000-00000000c0de';

  it('redirects for good when the second player merged away, the query kept', async () => {
    api.fetchPlayer.mockImplementation(async (id: string) => ({
      ok: true,
      data: id === MBAPPE ? mbappe : { ...unknown, moved_to: UNKNOWN },
    }));
    await expect(
      ComparePlayersPage({
        params: Promise.resolve({ locale: 'en', id: MBAPPE }),
        searchParams: Promise.resolve({ with: LOSER, season: 's1' }),
      }),
    ).rejects.toThrow(
      `permanent redirect to /en/player/${MBAPPE}/compare?season=s1&with=${UNKNOWN}`,
    );
  });

  it('redirects when the first player merged away, keeping ?with=', async () => {
    api.fetchPlayer.mockImplementation(async (id: string) => ({
      ok: true,
      data: id === LOSER ? { ...mbappe, moved_to: MBAPPE } : unknown,
    }));
    await expect(
      ComparePlayersPage({
        params: Promise.resolve({ locale: 'fa', id: LOSER }),
        searchParams: Promise.resolve({ with: UNKNOWN }),
      }),
    ).rejects.toThrow(`permanent redirect to /fa/player/${MBAPPE}/compare?with=${UNKNOWN}`);
  });

  it('lands on the picker in one hop when the comparison is of one man with himself', async () => {
    api.fetchPlayer.mockImplementation(async (id: string) => ({
      ok: true,
      data: id === LOSER ? { ...mbappe, moved_to: MBAPPE } : mbappe,
    }));
    const hop = (id: string, query: Record<string, string>) =>
      ComparePlayersPage({
        params: Promise.resolve({ locale: 'en', id }),
        searchParams: Promise.resolve(query),
      });
    const picker = `permanent redirect to /en/player/${MBAPPE}/compare?q=x`;
    // The tombstone with his survivor, either way round, and with himself.
    await expect(hop(LOSER, { with: MBAPPE, q: 'x' })).rejects.toThrow(picker);
    await expect(hop(MBAPPE, { with: LOSER, q: 'x' })).rejects.toThrow(picker);
    await expect(hop(LOSER, { with: LOSER, q: 'x' })).rejects.toThrow(picker);
  });
});
