import type { FixtureStatus, ForecastVersionsResponse, MatchCentre } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EN } from '@/i18n/messages';
import { matchWords } from '@/lib/words-server';
import { ForecastReality } from '../app/[locale]/match/[id]/forecast-reality';
import { MatchCentreView, opensWith } from './match-centre-view';

/**
 * What the match page opens with (T-2281, D-569): the forecast until
 * kick-off, then the match -- its events, on a phone the best rated, from
 * 768px the statistics -- and the model's card after them, its figures one
 * tap away on a phone.
 */

const empty = { coverage: 'not_supplied' as const, last_updated_at: null, data: null };
/** In, so a finished match has nothing for its absent line (T-2284). */
const full = { coverage: 'available' as const, last_updated_at: null, data: [] };
const team = (id: string, name: string) => ({
  id,
  name,
  short_name: null,
  code: null,
  formation: null,
  coach: null,
});
const centre = (
  status: FixtureStatus,
  incidents: MatchCentre['coverage']['incidents'] = 'available',
  events = true,
): MatchCentre =>
  ({
    fixture: {
      id: 'f1',
      kickoff_at: '2026-12-26T15:00:00.000Z',
      status,
      minute: status === 'live' ? 70 : null,
      competition: { id: 'c', name: 'Premier League', short_name: null, country_id: null },
      season: { id: 's', label: '2026/27' },
      stage: null,
      round: null,
      group_name: null,
      leg: null,
      home: team('h', 'Everton'),
      away: team('a', 'Coventry'),
      scores: {
        current: { home: 1, away: 0 },
        half_time: null,
        full_time: null,
        extra_time: null,
        penalties: null,
        aggregate: null,
      },
      venue: null,
      is_neutral_venue: false,
      referee: null,
      attendance: null,
      periods: [],
      last_updated_at: '2026-12-26T16:20:00.000Z',
      freshness: null,
    },
    timeline: events ? { ...empty, coverage: 'available', data: [] } : empty,
    statistics: full,
    lineups: { ...full, data: { home: [], away: [] } },
    availability: full,
    player_statistics: full,
    player_expected_goals: { ...full, source: 'highlightly', unplaced: 0 },
    form: { home: empty, away: empty },
    head_to_head: empty,
    coverage: {
      scores: 'available',
      incidents,
      lineups: 'available',
      statistics: 'available',
      standings: 'available',
      availability: 'available',
      advanced_statistics: 'available',
    },
  }) as unknown as MatchCentre;

const SLOTS = {
  keyEvents: <p>[events]</p>,
  matchStats: <p>[stats]</p>,
  playerStats: <p>[players]</p>,
  matchLineups: <p>[lineups]</p>,
  topRated: <p>[rated]</p>,
  outcome: <p>[model]</p>,
  pick: <p>[pick]</p>,
  analysis: <p>[analysis]</p>,
  forecast: <p>[why]</p>,
  availability: <p>[absences]</p>,
  discussion: <p>[discussion]</p>,
};
const view = (c: MatchCentre) =>
  renderToStaticMarkup(
    <MatchCentreView
      words={matchWords('en')}
      centre={c}
      timeZone="Europe/London"
      locale="en"
      slots={SLOTS}
    />,
  );
/** The cards in the page's own order. */
const order = (html: string) => [...html.matchAll(/\[([a-z]+)\]/g)].map((m) => m[1]);
const count = (html: string, part: string) => html.split(part).length - 1;

