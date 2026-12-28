import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlayerMatch, PlayerPage, PlayerSeasonRecord } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  ageOn,
  clubBasisText,
  clubClaim,
  goalsPer90,
  latestSeason,
  lineupTeam,
  positionValue,
  playerTabHref,
  readPlayerTab,
  seasonGroups,
  seasonTotals,
  spellsCoverage,
} from '@/lib/player';

vi.mock('@/lib/auth-actions', () => ({
  followAction: async () => undefined,
  unfollowAction: async () => undefined,
}));

const {
  LastMatchesPanel,
  PlayerAbout,
  PlayerHeader,
  PlayerMatchesPanel,
  RecordPanel,
  SeasonFilter,
  SeasonTilesPanel,
  SpellsPanel,
} = await import('./player-page');
const { PlayerAvailabilitySection } = await import('./player-availability');

/**
 * The player page in the Stadiomind Design System (T-1500, D-271): the photo
 * in the club's ring, the facts (age, height, foot) each a figure or its
 * "not supplied" badge, the season in tiles with minutes never shown as a
 * zero, the career by season in its own scrolling box, the last six matches
 * and the next match, every module's coverage as a badge, and each score
 * beside its own team in Persian digits on `/fa`.
 */

const PERSON = '00000000-0000-4000-8000-000000000701';
const PHYSICAL = /\b(?:m|p|border|rounded)-?[lr]-|\b(?:left|right)-\d|text-(?:left|right)\b/;
const HERE = __dirname;
const PAGE = readFileSync(
  join(HERE, '..', 'app', '[locale]', 'player', '[id]', 'page.tsx'),
  'utf8',
);
const COMPONENT = readFileSync(join(HERE, 'player-page.tsx'), 'utf8');
const AVAILABILITY = readFileSync(join(HERE, 'player-availability.tsx'), 'utf8');

function row(over: Partial<PlayerSeasonRecord> = {}): PlayerSeasonRecord {
  return {
    season: { id: 's2', label: '2026/27' },
    competition: { id: 'pgpl', name: 'Persian Gulf Pro League', short_name: 'Pro League' },
    team: { id: 'tractor', name: 'Tractor' },
    starts: 7,
    sub_appearances: 0,
    goals: 0,
    assists: 1,
    yellow_cards: 0,
    red_cards: 0,
    minutes: {
      coverage: 'not_supplied',
      total: null,
      matches: 7,
      matches_with_minutes: 0,
      supplied_minutes: 0,
    },
    ...over,
  };
}

const WHOLE = {
  coverage: 'available',
  total: 551,
  matches: 7,
  matches_with_minutes: 7,
  supplied_minutes: 551,
} as const;

function match(over: Partial<PlayerMatch> = {}): PlayerMatch {
  return {
    fixture: {
      id: 'f1',
      kickoff_at: '2026-10-08T14:00:00.000Z',
      status: 'finished',
      round: null,
      stage: null,
      home: { id: 'tractor', name: 'Tractor', short_name: null },
      away: { id: 'esteghlal', name: 'Esteghlal', short_name: null },
      score: { home: 3, away: 1 },
      competition: { id: 'pgpl', name: 'Persian Gulf Pro League', short_name: 'Pro League' },
      season: { id: 's2', label: '2026/27' },
      after_extra_time: false,
      penalties: null,
    },
    team: { id: 'tractor', name: 'Tractor' },
    role: 'starter',
    came_on: false,
    goals: 0,
    assists: 1,
    yellow_cards: 1,
    red_cards: 0,
    expected_goals: null,
    ...over,
  };
}

function page(over: Partial<PlayerPage> = {}): PlayerPage {
  return {
    person: {
      id: PERSON,
      full_name: 'Alireza Beiranvand',
      known_as: null,
      localised_name: null,
      date_of_birth: null,
      nationality: { id: 'ir', name: 'Iran', code: 'IR' },
      height_cm: null,
      preferred_foot: null,
    },
    current_spell: {
      team: { id: 'tractor', name: 'Tractor', short_name: null },
      start_date: '2025-07-01',
      end_date: null,
      shirt_number: 1,
      position: 'goalkeeper',
      on_loan: false,
    },
    spells: [],
    record: {
      coverage: 'limited',
      last_updated_at: null,
      data: [
        row(),
        row({ competition: { id: 'fr', name: 'Friendlies', short_name: null } }),
        row({ season: { id: 's1', label: '2025/26' }, starts: 17 }),
      ],
    },
    recent_matches: { coverage: 'available', last_updated_at: null, data: [match()] },
    availability: {
      team: { id: 'tractor', name: 'Tractor', short_name: null, basis: 'spell' },
      fixture: null,
      listing: { coverage: 'not_supplied', last_updated_at: null, data: null },
      reason: 'no_next_match',
    },
    last_updated_at: null,
    ...over,
  };
}

