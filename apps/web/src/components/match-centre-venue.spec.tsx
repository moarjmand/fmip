import type { MatchCentre } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { matchWords } from '@/lib/words-server';
import { MatchCentreView } from './match-centre-view';
import { liveSlots } from './match-live-slots';

/**
 * The match's ground in the header (T-1986, D-472; aud-2026-11-27-01): an
 * editor's correction sets the ground and the neutral mark on the fixture
 * row, and the header says "(neutral)" from the catalogue, in English and in
 * Persian, on the phone's line and in the desktop's row alike. A ground the
 * row does not hold is not drawn at all: no placeholder, no guessed ground,
 * no neutral word on its own (rule 3).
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
const BATUMI = {
  id: '9a1f1c3e-7d42-4b8e-a5f0-3c6d2e1b0a77',
  name: 'Batumi Stadium',
  city: 'Batumi',
  details: { coverage: 'not_supplied', data: null },
};
const centre = (fixture: Partial<MatchCentre['fixture']>): MatchCentre =>
  ({
    fixture: {
      id: 'f1',
      kickoff_at: '2026-11-26T17:45:00.000Z',
      status: 'finished',
      minute: null,
      competition: { id: 'c', name: 'UEFA Europa League', short_name: null, country_id: null },
      season: { id: 's', label: '2026/27' },
      stage: null,
      round: null,
      group_name: null,
      leg: null,
      home: team('h', 'Beşiktaş'),
      away: team('a', "Hapoel Be'er Sheva"),
      scores: {
        current: { home: 2, away: 1 },
        half_time: null,
        full_time: { home: 2, away: 1 },
        extra_time: null,
        penalties: null,
        aggregate: null,
      },
      venue: null,
      is_neutral_venue: false,
      referee: null,
      attendance: null,
      periods: [],
      last_updated_at: '2026-11-29T15:07:00.000Z',
      freshness: null,
      ...fixture,
    },
    timeline: empty,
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
      advanced_statistics: 'available',
    },
  }) as unknown as MatchCentre;

const view = (c: MatchCentre, locale: string) => {
  const words = matchWords(locale);
  return renderToStaticMarkup(
    <MatchCentreView
      words={words}
      centre={c}
      timeZone="Europe/London"
      locale={locale}
      slots={{ ...liveSlots({ centre: c, locale, timeZone: 'Europe/London', words }) }}
    />,
  );
};
/** The phone's facts line and the desktop's facts row, as text. */
const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'");
const phoneLine = (html: string) =>
  text(/data-testid="match-facts-phone"[^>]*>([^]*?)<\/p>/.exec(html)?.[1] ?? '');
const groundItems = (html: string) =>
  [...html.matchAll(/<li><bdi>([^]*?)<\/bdi><\/li>/g)].map((m) => text(m[1] ?? ''));

describe('a ground an editor set as neutral (T-1986)', () => {
  const neutral = centre({ venue: BATUMI as never, is_neutral_venue: true });

  it('says "(neutral)" in English, on the phone and on the desktop', () => {
    const html = view(neutral, 'en');
    expect(phoneLine(html)).toContain('Batumi Stadium, Batumi (neutral)');
    expect(groundItems(html)).toContain('Batumi Stadium, Batumi (neutral)');
  });

  it('says it in Persian from the catalogue', () => {
    const html = view(neutral, 'fa');
    expect(phoneLine(html)).toContain('Batumi Stadium, Batumi (زمین بی‌طرف)');
    expect(groundItems(html)).toContain('Batumi Stadium, Batumi (زمین بی‌طرف)');
    expect(text(html)).not.toContain('(neutral)');
  });
});

describe('a ground that is not neutral, and none', () => {
  it('draws the ground alone when the row does not say neutral', () => {
    for (const locale of ['en', 'fa']) {
      const html = view(centre({ venue: BATUMI as never }), locale);
      expect(groundItems(html), locale).toContain('Batumi Stadium, Batumi');
      expect(text(html), locale).not.toMatch(/\(neutral\)|زمین بی‌طرف/);
    }
  });

  it('draws no ground, and no neutral word, when the row holds none', () => {
    for (const locale of ['en', 'fa']) {
      const html = view(centre({ venue: null, is_neutral_venue: true }), locale);
      expect(groundItems(html), locale).toEqual([]);
      expect(text(html), locale).not.toMatch(/\(neutral\)|زمین بی‌طرف|Batumi/);
    }
  });
});
