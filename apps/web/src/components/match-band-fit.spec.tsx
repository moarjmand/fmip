import type { FixtureNote, MatchCentre, MatchIncident } from '@fmip/contracts';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { matchWords } from '@/lib/words-server';
import { LiveClockProvider } from './live-age';
import { NAME_WRAP } from '@/lib/word-fit';
import { MatchCentreView, sideNameFit } from './match-centre-view';
import { liveSlots } from './match-live-slots';
import { matchNotesHero } from './match-note';

vi.mock('./use-hydrated', () => ({ useHydrated: () => true }));

/**
 * The match band's markup for the cases a browser measures (T-1947, finding
 * qa-2026-11-20-01).
 *
 * The E2E build has no API, so no match, and Playwright cannot render a
 * component of ours itself. So this spec renders the real `MatchCentreView`
 * and keeps its band (`<header data-testid="match-header">`) in
 * `tests/e2e/fixtures/match-band/`, and `tests/e2e/scorer-fit.spec.ts` puts
 * those files into the real page, with its production CSS, at phone width.
 * The band measured there is the component's own markup, not a copy written
 * by hand: when the band changes, this spec fails until the files are written
 * again (`pnpm --filter @fmip/web exec vitest run src/components/match-band-fit.spec.tsx -u`),
 * and the browser then measures the new band.
 */

const empty = { coverage: 'not_supplied' as const, last_updated_at: null, data: null };
const team = (id: string, name: string) => ({
  id,
  name,
  short_name: null,
  code: null,
  formation: null,
  coach: null,
});
const goal = (
  minute: number,
  side: 'home' | 'away',
  name: string,
  added: number | null = null,
): MatchIncident => ({
  id: `goal-${minute}-${added ?? 0}`,
  sequence: minute * 10 + (added ?? 0),
  minute,
  added_time: added,
  kind: 'goal',
  side,
  player: { id: `p-${name}`, name },
  related_player: null,
  detail: null,
});

type Sides = { home: string; away: string };
const centre = (
  teams: Sides,
  scores: Partial<MatchCentre['fixture']['scores']>,
  goals: MatchIncident[],
  notes: FixtureNote[] = [],
) =>
  ({
    fixture: {
      id: 'f1',
      kickoff_at: '2026-11-20T03:00:00.000Z',
      status: 'finished',
      minute: null,
      competition: { id: 'c', name: 'MLS', short_name: null, country_id: null },
      season: { id: 's', label: '2026' },
      stage: null,
      round: null,
      group_name: null,
      leg: null,
      home: team('h', teams.home),
      away: team('a', teams.away),
      scores: {
        current: { home: 1, away: 1 },
        half_time: { home: 1, away: 0 },
        full_time: { home: 1, away: 1 },
        extra_time: null,
        penalties: null,
        aggregate: null,
        ...scores,
      },
      venue: null,
      is_neutral_venue: false,
      referee: null,
      attendance: null,
      periods: [],
      last_updated_at: '2026-11-20T06:00:00.000Z',
      freshness: null,
    },
    timeline: { coverage: 'available', last_updated_at: null, data: goals },
    statistics: empty,
    lineups: empty,
    availability: empty,
    player_statistics: empty,
    player_expected_goals: { ...empty, source: 'highlightly', unplaced: 0 },
    form: { home: empty, away: empty },
    head_to_head: empty,
    coverage: {
      scores: 'available',
      incidents: 'available',
      lineups: 'available',
      statistics: 'available',
      standings: 'available',
      availability: 'available',
      advanced_statistics: 'not_supplied',
    },
    notes,
  }) as MatchCentre;

type Locale = 'en' | 'fa';
// The reported match: Seattle Sounders v Real Salt Lake, 1-1 and 2-4 on
// penalties, as each page names the sides.
const SOUNDERS: Record<Locale, Sides> = {
  en: { home: 'Seattle Sounders', away: 'Real Salt Lake' },
  fa: { home: 'سیاتل ساندرز', away: 'رئال سالت لیک' },
};
const SHOOTOUT = { extra_time: { home: 1, away: 1 }, penalties: { home: 2, away: 4 } };