describe('the player page’s helpers', () => {
  it('reads ?tab= and keeps the season only where a tab filters by it', () => {
    expect(readPlayerTab({ tab: 'career' })).toBe('career');
    expect(readPlayerTab({ tab: 'nope' })).toBe('overview');
    expect(playerTabHref('en', PERSON, 'overview', 's1')).toBe(`/en/player/${PERSON}`);
    expect(playerTabHref('en', PERSON, 'career', 's1')).toBe(`/en/player/${PERSON}?tab=career`);
    expect(playerTabHref('fa', PERSON, 'stats', 's1')).toBe(
      `/fa/player/${PERSON}?tab=stats&season=s1`,
    );
  });

  it('takes the newest season’s first row for the tiles and names the rest', () => {
    const latest = latestSeason(page().record.data!);
    expect(latest?.row.competition.name).toBe('Persian Gulf Pro League');
    expect(latest?.others.map((r) => r.competition.name)).toEqual(['Friendlies']);
    expect(latestSeason([])).toBeNull();
    expect(spellsCoverage([])).toBe('not_supplied');
  });

  it('groups the record by season in its order, and totals a season', () => {
    const groups = seasonGroups(page().record.data!);
    expect(groups.map((g) => [g.season.label, g.rows.length])).toEqual([
      ['2026/27', 2],
      ['2025/26', 1],
    ]);
    expect(seasonTotals([row({ goals: 2 }), row({ goals: 1, sub_appearances: 2 })])).toEqual({
      goals: 3,
      appearances: 16,
    });
  });

  it('says "at least" where only its events prove a match (T-2220, D-537)', () => {
    const p = page();
    const rows = [row({ starts: 1, sub_appearances: 0, events_only: 2 })];
    const proved = { ...p, record: { ...p.record, data: rows } } as PlayerPage;
    const text = (html: string) => html.replace(/<[^>]+>/g, '');
    const tiles = (locale: string) =>
      text(renderToStaticMarkup(<SeasonTilesPanel page={proved} locale={locale} />));
    expect(tiles('en')).toContain('at least 3 appearances');
    expect(tiles('fa')).toContain('دست‌کم ۳ بازی');
    const table = renderToStaticMarkup(
      <RecordPanel page={proved} rows={rows} locale="en" full={false} testId="career" />,
    );
    expect(text(table)).toContain('+2 matches not in our line-ups, from their events');
  });

  it('rates goals per 90 only over whole minutes, never "at least" or a few off the bench', () => {
    expect(goalsPer90(4, WHOLE)?.toFixed(2)).toBe('0.65');
    expect(goalsPer90(1, { ...WHOLE, total: 30, supplied_minutes: 30 })).toBeNull();
    expect(goalsPer90(4, { ...WHOLE, coverage: 'limited', total: null })).toBeNull();
    expect(goalsPer90(4, row().minutes)).toBeNull();
  });
});