describe('what the match page opens with', () => {
  it('is the match once it has kicked off, else the forecast', () => {
    for (const status of ['live', 'suspended', 'finished', 'abandoned'] as const) {
      expect(opensWith(centre(status)), status).toBe('match');
    }
    for (const status of ['scheduled', 'postponed', 'cancelled', 'awarded'] as const) {
      expect(opensWith(centre(status)), status).toBe('forecast');
    }
  });

  it('stays the forecast where there are no events to show: no empty card first (rule 3)', () => {
    expect(opensWith(centre('live', 'not_supplied', false))).toBe('forecast');
    expect(opensWith(centre('finished', 'available', false))).toBe('forecast');
    expect(opensWith(centre('finished', 'limited'))).toBe('match');
  });

  it('in play, never turns round when the first event arrives', () => {
    for (const coverage of ['available', 'limited', 'delayed', 'not_supplied'] as const) {
      expect(opensWith(centre('live', coverage, false)), coverage).toBe(
        opensWith(centre('live', coverage, true)),
      );
    }
  });

  it('in play and after it: events, statistics, then the model, the pick and the rest', () => {
    for (const status of ['live', 'finished'] as const) {
      expect(order(view(centre(status))), status).toEqual([
        'events',
        'stats',
        'model',
        'pick',
        'analysis',
        'players',
        'lineups',
        'why',
        'discussion',
        'rated',
        'absences',
      ]);
    }
  });

  it('a match not played keeps the order it had', () => {
    expect(order(view(centre('postponed')))).toEqual([
      'model',
      'pick',
      'analysis',
      'events',
      'stats',
      'players',
      'lineups',
      'why',
      'discussion',
      'rated',
      'absences',
    ]);
  });

  it('on a phone lifts the events, then the best rated, above the model', () => {
    const html = view(centre('live'));
    const box = (card: string) =>
      html
        .slice(0, html.indexOf(`[${card}]`))
        .match(/<div[^>]*data-tab="summary"[^>]*>/g)
        ?.at(-1);
    expect(box('events')).toContain('max-md:-order-2');
    expect(box('rated')).toContain('max-md:-order-1');
    expect(box('model')).not.toContain('order-');
    expect(view(centre('postponed'))).not.toContain('max-md:-order-');
  });

  it('has one #summary, at the head of the page, and every card once', () => {
    for (const status of ['live', 'finished', 'postponed'] as const) {
      const html = view(centre(status));
      expect(count(html, 'id="summary"'), status).toBe(1);
      expect(html.indexOf('id="summary"')).toBeLessThan(
        html.search(/data-testid="section-(?!nav)/),
      );
      for (const card of order(html)) expect(count(html, `[${card}]`), card).toBe(1);
    }
  });
});

describe('the model’s card after kick-off', () => {
  const forecasts = {
    fixture_id: 'f1',
    coverage: 'available',
    last_updated_at: '2026-12-26T14:00:00.000Z',
    latest: null,
    versions: [
      {
        id: 'v1',
        fixture_id: 'f1',
        version_number: 1,
        kind: 'early',
        model_version: 'dixon-coles-elo@0.7.0',
        computed_at: '2026-12-26T14:00:00.000Z',
        status: 'available',
        probabilities: { home: 0.35, draw: 0.285, away: 0.365 },
        expected_goals: { home: 1.34, away: 1.37 },
        most_likely_scorelines: [{ home: 1, away: 1, probability: 0.13 }],
        leading_factors: null,
        data_completeness: 'available',
        inputs: null,
        unavailable_reason: null,
        unavailable_detail: null,
      },
    ],
  } as unknown as ForecastVersionsResponse;
  const card = (status: 'scheduled' | 'live') =>
    renderToStaticMarkup(
      <ForecastReality
        forecasts={forecasts}
        evaluations={null}
        fixture={{
          status,
          kickoff_at: '2026-12-26T15:00:00.000Z',
          home: team('h', 'Everton'),
          away: team('a', 'Coventry'),
        }}
        final={null}
        matchXg={null}
        timeZone="Europe/London"
        locale="en"
      />,
    );

  it('folds the figures and the versions on a phone, the bar and the receipt in sight', () => {
    const html = card('live');
    const fold = html.match(/<details class="phone-fold"[^]*?<\/summary>[^]*?<\/details>/)?.[0];
    expect(fold).toContain(EN['matchCentre.reality.details']);
    expect(fold).toContain(EN['matchCentre.reality.goals']);
    expect(fold).toContain('data-version="1"');
    const rest = html.replace(fold ?? '', '');
    expect(rest).toContain('data-testid="outcome-bar"');
    expect(rest).toContain('data-testid="receipt"');
    expect(rest).toContain('data-testid="forecast-why-link"');
    expect(rest).not.toContain('data-version="1"');
  });

  it('has no fold before kick-off, where the details are a card of their own', () => {
    expect(card('scheduled')).not.toContain('phone-fold');
  });
});