const CASES: Record<string, (locale: Locale) => MatchCentre> = {
  // As reported: the long line under the score, a scorer a side.
  reported: (locale) =>
    centre(SOUNDERS[locale], SHOOTOUT, [
      goal(36, 'home', 'Albert Rusnák'),
      goal(63, 'away', 'Morgan Guilavogui'),
    ]),
  // The same band with the longest units: three minutes, two scorers a side.
  crowded: (locale) =>
    centre(SOUNDERS[locale], SHOOTOUT, [
      goal(12, 'home', 'Dominic Calvert-Lewin'),
      goal(45, 'home', 'Dominic Calvert-Lewin', 2),
      goal(90, 'home', 'Dominic Calvert-Lewin', 4),
      goal(88, 'home', 'Albert Rusnák'),
      goal(63, 'away', 'Morgan Guilavogui'),
      goal(70, 'away', 'Jean-Ricner Bellegarde'),
    ]),
  // An ordinary result: nothing in it is long, and nothing may be cut or wrapped.
  ordinary: (locale) =>
    centre(
      locale === 'fa' ? { home: 'چلسی', away: 'آرسنال' } : { home: 'Chelsea', away: 'Arsenal' },
      {},
      [goal(36, 'home', 'Nicolas Jackson'), goal(63, 'away', 'Morgan Guilavogui')],
    ),
  // An editor's two notes under the score (T-1987, D-473): the stop with its
  // minute, duration and cause, and the moved ground, each with its source.
  noted: (locale) =>
    centre(
      locale === 'fa'
        ? { home: 'بشیکتاش', away: 'هاپوئل بئرشبع' }
        : { home: 'Beşiktaş', away: "Hapoel Be'er Sheva" },
      { current: { home: 2, away: 1 }, full_time: { home: 2, away: 1 } },
      [
        goal(13, 'home', 'Tammy Abraham'),
        goal(40, 'away', 'Kenny Saief'),
        goal(71, 'home', 'Rafa Silva'),
      ],
      [
        {
          id: 'note-stop',
          kind: 'play_stopped',
          cause: 'crowd_trouble',
          minute: 26,
          duration_minutes: 30,
          source: { name: 'UEFA', url: 'https://www.uefa.com/uefaeuropaleague/' },
          noted_at: '2026-11-29T10:00:00.000Z',
          edited_at: null,
        },
        {
          id: 'note-moved',
          kind: 'venue_moved',
          cause: 'security',
          minute: null,
          duration_minutes: null,
          source: { name: 'UEFA', url: 'https://www.uefa.com/uefaeuropaleague/news/' },
          noted_at: '2026-11-29T10:00:00.000Z',
          edited_at: null,
        },
      ],
    ),
};

/**
 * Before kick-off (T-1989): the clock "15:00" is the band's widest figure and
 * leaves each side 96px at 375, where "Manchester" broke inside the word in
 * the 2026-11-30 screenshots. The freshness line says its day, "Data checked
 * yesterday (29 Nov 2026, 23:11)", two lines at 375 in English.
 */
const NOW = Date.parse('2026-11-30T09:00:00.000Z');
const scheduled = (teams: Sides): MatchCentre => {
  const c = centre(teams, {}, []);
  return {
    ...c,
    fixture: {
      ...c.fixture,
      status: 'scheduled',
      kickoff_at: '2026-12-01T15:00:00.000Z',
      scores: {
        current: null,
        half_time: null,
        full_time: null,
        extra_time: null,
        penalties: null,
        aggregate: null,
      },
      venue: { id: 'v', name: 'Old Trafford', city: 'Manchester' },
      last_updated_at: '2026-11-29T23:11:00.000Z',
    },
    timeline: empty,
  } as MatchCentre;
};
const SCHEDULED: Record<string, (locale: Locale) => MatchCentre> = {
  // The reported side, and one a size smaller (13 letters).
  scheduled: (locale) =>
    scheduled(
      locale === 'fa'
        ? { home: 'منچستر یونایتد', away: 'ولورهمپتون واندررز' }
        : { home: 'Manchester United', away: 'Wolverhampton Wanderers' },
    ),
  // The Persian names as production stores them (`persian-club-names.sql`):
  // one word of thirteen letters, and one of twelve with a ZWNJ inside. Both
  // fit at 16px and are drawn as they always were (review of #994).
  'scheduled-stored': (locale) =>
    scheduled(
      locale === 'fa'
        ? { home: 'منچستریونایتد', away: 'ترابزون‌اسپور' }
        : { home: 'Manchester United', away: 'Trabzonspor' },
    ),
  // The longest word a side has (15 letters), two sizes smaller.
  'scheduled-long': (locale) =>
    scheduled(
      locale === 'fa'
        ? { home: 'بوروسیا مونشن‌گلادباخ', away: 'بایر لورکوزن' }
        : { home: 'Borussia Mönchengladbach', away: 'Bayer Leverkusen' },
    ),
};