describe('the player header', () => {
  const header = (p: PlayerPage, locale = 'en') =>
    renderToStaticMarkup(
      <PlayerHeader page={p} locale={locale} tab="overview" seasonId={null} follow={null} />,
    );

  it('puts position and shirt above the name, the club in the identity line, compare and the tabs', () => {
    const html = header(page());
    expect(html).toContain('Goalkeeper · No. 1');
    expect(html).toMatch(/data-testid="title"[^>]*>Alireza Beiranvand</);
    expect(html).toMatch(/data-testid="current-team".*Tractor/);
    expect(html).toContain('data-testid="compare-with"');
    expect(html).toContain(`action="/en/player/${PERSON}/compare"`);
    expect(html).toMatch(/aria-current="page"[^>]*data-testid="player-tab-overview"/);
  });

  it('rings the photo in the theme’s line, never the club’s colour (T-1758, D-375)', () => {
    const none = header(page());
    expect(none).toMatch(
      /class="[^"]*border-strong[^"]*" data-testid="photo-ring" data-ring="neutral"/,
    );
    expect(none).not.toMatch(/style="[^"]*(?:background|color)/);
    const spell = page().current_spell!;
    const villa = header(
      page({ current_spell: { ...spell, team: { ...spell.team, colour: '#88002d' } } }),
    );
    expect(villa).toMatch(/data-testid="photo-ring" data-ring="neutral"/);
    expect(villa).not.toContain('#88002d');
    // 64px on a phone with its ring (58 + 3 + 3), 96 from 768px.
    expect(villa).toMatch(/max-md:size-14\.5/);
  });

  describe('on a phone (T-1758, D-375)', () => {
    const lineupClub = page({
      current_spell: null,
      person: {
        ...page().person,
        date_of_birth: '2009-12-31',
        height_cm: 183,
        preferred_foot: null,
      },
      club: {
        coverage: 'available',
        last_updated_at: '2026-11-04T20:00:00.000Z',
        data: {
          team: { id: 'arsenal', name: 'Arsenal', short_name: null, colour: '#db0007' },
          basis: 'lineup',
          since: '2026-11-04',
          on_loan: false,
        },
      },
    });

    it('is one identity row: the photo beside the role, the name and the club line', () => {
      const html = header(page());
      expect(html).toMatch(/class="flex flex-wrap items-center gap-x-3[^"]*md:pt-8/);
      // The name a size for a phone's row, the display size from 768px.
      expect(html).toMatch(/class="[^"]*text-2xl[^"]*md:text-display-3[^"]*" data-testid="title"/);
      expect(html).not.toMatch(/text-center/);
    });

    it('puts the facts held on one line, and leaves the boxes to the desktop', () => {
      const html = header(lineupClub);
      expect(html).toMatch(
        /class="basis-full text-sm text-muted md:hidden" data-testid="facts-line"/,
      );
      expect(html).toMatch(/class="hidden [^"]*md:grid[^"]*" data-testid="facts"/);
      const line = /data-testid="facts-line">([^<]*)</.exec(html)?.[1] ?? '';
      // A fact we do not hold (the foot) is not on the line: About says it.
      expect(line).toMatch(/^Age \d+ · born 31 December 2009 · Height 183 cm$/);
      // With nothing held there is no empty line.
      expect(header(page())).not.toContain('facts-line');
    });

    it('says "per line-up of" the date whole on the club line, the long sentence from 768px', () => {
      const html = header(lineupClub);
      expect(html).toContain(
        '<span class="md:hidden" data-testid="per-lineup">per line-up of 4 Nov 2026</span>',
      );
      expect(html).toContain(
        '<span class="max-md:hidden">from the latest club line-up that names this player, 4 November 2026</span>',
      );
      // Never a tooltip: nothing on the line is said only on hover.
      expect(html).not.toMatch(/data-testid="current-club"[^>]*title=/);
      expect(header(lineupClub, 'fa')).toMatch(/data-testid="per-lineup">بر پایه‌ی ترکیب /);
      // Other bases are short already and stay as they were.
      const squad = header(
        page({
          current_spell: null,
          club: {
            ...lineupClub.club!,
            data: { ...lineupClub.club!.data!, basis: 'squad' },
          },
        }),
      );
      expect(squad).not.toContain('per-lineup');
    });

    it('opens the overview on the season, before anything else under the tabs', () => {
      const overview = PAGE.slice(PAGE.indexOf('{overview && ('));
      const season = overview.indexOf('<SeasonTilesPanel');
      expect(season).toBeGreaterThan(0);
      for (const later of ['<RecordPanel', '<LastMatchesPanel', '<PlayerAbout']) {
        expect(overview.indexOf(later)).toBeGreaterThan(season);
      }
    });

    it('says every fact in About, a missing one as not supplied, and the whole club sentence (rule 3)', () => {
      const html = renderToStaticMarkup(<PlayerAbout page={lineupClub} locale="en" />);
      expect(html).toMatch(/class="[^"]*md:hidden[^"]*" data-testid="player-about"/);
      expect(html).toContain('>About<');
      expect(html).toMatch(
        /data-testid="about-foot" data-coverage="not_supplied">.*Preferred foot.*data-coverage-badge="not_supplied"/,
      );
      expect(html).toMatch(/data-testid="about-age" data-coverage="available">.*\(born /);
      expect(html).toContain(
        'Arsenal · from the latest club line-up that names this player, 4 November 2026',
      );
      const fa = renderToStaticMarkup(<PlayerAbout page={lineupClub} locale="fa" />);
      expect(fa).toContain('>درباره<');
      expect(fa).toMatch(/data-testid="about-foot" data-coverage="not_supplied"/);
      // A player with no club on record says so in About too.
      const clubless = renderToStaticMarkup(
        <PlayerAbout
          page={page({
            current_spell: null,
            club: { coverage: 'not_supplied', last_updated_at: null, data: null },
          })}
          locale="en"
        />,
      );
      expect(clubless).toContain('No current team on record');
    });

    it('puts Compare behind a 44px button beside Follow, the same form inside', () => {
      const html = header(page());
      expect(html).toMatch(/class="fold-row [^"]*"/);
      expect(html).toMatch(
        /<details class="compare-fold group flex-1 md:flex-none" data-testid="compare-fold"><summary class="[^"]*min-h-touch[^"]*" data-testid="compare-toggle">Compare with…/,
      );
      expect(html).toMatch(/data-testid="compare-toggle">.*<form[^>]*data-testid="compare-with"/);
    });
  });

  it('names the team of his latest line-up, as a line-up, when no spell is open (T-1394)', () => {
    // No open spell, but he started for Liverpool on 11 October: "no current
    // team" beside that line-up was the contradiction the audit found.
    const latest = match({
      team: { id: 'liverpool', name: 'Liverpool' },
      fixture: { ...match().fixture, kickoff_at: '2026-10-11T15:30:00.000Z' },
    });
    const p = page({
      current_spell: null,
      recent_matches: { coverage: 'available', last_updated_at: null, data: [latest, match()] },
    });
    expect(lineupTeam(p)).toEqual({
      team: { id: 'liverpool', name: 'Liverpool' },
      day: '2026-10-11',
    });
    const html = header(p);
    expect(html).toMatch(
      /data-testid="current-team-lineup".*href="\/en\/team\/liverpool".*Liverpool/,
    );
    expect(html).toContain('from the latest line-up that names this player, 11 October 2026');
    expect(html).toContain('no current spell on record');
    expect(html).not.toContain('No current team on record');
    // In Persian, the sentence is the catalogue's and the date the Persian calendar's.
    const fa = header(p, 'fa');
    expect(fa).toContain('بر پایه‌ی آخرین ترکیبی که نام این بازیکن در آن آمده');
    expect(fa).not.toContain('2026-10-11');
  });

  it('names the club the API gives with what says so, and the national team for the nationality (T-1629)', () => {
    // Javier Llabrés: last line-up for Mallorca in May, in Burgos's squad list since.
    const p = page({
      current_spell: null,
      position: {
        coverage: 'limited',
        last_updated_at: null,
        data: { value: 'forward', basis: 'lineup' },
      },
      club: {
        coverage: 'available',
        last_updated_at: '2026-10-22T03:41:00.000Z',
        data: {
          team: { id: 'burgos', name: 'Burgos', short_name: null, colour: '#7a1f2b' },
          basis: 'squad',
          since: '2026-10-22',
          on_loan: false,
        },
      },
      national_team: {
        team: { id: 'spain', name: 'Spain', short_name: null },
        last_lineup: '2026-10-05',
      },
    });
    expect(clubClaim(p)).toEqual(p.club?.data);
    const html = header(p);
    expect(html).toMatch(
      /data-testid="current-club" data-basis="squad".*href="\/en\/team\/burgos".*Burgos/,
    );
    expect(html).toContain('in the club’s squad list, read 22 October 2026');
    expect(html).toMatch(/data-testid="national-team".*href="\/en\/team\/spain".*Spain/);
    expect(html).not.toContain('>Iran<');
    // The position by T-1603's rule, with no spell to name it.
    expect(html).toContain('data-testid="band-eyebrow"');
    expect(html).toMatch(/data-testid="band-eyebrow"[^>]*>Forward</);
    // The club's colour frames nothing on this page now (D-375).
    expect(html).not.toContain('#7a1f2b');
    expect(html).not.toContain('current-team-lineup');
    expect(header(p, 'fa')).toContain('در فهرست بازیکنان باشگاه، خوانده‌شده در');
  });

  it('never names a national team as the club: no club, then the national team (T-1629)', () => {
    // His latest line-up was for his country; the API names no club.
    const p = page({
      current_spell: null,
      club: { coverage: 'not_supplied', last_updated_at: null, data: null },
      national_team: {
        team: { id: 'iran', name: 'Iran', short_name: null },
        last_lineup: '2026-10-14',
      },
      recent_matches: {
        coverage: 'available',
        last_updated_at: null,
        data: [match({ team: { id: 'iran', name: 'Iran' } })],
      },
    });
    expect(clubClaim(p)).toBeNull();
    const html = header(p);
    expect(html).toContain('No current team on record');
    expect(html).not.toContain('current-team-lineup');
    expect(html).toMatch(/data-testid="national-team".*href="\/en\/team\/iran".*Iran/);
  });

  it('says what each club claim rests on', () => {
    const club = (basis: 'spell' | 'squad' | 'transfer' | 'lineup') => ({
      team: { id: 't', name: 'T', short_name: null },
      basis,
      since: '2026-08-31',
      on_loan: false,
    });
    expect(clubBasisText('en', club('spell'))).toBe('since 31 August 2026');
    expect(clubBasisText('en', club('transfer'))).toBe('joined 31 August 2026');
    expect(clubBasisText('en', club('lineup'))).toBe(
      'from the latest club line-up that names this player, 31 August 2026',
    );
    expect(clubBasisText('fa', club('transfer'))).toMatch(/^پیوسته در /);
    // An API older than T-1629: the open spell, or nothing.
    expect(clubClaim(page())).toMatchObject({ basis: 'spell', team: { id: 'tractor' } });
    expect(positionValue(page())).toBe('goalkeeper');
    expect(
      positionValue(
        page({ position: { coverage: 'not_supplied', last_updated_at: null, data: null } }),
      ),
    ).toBeNull();
  });

  it('keeps "no current team" when neither a spell nor a line-up names a team', () => {
    const none = page({
      current_spell: null,
      recent_matches: { coverage: 'not_supplied', last_updated_at: null, data: null },
    });
    expect(lineupTeam(none)).toBeNull();
    expect(header(none)).toContain('No current team on record');
    // An open spell is the answer; the line-up is not asked.
    expect(lineupTeam(page())).toBeNull();
  });

  it('says each fact we do not hold is not supplied, never a guessed value', () => {
    const html = header(page());
    for (const fact of ['age', 'height', 'foot']) {
      expect(html).toMatch(
        new RegExp(
          `data-testid="fact-${fact}" data-coverage="not_supplied">(?:(?!data-testid="fact-).)*data-coverage-badge="not_supplied"`,
        ),
      );
    }
    expect(html.match(/data-coverage-badge="not_supplied"/g)).toHaveLength(3);
    expect(html).not.toContain('cm');
    expect(html).not.toMatch(/(?:Left|Right|Either) foot/);
  });

  it('shows the facts we hold, with the birth date under the age, in the reader’s digits', () => {
    const held = page({
      person: {
        ...page().person,
        date_of_birth: '1992-06-15',
        height_cm: 175,
        preferred_foot: 'left',
      },
    });
    const age = ageOn('1992-06-15', new Date())!;
    const html = header(held);
    expect(html).toMatch(/data-testid="fact-age" data-coverage="available"/);
    expect(html).toContain(`>${age}<`);
    expect(html).toContain('born 15 June 1992');
    expect(html).toContain('175 cm');
    expect(html).toContain('Left foot');
    expect(html).not.toContain('data-coverage-badge');
    const fa = header(held, 'fa');
    expect(fa).toContain('۱۷۵ سانتی‌متر');
    expect(fa).toContain('چپ‌پا');
    expect(fa).not.toContain('>175');
  });
});

describe('the season in tiles', () => {
  it('shows a tile per competition, a season tile over them, and the record’s coverage', () => {
    const html = renderToStaticMarkup(<SeasonTilesPanel page={page()} locale="en" />);
    expect(html).toContain('Season 2026/27');
    expect(html).toContain('data-coverage-badge="limited"');
    expect(html.match(/data-testid="tile-competition"/g)).toHaveLength(2);
    expect(html).toMatch(
      /data-testid="tile-season".*All competitions.*>0<.*Goals · 14 appearances/,
    );
    expect(html).toMatch(/Pro League.*Goals · 7 appearances · minutes not supplied/);
    expect(html).toContain('Friendlies');
  });

  it('says minutes the feed never sent are missing, and gives no rate per 90 from them', () => {
    const html = renderToStaticMarkup(<SeasonTilesPanel page={page()} locale="en" />);
    expect(html).toMatch(/data-testid="tile-competition" data-minutes="not_supplied"/);
    expect(html).not.toContain('per 90');
    expect(html).not.toMatch(/\b0 min\b/);
  });

  it('shows minutes “at least” where only some matches carried them, without a rate', () => {
    const limited = row({
      minutes: {
        coverage: 'limited',
        total: null,
        matches: 7,
        matches_with_minutes: 5,
        supplied_minutes: 450,
      },
    });
    const html = renderToStaticMarkup(
      <SeasonTilesPanel
        page={page({ record: { coverage: 'limited', last_updated_at: null, data: [limited] } })}
        locale="en"
      />,
    );
    expect(html).toContain('at least 450 min');
    expect(html).not.toContain('per 90');
    // One row: no season tile repeating it.
    expect(html).not.toContain('data-testid="tile-season"');
  });

  it('gives the goals per 90 over whole minutes, and names the team when the season has two', () => {
    const club = row({ goals: 4, minutes: WHOLE });
    const country = row({
      competition: { id: 'afq', name: 'AFCON qualifying', short_name: null },
      team: { id: 'sen', name: 'Senegal' },
      goals: 1,
    });
    const html = renderToStaticMarkup(
      <SeasonTilesPanel
        page={page({
          record: { coverage: 'available', last_updated_at: null, data: [club, country] },
        })}
        locale="en"
      />,
    );
    expect(html).toContain('Goals · 7 appearances · 551 min · 0.65 per 90');
    expect(html).toContain('AFCON qualifying · Senegal');
    expect(html).toMatch(/AFCON qualifying · Senegal.*>1<.*Goals · /);
  });

  it('says there is no record instead of drawing noughts', () => {
    const html = renderToStaticMarkup(
      <SeasonTilesPanel
        page={page({ record: { coverage: 'not_supplied', last_updated_at: null, data: null } })}
        locale="en"
      />,
    );
    expect(html).toContain('data-testid="player-season-empty"');
    expect(html).not.toContain('data-testid="tile-');
    expect(html).toContain('data-coverage-badge="not_supplied"');
  });

  it('writes the tiles and the season in Persian digits on /fa', () => {
    const html = renderToStaticMarkup(<SeasonTilesPanel page={page()} locale="fa" />);
    expect(html).toContain('۲۰۲۶/۲۷');
    expect(html).toMatch(/data-testid="tile-season".*۱۴/);
    expect(html).not.toMatch(/>[^<]*[0-9]/);
  });

  it('groups a large figure with the Persian separator (U+066C), never a Latin comma', () => {
    const full = row({
      minutes: {
        coverage: 'available',
        total: 2250,
        matches: 25,
        matches_with_minutes: 25,
        supplied_minutes: 2250,
      },
    });
    const p = page({ record: { coverage: 'available', last_updated_at: null, data: [full] } });
    const tiles = renderToStaticMarkup(<SeasonTilesPanel page={p} locale="fa" />);
    expect(tiles).toContain('۲٬۲۵۰');
    const table = renderToStaticMarkup(
      <RecordPanel page={p} rows={[full]} locale="fa" full testId="record" />,
    );
    expect(table).toContain('۲٬۲۵۰');
    expect(tiles + table).not.toMatch(/[۰-۹][,،][۰-۹]/);
  });
});