const band = (c: MatchCentre, locale: Locale, now?: number): string => {
  const words = matchWords(locale);
  const html = renderToStaticMarkup(
    <LiveClockProvider
      value={{ now: undefined, behind: { events: false, stats: false }, drawnAt: undefined }}
    >
      <MatchCentreView
        words={words}
        centre={c}
        timeZone="Europe/London"
        locale={locale}
        now={now}
        hero={{ note: matchNotesHero(locale, c.fixture, c.notes) }}
        slots={liveSlots({ centre: c, locale, timeZone: 'Europe/London', words })}
      />
    </LiveClockProvider>,
  );
  const start = html.indexOf('<header');
  return `${html.slice(start, html.indexOf('</header>', start))}</header>\n`;
};

describe('the match band a browser measures (T-1947)', () => {
  for (const [name, build] of Object.entries(CASES))
    for (const locale of ['en', 'fa'] as const)
      it(`${name}, ${locale}: the kept band is the band as drawn`, async () => {
        const html = band(build(locale), locale);
        expect(html).toContain('data-testid="match-header"');
        expect(html).toContain('data-testid="scorers-away"');
        await expect(html).toMatchFileSnapshot(
          fileURLToPath(
            new URL(`../../tests/e2e/fixtures/match-band/${name}-${locale}.txt`, import.meta.url),
          ),
        );
      });

  for (const [name, build] of Object.entries(SCHEDULED))
    for (const locale of ['en', 'fa'] as const)
      it(`${name}, ${locale}: the kept band is the band as drawn`, async () => {
        const html = band(build(locale), locale, NOW);
        expect(html).toContain('data-testid="match-header"');
        expect(html).toContain('data-testid="freshness-line"');
        await expect(html).toMatchFileSnapshot(
          fileURLToPath(
            new URL(`../../tests/e2e/fixtures/match-band/${name}-${locale}.txt`, import.meta.url),
          ),
        );
      });

  // T-2009 (des-2026-10-31-01's remainder): the scorers under each side's
  // name are text, not targets -- no link, button or focusable element in
  // either list -- so WCAG 2.5.8's 24px minimum has nothing there to apply
  // to. Measured at 1440 and 375 px on local data: 0 links, units 20 and
  // 16 px tall. A scorer made a link must also be made 24px tall.
  it('the scorers under the names hold no target, in every kept band', () => {
    for (const build of Object.values(CASES))
      for (const locale of ['en', 'fa'] as const) {
        const html = band(build(locale), locale);
        for (const side of ['home', 'away'] as const) {
          const from = html.lastIndexOf('<span', html.indexOf(`data-testid="scorers-${side}"`));
          expect(from).toBeGreaterThan(-1);
          // The list's own span, to its matching close.
          const tags = /<span\b|<\/span>/g;
          tags.lastIndex = from;
          let depth = 0;
          let end = from;
          for (let m = tags.exec(html); m !== null; m = tags.exec(html)) {
            depth += m[0] === '</span>' ? -1 : 1;
            if (depth === 0) {
              end = tags.lastIndex;
              break;
            }
          }
          const list = html.slice(from, end);
          expect(list).toContain('′');
          expect(list).not.toMatch(/<a |<button|tabindex=/);
        }
      }
  });

  it('the reported case carries the long line under the score, in Persian digits', () => {
    const html = band(CASES.reported!('fa'), 'fa');
    expect(html).toContain('M. Guilavogui');
    expect(html).toContain('۶۳′');
    expect(html).toContain('data-testid="ninety"');
  });
});

/** The class of a side's name in a band. */
const nameClass = (html: string, side: 'home' | 'away') => {
  const cell = html.slice(html.indexOf(`data-testid="${side}-team"`));
  return /<bdi class="([^"]*)"/.exec(cell)![1]!;
};