describe('the career by season', () => {
  const career = (p: PlayerPage, rows = p.record.data!) =>
    renderToStaticMarkup(
      <RecordPanel page={p} rows={rows} locale="en" full={false} testId="career-record" />,
    );

  it('heads each season’s rows with the season once, with substitute appearances and minutes', () => {
    const html = career(page());
    expect(html).toContain('Career by season');
    expect(html.match(/data-testid="record-row"/g)).toHaveLength(3);
    expect(html.match(/scope="rowgroup"/g)).toHaveLength(2);
    expect(html).toMatch(/scope="rowgroup" rowSpan="2"[^>]*><bdi>2026\/27/);
    expect(html).toContain('>Sub<');
    expect(html).toContain('data-testid="record-minutes"');
    expect(html).not.toContain('>Red<');
    expect(html).toContain('data-coverage-badge="limited"');
  });

  it('scrolls in its own named, focusable box, so the page never scrolls sideways', () => {
    const html = career(page());
    expect(html).toMatch(
      /class="overflow-x-auto[^"]*" role="region" aria-labelledby="career-record-caption" tabindex="0"/,
    );
    expect(html).toContain(
      '<caption id="career-record-caption" class="sr-only">Alireza Beiranvand: career by season and competition</caption>',
    );
    // Only from 768px: on a phone nothing in it is wider than the screen (T-2285).
    expect(html).toContain('md:min-w-[40rem]');
    expect(html).not.toMatch(/[ "]min-w-\[40rem\]/);
  });

  /** The phone's list of each row, as [word, value] pairs. */
  const lists = (html: string) =>
    (html.match(/<dl[^>]*data-testid="phone-figures".*?<\/dl>/gs) ?? []).map((list) =>
      [...list.matchAll(/<dt[^>]*>(.*?)<\/dt>.*?<dd[^>]*>(.*?)<\/dd>/gs)].map(([, label, value]) =>
        [label!, value!].map((part) => part.replace(/<[^>]+>/g, '')),
      ),
    );
  /** The columns' heads a phone keeps. */
  const kept = (html: string) =>
    [...html.matchAll(/<th scope="col" class="([^"]*)"[^>]*>(.*?)<\/th>/gs)]
      .filter(([, classes]) => !classes!.split(' ').includes('max-md:hidden'))
      .map(([, , text]) => text!.replace(/<[^>]+>/g, ''));

  it('on a phone keeps goals and assists as columns, the rest under the row (T-2285)', () => {
    const p = page();
    const record = (full: boolean) =>
      renderToStaticMarkup(
        <RecordPanel page={p} rows={p.record.data!} locale="en" full={full} testId="record" />,
      );
    const words = (html: string) => lists(html)[0]!.map(([label]) => label);
    expect(kept(record(false))).toEqual(['Season', 'Competition', 'Goals', 'Assists']);
    expect(kept(record(true))).toEqual(['Season', 'Competition', 'Goals', 'Assists']);
    expect(lists(record(false))).toHaveLength(p.record.data!.length);
    expect(words(record(false))).toEqual(['Starts', 'Sub', 'Minutes']);
    expect(words(record(true))).toEqual(['Starts', 'Sub', 'Yellow', 'Red', 'Minutes']);
    // Every column is in one of the two, and in one only.
    const heads = [...record(true).matchAll(/<th scope="col"[^>]*>(.*?)<\/th>/gs)].map(([, text]) =>
      text!.replace(/<[^>]+>/g, ''),
    );
    expect(heads.filter((head) => head !== 'Club').sort()).toEqual(
      [...kept(record(true)), ...words(record(true))].sort(),
    );
    expect(record(true)).toMatch(/<dl class="[^"]*md:hidden/);
  });

  it('keeps "at least" and the matches it covers on a phone (rule 3, T-2285)', () => {
    const part = row({
      minutes: {
        coverage: 'limited',
        total: null,
        matches: 5,
        matches_with_minutes: 4,
        supplied_minutes: 300,
      },
    });
    expect(lists(career(page(), [part]))[0]!.at(-1)).toEqual([
      'Minutes',
      'at least 300 (4 of 5 matches)',
    ]);
  });

  it('draws the newest seasons alone on a phone’s Overview, with the way to the rest (T-2285)', () => {
    const p = page();
    const some = (phoneSeasons: number) =>
      renderToStaticMarkup(
        <RecordPanel
          page={p}
          rows={p.record.data!}
          locale="en"
          full={false}
          testId="career-record"
          phoneSeasons={phoneSeasons}
          footer={<span>All seasons</span>}
        />,
      );
    // Two seasons on record: the older one is there from 768px, not on a phone.
    const bodies = [...some(1).matchAll(/<tbody class="([^"]*)"/g)].map(([, c]) => c!);
    expect(bodies.map((c) => c.includes('max-md:hidden'))).toEqual([false, true]);
    expect(some(1)).toMatch(/class="[^"]*md:hidden[^"]*" data-testid="record-more"/);
    // Nothing is left out, so nothing points elsewhere.
    expect(some(2)).not.toContain('record-more');
    expect(career(p)).not.toContain('max-md:hidden" data-testid="record-more"');
    expect(PAGE).toContain('phoneSeasons={OVERVIEW_PHONE_SEASONS}');
  });

  it('has the cards on the Stats tab, and says why a season shows nothing', () => {
    const p = page();
    const full = renderToStaticMarkup(
      <RecordPanel page={p} rows={p.record.data!} locale="en" full testId="record" />,
    );
    expect(full).toContain('>Yellow<');
    expect(full).toContain('>Red<');
    const empty = renderToStaticMarkup(
      <RecordPanel page={p} rows={[]} locale="en" full testId="record" />,
    );
    expect(empty).toContain('Nothing on record for this season.');
    expect(empty).not.toContain('<table');
    const none = career(
      page({ record: { coverage: 'not_supplied', last_updated_at: null, data: null } }),
      [],
    );
    expect(none).toContain('No line-ups on record for this player');
    expect(none).toContain('data-coverage-badge="not_supplied"');
  });

  it('writes the seasons in Persian digits, and keeps the tab on the season pills', () => {
    const p = page();
    const html = renderToStaticMarkup(
      <RecordPanel page={p} rows={p.record.data!} locale="fa" full testId="record" />,
    );
    expect(html).toContain('۲۰۲۵/۲۶');
    const pills = renderToStaticMarkup(
      <SeasonFilter
        page={p}
        locale="en"
        tab="stats"
        seasons={[
          { id: 's2', label: '2026/27' },
          { id: 's1', label: '2025/26' },
        ]}
        current="2025/26"
      />,
    );
    expect(pills).toContain(`href="/en/player/${PERSON}?tab=stats&amp;season=s1"`);
    // The chosen one by its label (T-1565), each pill 44px on a phone (T-1568).
    expect(pills.match(/aria-current="true"/g)).toHaveLength(1);
    expect(pills).toMatch(/aria-current="true"[^>]*>2025\/26</);
    expect(pills.match(/min-h-touch/g)).toHaveLength(3);
  });

  it('keeps a season one season when he played it in two competitions or moved mid-way (T-1565)', () => {
    // Lommel's 2026/27 in the Belgian league and Casa Pia's in the Portuguese
    // are two season ids with one label; the API lists a cup's season after
    // an older league season.
    const rows = [
      row({ goals: 2 }),
      row({
        season: { id: 'cup-s2', label: '2026/27' },
        competition: { id: 'cup', name: 'Hazfi Cup', short_name: null },
        goals: 1,
      }),
      row({ season: { id: 's1', label: '2025/26' } }),
      row({
        season: { id: 'cup-s1', label: '2025/26' },
        competition: { id: 'cup', name: 'Hazfi Cup', short_name: null },
      }),
    ];
    const p = page({ record: { coverage: 'available', last_updated_at: null, data: rows } });
    const tiles = renderToStaticMarkup(<SeasonTilesPanel page={p} locale="en" />);
    expect(tiles).toContain('data-testid="tile-season"');
    expect(tiles.match(/data-testid="tile-competition"/g)).toHaveLength(2);
    expect(tiles).toContain('Hazfi Cup');
    const table = renderToStaticMarkup(
      <RecordPanel page={p} rows={rows} locale="en" full={false} testId="career-record" />,
    );
    expect(table.match(/scope="rowgroup"/g)).toHaveLength(2);
    expect(table.match(/rowSpan="2"|rowspan="2"/g)).toHaveLength(2);
  });
});

describe('the matches', () => {
  it('says the year of a match of another year, by the locale’s own calendar (T-2410)', () => {
    vi.useFakeTimers({ now: new Date('2027-01-10T12:00:00Z') });
    try {
      const matches = ['2027-01-03', '2026-12-20', '2025-06-01'].map((day, i) =>
        match({
          fixture: { ...match().fixture, id: `y${i}`, kickoff_at: `${day}T14:00:00.000Z` },
        }),
      );
      const years = (locale: string, timeZone: string) =>
        [
          ...renderToStaticMarkup(
            <LastMatchesPanel
              page={page()}
              matches={matches}
              locale={locale}
              timeZone={timeZone}
            />,
          ).matchAll(/([^<>]*)<span class="block" data-testid="player-match-year">([^<]*)</g),
        ].map((m) => [m[1], m[2]]);
      expect(years('en', 'UTC')).toEqual([
        ['20 Dec', '2026'],
        ['1 Jun', '2025'],
      ]);
      // 20 December and 3 January are one Persian year.
      expect(years('fa', 'Asia/Tehran')).toEqual([['۱۱ خرداد', '۱۴۰۴']]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('lists the last matches with his goals and assists, a dash when none, and the coverage', () => {
    const p = page();
    const matches = [
      match({ goals: 2, assists: 0 }),
      match({ fixture: { ...match().fixture, id: 'f3' }, goals: 1, assists: 1 }),
      match({
        fixture: { ...match().fixture, id: 'f2' },
        assists: 0,
        role: 'bench',
        came_on: false,
      }),
    ];
    const html = renderToStaticMarkup(
      <LastMatchesPanel page={p} matches={matches} locale="en" timeZone="UTC" />,
    );
    expect(html.match(/data-testid="player-match"/g)).toHaveLength(3);
    expect(html).toMatch(/data-testid="player-match-contribution"><span>2 goals<\/span></);
    // One line each, so the side column keeps the sides' names (T-1569).
    expect(html).toMatch(
      /data-testid="player-match-contribution"><span>1 goal<\/span><span>1 assist<\/span></,
    );
    expect(html).toMatch(/data-testid="player-match-contribution">–</);
    expect(html).toContain('Unused sub');
    expect(html).toContain('8 Oct');
    expect(html).toContain('data-coverage-badge="available"');
    const fa = renderToStaticMarkup(
      <LastMatchesPanel page={p} matches={matches} locale="fa" timeZone="Asia/Tehran" />,
    );
    expect(fa).toMatch(/Tractor.*dir="rtl"[^>]*data-testid="player-match-score">۳–۱<.*Esteghlal/);
    const none = renderToStaticMarkup(
      <LastMatchesPanel
        page={page({
          recent_matches: { coverage: 'not_supplied', last_updated_at: null, data: null },
        })}
        matches={[]}
        locale="en"
        timeZone="UTC"
      />,
    );
    expect(none).toContain('data-testid="recent-matches-empty"');
    expect(none).toContain('data-coverage-badge="not_supplied"');
  });

  it('keeps each score beside its own team on /fa, with his line and the coverage', () => {
    const p = page();
    const fa = renderToStaticMarkup(
      <PlayerMatchesPanel
        page={p}
        matches={p.recent_matches.data!}
        locale="fa"
        timeZone="Asia/Tehran"
      />,
    );
    expect(fa).toMatch(/Tractor.*dir="rtl"[^>]*data-testid="player-match-score">۳–۱<.*Esteghlal/);
    const en = renderToStaticMarkup(
      <PlayerMatchesPanel page={p} matches={p.recent_matches.data!} locale="en" timeZone="UTC" />,
    );
    expect(en).toContain('Started');
    expect(en).toContain('Yellow card');
    expect(en).toContain('data-coverage-badge="available"');
    const none = renderToStaticMarkup(
      <PlayerMatchesPanel page={p} matches={[]} locale="en" timeZone="UTC" />,
    );
    expect(none).toContain('data-testid="recent-matches-empty"');
  });

  it('labels a match’s expected goals with their source, and shows nothing it did not supply (T-1432)', () => {
    const p = page();
    const withXg = [
      match({ expected_goals: { source: 'highlightly', figures: { xg: 0.38, xa: 0.1 } } }),
      match({ expected_goals: { source: 'highlightly', figures: { xa: 0.05 } } }),
      match(),
    ];
    const en = renderToStaticMarkup(
      <PlayerMatchesPanel page={p} matches={withXg} locale="en" timeZone="UTC" />,
    );
    const lines = en
      .split('data-testid="player-match-xg"')
      .slice(1)
      .map((line) => line.slice(0, line.indexOf('</li>')));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('Expected goals (xG)');
    expect(lines[0]).toContain('0.38');
    expect(lines[0]).toContain('0.10');
    expect(en).not.toContain('xGOT');
    // No xG supplied: a dash, never 0.00.
    expect(lines[1]).toContain(' –');
    expect(lines.join('')).not.toContain('0.00');
    const fa = renderToStaticMarkup(
      <PlayerMatchesPanel page={p} matches={withXg.slice(0, 1)} locale="fa" timeZone="UTC" />,
    );
    expect(fa).toContain('۰٫۳۸');
  });
});

describe('the clubs and the next match', () => {
  it('says no spells are on record, with a not-supplied badge', () => {
    const html = renderToStaticMarkup(<SpellsPanel page={page()} locale="en" />);
    expect(html).toContain('No spells on record.');
    expect(html).toContain('data-coverage-badge="not_supplied"');
  });

  it('heads the card with the next match and carries the listing’s coverage as a badge', () => {
    const html = renderToStaticMarkup(
      <PlayerAvailabilitySection
        locale="en"
        timeZone="UTC"
        availability={page().availability}
        now={new Date()}
      />,
    );
    expect(html).toContain('data-testid="player-availability"');
    expect(html).toMatch(/<h2[^>]*>Next match</);
    expect(html).toContain('data-coverage-badge="not_supplied"');
  });
});

describe("the clubs' crests (T-1617)", () => {
  const crest = (id: string) => ({
    coverage: 'available' as const,
    url: `/api/media/crest/${id}/0123456789ab.png`,
  });
  const srcs = (html: string) => [...html.matchAll(/<img [^>]*src="([^"]*)"/g)].map((m) => m[1]);
  const spell = {
    team: { id: 'tractor', name: 'Tractor', short_name: null, crest: crest('tractor') },
    start_date: '2025-07-01',
    end_date: null,
    shirt_number: 1,
    position: 'goalkeeper' as const,
    on_loan: false,
  };

  it('draws the crest beside each club of the career and the current club', () => {
    const p = page({ current_spell: spell, spells: [spell] });
    const career = renderToStaticMarkup(<SpellsPanel page={p} locale="en" />);
    expect(srcs(career)).toEqual(['/api/media/crest/tractor/0123456789ab-48.webp']);
    expect(career).toMatch(/tractor\/0123456789ab-48\.webp.*Tractor/);
    const header = renderToStaticMarkup(
      <PlayerHeader page={p} locale="en" tab="overview" seasonId={null} follow={null} />,
    );
    expect(header).toContain('/api/media/crest/tractor/0123456789ab-48.webp');
    expect(career).not.toMatch(PHYSICAL);
  });

  it('puts the crest on each record row and both crests on each match', () => {
    const rows = [row({ team: { id: 'tractor', name: 'Tractor', crest: crest('tractor') } })];
    const record = renderToStaticMarkup(
      <RecordPanel page={page()} rows={rows} locale="en" full testId="record" />,
    );
    // Twice in the row, once at every width: over the competition on a phone,
    // in its own column from 768px (T-2285).
    const club = '/api/media/crest/tractor/0123456789ab-48.webp';
    expect(srcs(record)).toEqual([club, club]);
    expect(record).toMatch(
      /<td class="[^"]*max-md:hidden[^"]*"><a [^>]*href="\/en\/team\/tractor"/,
    );
    expect(record).toMatch(/<span class="[^"]*md:hidden[^"]*"><a [^>]*href="\/en\/team\/tractor"/);
    const m = match();
    const matches = [
      match({
        fixture: {
          ...m.fixture,
          home: { ...m.fixture.home, crest: crest('tractor') },
          away: { ...m.fixture.away, crest: { coverage: 'not_supplied', url: null } },
        },
      }),
    ];
    const html = renderToStaticMarkup(
      <LastMatchesPanel page={page()} matches={matches} locale="en" timeZone="UTC" />,
    );
    // The home crest, then the away side's lettered mark: none is held for it.
    expect(srcs(html)).toEqual(['/api/media/crest/tractor/0123456789ab-48.webp']);
    expect(html).toMatch(/Tractor.*data-letters="E".*Esteghlal/s);
  });
});

describe('the review of 2026-10-26', () => {
  it('gives the name block its basis only in the desktop row, not as a phone height (T-1567)', () => {
    expect(COMPONENT).toContain('md:flex-[1_1_18rem]');
    expect(COMPONENT).not.toMatch(/[s"]flex-[1_1_18rem]/);
  });

  it('names the zone of the Overview’s times, and leaves out a second empty table (T-1566, T-1569)', () => {
    expect(PAGE).toContain('data-testid="player-zone"');
    expect(PAGE).toContain('{record.length > 0 && (');
    expect(PAGE).toContain('seasonLabelOf(');
  });
});

describe('logical properties only (rule 7)', () => {
  it('uses no physical left or right in the page or its components', () => {
    expect(PAGE).not.toMatch(PHYSICAL);
    expect(COMPONENT).not.toMatch(PHYSICAL);
    expect(AVAILABILITY).not.toMatch(PHYSICAL);
  });
});