describe('a side’s name in the band breaks between words only (T-1989)', () => {
  it('beside the kick-off clock, fits the 96px the clock leaves: narrower, then smaller', () => {
    expect(sideNameFit('Liverpool', 'clock')).toBe(NAME_WRAP);
    // The reported name: 96px as drawn, in a 96px cell.
    expect(sideNameFit('Manchester United', 'clock')).toBe(
      `${NAME_WRAP} max-md:font-stretch-semi-condensed`,
    );
    expect(sideNameFit('Galatasaray', 'clock')).toBe(`${NAME_WRAP} max-md:font-stretch-condensed`);
    expect(sideNameFit('Wolverhampton Wanderers', 'clock')).toBe(
      `${NAME_WRAP} max-md:font-stretch-condensed max-md:text-sm`,
    );
    expect(sideNameFit('Borussia Mönchengladbach', 'clock')).toBe(
      `${NAME_WRAP} max-md:font-stretch-condensed max-md:text-xs`,
    );
  });

  it('leaves a Persian name as it always was: no width or size step, ZWNJ or not', () => {
    // Thirteen letters in one word: 92.8px at 16px in the clock's 96.7px cell.
    for (const name of [
      'منچستریونایتد',
      'ترابزون‌اسپور',
      'بوروسیا مونشن‌گلادباخ',
      'کوجائلی‌اسپور',
      'اینترناسیونال',
      'اونیورسیتاریو',
    ])
      for (const beside of ['clock', 'score'] as const)
        expect(sideNameFit(name, beside)).toBe(NAME_WRAP);
  });

  it('never counts a format character as a letter', () => {
    // "Manchester" with a ZWNJ and a direction mark inside is still ten letters.
    expect(sideNameFit('Manches‌ter‎ United', 'clock')).toBe(
      sideNameFit('Manchester United', 'clock'),
    );
    expect(sideNameFit('Wolverhampt‌on', 'score')).toBe(
      `${NAME_WRAP} max-md:font-stretch-condensed`,
    );
  });

  it('beside a score, as it was up to thirteen letters; longer, a size smaller as well', () => {
    expect(sideNameFit('Manchester United', 'score')).toBe(NAME_WRAP);
    expect(sideNameFit('Galatasaray', 'score')).toBe(
      `${NAME_WRAP} max-md:font-stretch-semi-condensed`,
    );
    expect(sideNameFit('Wolverhampton Wanderers', 'score')).toBe(
      `${NAME_WRAP} max-md:font-stretch-condensed`,
    );
    expect(sideNameFit('Borussia Mönchengladbach', 'score')).toBe(
      `${NAME_WRAP} max-md:font-stretch-condensed max-md:text-sm`,
    );
  });

  it('the band fits each name to its centre: the clock before kick-off, the score after', () => {
    const before = band(SCHEDULED.scheduled!('en'), 'en', NOW);
    expect(before).toMatch(/data-testid="match-status">15:00</);
    expect(nameClass(before, 'home')).toMatch(
      new RegExp(`${NAME_WRAP} max-md:font-stretch-semi-condensed$`),
    );
    expect(nameClass(before, 'away')).toMatch(/max-md:font-stretch-condensed max-md:text-sm$/);
    // From 768px every name is as it was: each step is a phone's.
    for (const side of ['home', 'away'] as const)
      expect(nameClass(before, side)).toMatch(/^block max-w-full text-base .*md:text-3xl /);
    const after = band(CASES.reported!('en'), 'en');
    expect(nameClass(after, 'home')).toMatch(new RegExp(`md:leading-none ${NAME_WRAP}$`));
  });

  it('the Persian band before kick-off draws the stored names as main did: 16px, no step', () => {
    const fa = band(SCHEDULED['scheduled-stored']!('fa'), 'fa', NOW);
    expect(fa).toContain('>منچستریونایتد</bdi>');
    for (const side of ['home', 'away'] as const)
      expect(nameClass(fa, side)).toBe(
        `block max-w-full text-base leading-tight font-extrabold md:text-3xl md:leading-none ${NAME_WRAP}`,
      );
  });

  it('nothing in any band may break a word anywhere or hyphenate it', () => {
    for (const build of [...Object.values(SCHEDULED), ...Object.values(CASES)])
      for (const locale of ['en', 'fa'] as const) {
        const html = band(build(locale), locale, NOW);
        expect(html).not.toMatch(/break-all|wrap-anywhere|overflow-wrap:anywhere|hyphens-auto/);
        for (const side of ['home', 'away'] as const)
          expect(nameClass(html, side)).toContain(NAME_WRAP);
      }
  });
});
