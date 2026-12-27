import type {
  CommunityConsensusResponse,
  CompetitionTable,
  ForecastVersion,
  FounderAnalysisResponse,
  ModelUpset,
  ModelUpsetResponse,
  ScoreCard,
  TableRow,
  TeamPage,
  ViewingOption,
} from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AccuracyFigure, HeroMatch, KeyGroup } from '@/lib/home';
import type { CardForecast } from '@/lib/score-card-products';
import { distinctFactors } from '@/lib/forecast';
import { BigMatch, BrandLineStrap, HomeDateline, LiveNow, TodayByCompetition } from './home-front';
import {
  Broadcasts,
  ColumnAndPicks,
  MonthFigures,
  MyTeams,
  TableExcerpt,
  UpsetCard,
} from './home-rail';

/**
 * The home page's blocks (T-1382, D-200; rebuilt in T-1495, D-270), in their
 * states: with data and without it, in English and in Persian, where the
 * reading order turns round, the digits are Persian and each score stays
 * beside its own team.
 */

const card = (over: Partial<ScoreCard> = {}): ScoreCard =>
  ({
    id: 'f1',
    kickoff_at: '2026-10-08T13:30:00.000Z',
    status: 'scheduled',
    minute: null,
    competition: {
      id: 'pgpl',
      name: 'Persian Gulf Pro League',
      short_name: null,
      country_id: null,
    },
    season: { id: 's', label: '2026/27' },
    stage: null,
    round: 'Regular Season - 8',
    leg: null,
    home: { id: 'tractor', name: 'Tractor', short_name: null, code: null },
    away: { id: 'esteghlal', name: 'Esteghlal', short_name: null, code: null },
    scores: {
      current: null,
      half_time: null,
      full_time: null,
      extra_time: null,
      penalties: null,
      aggregate: null,
    },
    red_cards: { home: 0, away: 0 },
    incidents: [],
    venue: { id: 'v', name: 'Yadegar-e-Emam Stadium', city: 'Tabriz' },
    coverage: 'limited',
    last_updated_at: '2026-10-08T09:00:00.000Z',
    freshness: null,
    pinned: false,
    ...over,
  }) as ScoreCard;

const scored = (home: number, away: number) => ({
  current: { home, away },
  half_time: null,
  full_time: null,
  extra_time: null,
  penalties: null,
  aggregate: null,
});

const FORECAST: CardForecast = {
  state: 'available',
  home: 46.4,
  draw: 33.6,
  away: 20,
  version: 3,
  model_version: 'dixon-coles-elo@0.6.0',
  computed_at: '2026-10-08T09:30:00.000Z',
};

const VERSION = {
  id: 'v3',
  fixture_id: 'f1',
  version_number: 3,
  kind: 'early',
  model_version: 'dixon-coles-elo@0.6.0',
  computed_at: '2026-10-08T09:30:00.000Z',
  status: 'available',
  probabilities: { home: 0.464, draw: 0.336, away: 0.2 },
  expected_goals: { home: 1.62, away: 0.94 },
  most_likely_scorelines: [
    { home: 1, away: 0, probability: 0.118 },
    { home: 1, away: 1, probability: 0.104 },
    { home: 2, away: 1, probability: 0.081 },
    { home: 0, away: 0, probability: 0.07 },
  ],
  leading_factors: [
    { factor: 'team_strength', favours: 'home', magnitude: 0.12, note: '' },
    { factor: 'home_advantage', favours: 'home', magnitude: 0.3, note: '' },
    { factor: 'attack_vs_defence', favours: 'away', magnitude: -0.05, note: '' },
  ],
  data_completeness: 'available',
  inputs: {
    model_version: 'dixon-coles-elo@0.6.0',
    fit_date: '2026-10-07',
    matches_used: 1120,
    elo_used: true,
    history_from: null,
    data_completeness: 'available',
  },
  unavailable_reason: null,
  unavailable_detail: null,
} as ForecastVersion;

const row = (team: string, position: number, points: number) =>
  ({ position, points, team: { id: team, name: team, short_name: null } }) as unknown as TableRow;

const consensus = (sample: number | null) =>
  ({
    coverage: sample === null ? 'not_supplied' : 'available',
    last_updated_at: null,
    data:
      sample === null
        ? null
        : {
            fixture_id: 'f1',
            sample,
            crowd: {
              counts: { home: 10, draw: 6, away: 4 },
              shares: { home: 0.5, draw: 0.3, away: 0.2 },
            },
            weighted: null,
            last_submitted_at: '2026-10-08T09:00:00Z',
            computed_at: '2026-10-08T09:00:00Z',
          },
  }) as CommunityConsensusResponse;

const NO_ANALYSIS = { fixture_id: 'f1', analysis: null } as FounderAnalysisResponse;

const big = (over: Partial<Parameters<typeof BigMatch>[0]> = {}) =>
  renderToStaticMarkup(
    <BigMatch
      hero={{ card: card(), slot: 'today' } satisfies HeroMatch}
      forecast={FORECAST}
      version={VERSION}
      homeRow={row('tractor', 1, 16)}
      awayRow={row('esteghlal', 2, 15)}
      tableSize={16}
      note={null}
      founder={NO_ANALYSIS}
      consensus={consensus(20)}
      revealed={false}
      locale="en"
      timeZone="Asia/Tehran"
      {...over}
    />,
  );

describe('the big match’s team names (T-2019, qa-2026-12-04-06)', () => {
  it('give a Persian or Arabic name that wraps a readable line height, by logical CSS only', () => {
    const html = big({ locale: 'fa' });
    const names = html.match(/<b class="([^"]*)" data-testid="home-hero-team-name"/g) ?? [];
    expect(names).toHaveLength(2);
    for (const name of names) {
      expect(name).toContain('[:root:is(:lang(fa),:lang(ar))_&amp;]:leading-snug');
      expect(name).not.toMatch(/\b(text-left|text-right|ml-|mr-|pl-|pr-)/);
    }
  });
});

describe('the dateline', () => {
  it('is the page’s one h1, with the inline-start accent the RTL check measures', () => {
    const html = renderToStaticMarkup(
      <HomeDateline locale="en" timeZone="Asia/Tehran" now="2026-10-08T11:42:00.000Z" />,
    );
    expect(html).toMatch(
      /<h1 class="border-s-4 border-s-accent ps-4[^"]*" data-testid="title">Today<\/h1>/,
    );
    expect(html).toContain('Thursday 8 October · 15:12');
    expect(html).toContain('Tehran time');
  });

  it('speaks Persian on /fa, with the Persian calendar and digits', () => {
    const html = renderToStaticMarkup(
      <HomeDateline locale="fa" timeZone="Asia/Tehran" now="2026-10-08T11:42:00.000Z" />,
    );
    expect(html).toContain('>امروز</h1>');
    expect(html).toContain('۱۶ مهر');
    expect(html).toContain('۱۵:۱۲');
  });
});

describe('the brand line strap (T-1827, D-421)', () => {
  it('says the line and links its proof, the model’s published record, with no script', () => {
    const html = renderToStaticMarkup(<BrandLineStrap locale="en" />);
    expect(html).toContain('A forecast model that shows its record in public.');
    expect(html).toMatch(/<a[^>]*href="\/en\/model-accuracy"[^>]*>See the record<\/a>/);
    // The accent rule on the inline-start edge, so it mirrors in Persian (rule 7).
    expect(html).toContain('border-s-4');
    expect(html).not.toMatch(/border-l|border-r|<script/);
  });

  it('is drawn twice, each hidden where the other shows (T-2272)', () => {
    expect(renderToStaticMarkup(<BrandLineStrap locale="en" />)).toContain('max-md:hidden');
    const phone = renderToStaticMarkup(<BrandLineStrap locale="en" placement="phone" />);
    expect(phone).toMatch(/class="[^"]* md:hidden"/);
    expect(phone).toContain('data-testid="brand-line-strap-phone"');
  });

  it('speaks Persian on /fa', () => {
    const html = renderToStaticMarkup(<BrandLineStrap locale="fa" />);
    expect(html).toContain('مدل پیش‌بینی‌ای که کارنامه‌اش را علنی نشان می‌دهد.');
    expect(html).toMatch(/href="\/fa\/model-accuracy"[^>]*>کارنامه را ببینید<\/a>/);
  });
});

describe('the live strip', () => {
  const live = (over: Partial<ScoreCard> = {}) =>
    card({ status: 'live', minute: 67, scores: scored(2, 1), ...over });
  const strip = (cards: ScoreCard[], total: number, locale = 'en') =>
    renderToStaticMarkup(
      <LiveNow
        cards={cards}
        total={total}
        checkedAt="2026-10-08T14:40:00.000Z"
        scoresHref={`/${locale}/scores`}
        locale={locale}
        timeZone="Asia/Tehran"
      />,
    );

  it('counts the matches in play, opens each, and says when the answer was last heard (rule 4)', () => {
    const html = strip([live()], 1);
    expect(html).toContain('Live now');
    expect(html).toContain('data-testid="home-live-count">1<');
    expect(html).toContain('href="/en/match/f1"');
    expect(html).toContain('67′');
    expect(html).toContain('updated 18:10');
    expect(html).not.toContain('All live matches');
  });

  it('says a stale match is behind rather than showing its minute as current', () => {
    const html = strip([live({ freshness: 'stale' })], 1);
    expect(html).toContain('67′ · Behind');
  });

  it('links the rest when it shows fewer than are in play', () => {
    expect(strip([live()], 9)).toContain('All live matches');
  });

  it('in Persian keeps each score beside its own team, in Persian digits', () => {
    const html = strip([live()], 1, 'fa');
    expect(html.indexOf('Tractor')).toBeLessThan(html.indexOf('Esteghlal'));
    expect(html).toContain('۲–۱');
    expect(html).toContain('اکنون زنده');
  });
});

describe('the big match', () => {
  it('says when and where, both places, the model with its version, its figures and coverage', () => {
    const html = big();
    expect(html).toContain('data-slot="today"');
    expect(html).toContain('Today’s big one');
    expect(html).toContain('Persian Gulf Pro League');
    // The round in English words (T-1391, D-207), never the feed's.
    expect(html).toContain('Matchweek 8');
    expect(html).not.toContain('Regular Season');
    expect(html).toContain('Today · 17:00 Tehran time');
    // One isolate for name and city (T-1479), so a Persian line keeps the comma between them.
    expect(html).toContain('<bdi>Yadegar-e-Emam Stadium, Tabriz</bdi>');
    expect(html).toContain('1st of 16 · 16 pts');
    expect(html).toContain('2nd of 16 · 15 pts');
    expect(html).toContain('data-testid="forecast-bar" data-state="available"');
    expect(html).toContain('dixon-coles-elo<span>@</span>0.6.0');
    expect(html).toContain('data-coverage-badge="limited"');
    expect(html).toContain('href="/en/match/f1"');
    // What the version stored: expected goals, three likeliest scores, the
    // factors by size, and its receipt.
    expect(html).toContain('1.62 – 0.94');
    expect(html.match(/data-testid="home-hero-scoreline"/g)).toHaveLength(3);
    expect(html).toContain('11.8%');
    const factors = [...html.matchAll(/data-testid="home-hero-factor"[^>]*><span[^>]*>([^<]+)/g)];
    expect(factors.map((m) => m[1])).toEqual([
      'Home advantage',
      'Team strength',
      'Attack against defence',
    ]);
    expect(html).toContain('Version 3 · Early pre-match · fitted on 1,120 matches');
    expect(html).toContain('A new version follows when line-ups are confirmed.');
  });

  it('says one number once: attack against defence is team strength again (T-2273)', () => {
    const same = [
      { factor: 'team_strength', favours: 'home', magnitude: 0.574, note: '' },
      { factor: 'home_advantage', favours: 'home', magnitude: 0.2, note: '' },
      { factor: 'attack_vs_defence', favours: 'home', magnitude: 0.574, note: '' },
    ] as const;
    expect(distinctFactors([...same]).map((f) => f.factor)).toEqual([
      'team_strength',
      'home_advantage',
    ]);
    expect(distinctFactors([same[2]]).map((f) => f.factor)).toEqual(['attack_vs_defence']);
    expect(distinctFactors(null)).toEqual([]);
  });

  it('folds the model’s figures on a phone, never its bar or its receipt (T-2272)', () => {
    const html = big({});
    const fold = html.match(/<details class="phone-fold"[^]*?<\/details>/)?.[0] ?? '';
    expect(fold).toContain('What the model expects');
    expect(fold).toContain('data-testid="home-hero-xg"');
    expect(fold).toContain('data-testid="home-hero-factor"');
    expect(fold).not.toContain('home-hero-receipt');
    expect(fold).not.toContain('data-testid="forecast-bar"');
    expect(html).toContain('data-testid="home-hero-receipt"');
  });

  it('names its slot: in play, tomorrow, or the next big one', () => {
    expect(big({ hero: { card: card(), slot: 'tomorrow' } })).toContain('Tomorrow’s big one');
    expect(big({ hero: { card: card(), slot: 'later' } })).toContain('The next big one');
    const live = big({
      hero: { card: card({ status: 'live', minute: 67, scores: scored(2, 1) }), slot: 'live' },
    });
    expect(live).toContain('data-slot="live"');
    expect(live).toContain('Live now');
    expect(live).toMatch(/data-testid="home-hero-status">67′</);
    expect(live).toContain('data-testid="home-hero-score"');
    // In play no new version is coming before kick-off.
    expect(live).not.toContain('A new version follows');
  });

  it('says that a match in play past midnight began yesterday (T-2292)', () => {
    const late = card({ status: 'live', minute: 67, scores: scored(2, 1) });
    expect(big({ hero: { card: late, slot: 'live' } })).toContain('Today ·');
    const night = big({ hero: { card: late, slot: 'live', sinceYesterday: true } });
    expect(night).toContain('Yesterday ·');
    expect(night).not.toContain('Today ·');
  });

  it('draws a dash, never a number or the kick-off time, for a featured match whose stored scores contradict each other (T-1819, D-414)', () => {
    const finished = card({ status: 'finished', minute: null });
    const html = big({
      hero: {
        card: {
          ...finished,
          scores: { ...finished.scores, current: null, full_time: null, extra_time: null },
          score_conflict: { coverage: 'limited', reasons: ['extra_time_sum'] },
        },
        slot: 'live',
      },
    });
    expect(html).toMatch(/data-testid="home-hero-score">–</);
  });

  it('keeps the three voices in three lanes, says the founder has none, and the note once', () => {
    const html = big();
    expect(html.match(/data-voice="(\w+)"/g)).toEqual([
      'data-voice="model"',
      'data-voice="founder"',
      'data-voice="community"',
    ]);
    expect(html).toContain('The founder has not written an analysis of this match.');
    expect(html.match(/data-testid="three-products-note"/g)).toHaveLength(1);
  });

  it('folds an empty founder and an empty community into two 48px rows, the word on each (T-1773, D-383)', () => {
    const html = big({ consensus: consensus(null) });
    const rows = [...html.matchAll(/<section[^>]*data-product-row="" data-folded=""[^>]*>/g)].map(
      (m) => m[0],
    );
    // Two rows, two names, never one merged line (rule 6).
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('data-testid="founder-brief"');
    expect(rows[0]).toContain('data-voice="founder"');
    expect(rows[1]).toContain('data-testid="community-brief"');
    expect(rows[1]).toContain('data-voice="community"');
    // The state word is on the line, the reason behind the tap (rule 3).
    // (The first fold is the model's own figures on a phone, T-2272.)
    const summaries = [...html.matchAll(/<summary[^>]*>([^]*?)<\/summary>/g)]
      .map((m) => m[1])
      .slice(1);
    expect(summaries[0]).toContain('Founder’s analysis');
    expect(summaries[0]).toContain('None yet');
    expect(summaries[0]).not.toContain('has not written');
    expect(summaries[1]).toContain('Community picks');
    expect(summaries[1]).toContain('Under 5');
    expect(html).toMatch(
      /data-row-sentence=""><span>Fewer than 5 members[^]*?<a [^>]*class="[^"]*min-h-touch[^"]*"[^>]*>Make your pick<\/a>/,
    );
    // Never the model's colour on a row.
    for (const row of html.split('data-product-row').slice(1)) {
      expect(row.split('</section>')[0]).not.toMatch(/(text|bg|border)-model/);
    }
    // The note is one 12px line.
    expect(html).toMatch(
      /<p class="text-xs text-caption" data-testid="three-products-note">Three separate products, never blended\.<\/p>/,
    );
    // After kick-off there is no pick to make, and the row says so without the link.
    expect(big({ consensus: consensus(null), revealed: true })).not.toContain('Make your pick');
  });

  it('says the founder’s row was not loaded when the request failed, never "None yet" (rule 3)', () => {
    const html = big({ founder: null });
    expect(html).toContain('data-testid="founder-brief" data-state="unreachable"');
    const summary = /data-testid="founder-brief"[^]*?<summary[^>]*>([^]*?)<\/summary>/.exec(
      html,
    )?.[1];
    expect(summary).toContain('Not loaded');
    expect(summary).not.toContain('None yet');
    expect(html).toContain('The analysis service is unreachable right now.');
    expect(html).not.toContain('The founder has not written an analysis of this match.');
  });

  it('keeps the full cards when the founder and the community have something to show', () => {
    const html = big();
    // The community has 20 picks: its card, not a row.
    expect(html).toContain('data-spread="hidden"');
    expect(html).not.toContain('data-testid="community-brief" data-state');
  });

  it('is Persian on /fa: the two rows and the one-line note', () => {
    const html = big({ consensus: consensus(null), locale: 'fa' });
    expect(html).toContain('هنوز نیست');
    expect(html).toContain('کمتر از ۵');
    expect(html).toContain('سه محصول جداگانه، هرگز آمیخته نمی‌شوند.');
    expect(html).not.toContain('data-translation="untranslated"');
  });

  it('says how many have picked and nothing about what, until the reader picks', () => {
    const hidden = big();
    expect(hidden).toContain('data-spread="hidden"');
    expect(hidden).toContain('20 members have picked');
    expect(hidden).not.toContain('data-testid="community-split"');
    const shown = big({ revealed: true });
    expect(shown).toContain('data-spread="shown"');
    expect(shown).toContain('data-testid="community-split"');
  });

  it('says what it does not have: no forecast is a sentence and no figures, no table no places', () => {
    const html = big({
      hero: { card: card({ venue: null }), slot: 'today' },
      forecast: { state: 'none' },
      version: null,
      homeRow: null,
      awayRow: null,
    });
    expect(html).toContain('data-state="none"');
    expect(html).toContain('No model forecast for this match yet.');
    expect(html).not.toContain('home-hero-receipt');
    expect(html).not.toContain(' pts');
    expect(html).not.toContain('Stadium');
  });

  it('shows the bar without figures when only the summary could be read', () => {
    const html = big({ version: null });
    expect(html).toContain('data-testid="forecast-bar" data-state="available"');
    expect(html).not.toContain('home-hero-xg');
  });

  it('marks a version fitted on limited data', () => {
    const html = big({ version: { ...VERSION, data_completeness: 'limited' } });
    const receipt = html.slice(html.indexOf('home-hero-receipt'));
    expect(receipt).toContain('data-coverage-badge="limited"');
  });

  it('in Persian keeps home first in the source, its goals beside it, in Persian digits', () => {
    const html = big({
      hero: { card: card({ status: 'live', minute: 67, scores: scored(2, 1) }), slot: 'live' },
      locale: 'fa',
    });
    expect(html.indexOf('Tractor')).toBeLessThan(html.indexOf('Esteghlal'));
    // The score is one isolate in the page's direction, home goals first.
    expect(html).toMatch(
      /<span dir="rtl" class="\[unicode-bidi:isolate\][^"]*" data-testid="home-hero-score">۲–۱<\/span>/,
    );
    expect(html).toContain('۴۶٫۴٪');
    expect(html).toContain('هفته‌ی ۸');
    expect(html).toContain('۱٫۶۲');
  });

  it('carries the editor’s note when the match is featured (D-153)', () => {
    expect(big({ note: 'The top two meet.' })).toContain('The top two meet.');
  });

  it('shows the founder’s published analysis, signed, with the way to the rest', () => {
    const founder = {
      fixture_id: 'f1',
      analysis: {
        author: { display_name: 'The Founder' },
        versions: [
          {
            id: 'v1',
            version_number: 1,
            predicted_outcome: 'home',
            predicted_score: { home: 1, away: 0 },
            confidence: 3,
            reasoning: 'Tractor at home.',
            published_at: '2026-10-07T18:00:00Z',
          },
        ],
      },
    } as unknown as FounderAnalysisResponse;
    const html = big({ founder });
    expect(html).toContain('data-testid="founder-brief" data-state="available"');
    expect(html).toContain('Tractor at home.');
    expect(html).toContain('The Founder');
    expect(html).toContain('href="/en/match/f1#analysis"');
  });
});

describe('today by competition', () => {
  const groups: KeyGroup[] = [
    { kind: 'yours', competition: null, cards: [card()], more: 0 },
    {
      kind: 'competition',
      competition: { id: 'pgpl', name: 'Persian Gulf Pro League', short_name: null },
      cards: [
        card({
          id: 'f2',
          status: 'finished',
          scores: scored(0, 2),
          home: { id: 'n', name: 'Nassaji', short_name: null, code: null },
          away: { id: 'z', name: 'Zob Ahan', short_name: null, code: null },
        }),
      ],
      more: 0,
    },
    {
      kind: 'competition',
      competition: { id: 'ucl', name: 'Champions League', short_name: null },
      cards: [card({ id: 'f3', round: 'League Stage - 3' })],
      more: 2,
    },
  ];
  // Before the first kick-off (13:30 UTC), so picks are open.
  const NOW_MS = Date.parse('2026-10-08T10:00:00Z');
  const forecasts = new Map<string, CardForecast>([['f1', { state: 'none' }]]);
  const today = (locale: string, isToday = true) =>
    renderToStaticMarkup(
      <TodayByCompetition
        groups={groups}
        isToday={isToday}
        day="2026-10-08"
        total={88}
        scoresHref={`/${locale}/scores`}
        locale={locale}
        timeZone="Asia/Tehran"
        forecasts={forecasts}
        now={NOW_MS}
      />,
    );

  it('puts the member’s teams first, then each competition, with its round or its count', () => {
    const html = today('en');
    expect(
      [...html.matchAll(/data-testid="home-today-group" data-kind="(\w+)"/g)].map((m) => m[1]),
    ).toEqual(['yours', 'competition', 'competition']);
    expect(html).toContain('Matches by competition');
    expect(html).toContain('All 88 matches');
    expect(html).toContain('Your teams');
    expect(html).toContain('Matchweek 8');
    // A card that leaves matches out counts them, rather than naming a round.
    expect(html).toContain('3 matches');
    expect(html).toContain('2 more matches');
    expect(html).toContain('href="/en/match/f2"');
  });

  it('gives the time before kick-off, the status after, and the winner in bold', () => {
    const html = today('en');
    expect(html).toContain('>17:00<');
    expect(html).toContain('data-status="finished"');
    expect(html).toContain('FT');
    const row = html.slice(html.indexOf('href="/en/match/f2"'));
    expect(row).toMatch(/<bdi class="[^"]*font-bold">Zob Ahan<\/bdi>/);
    expect(row).toMatch(/<bdi class="[^"]*font-medium text-muted">Nassaji<\/bdi>/);
  });

  it('draws the matches page’s row: finished 56px and bare, the model and Pick before kick-off (T-1806, D-405)', () => {
    const html = today('en');
    const rows = [
      ...html.matchAll(
        /<li [^>]*class="(match-row[^"]*)"[^>]*data-testid="score-card"[^>]*data-fixture-id="(\w+)"/g,
      ),
    ];
    const cls = new Map(rows.map((m) => [m[2], m[1]]));
    expect(cls.get('f2')).toBe('match-row match-row-done');
    expect(cls.get('f1')).toBe('match-row');
    // The rows' columns follow the card's width, as on the matches page.
    expect(html).toContain('class="@container flex flex-col divide-y divide-default"');
    const finished = html.slice(html.indexOf('data-fixture-id="f2"'));
    expect(finished.slice(0, finished.indexOf('</li>'))).not.toContain(
      'data-testid="row-forecast"',
    );
    // 56px: two 20px lines, the scores included, and a 2px gap.
    expect(finished.slice(0, finished.indexOf('</li>'))).toMatch(
      /class="flex min-w-0 items-center gap-1\.5 min-h-5 leading-5" data-testid="home-team"/,
    );
    const open = html.slice(html.indexOf('data-fixture-id="f1"'));
    const first = open.slice(0, open.indexOf('</li>'));
    // No forecast for it: said in words, never an empty bar (rule 3).
    expect(first).toMatch(/data-testid="row-forecast" data-state="none"/);
    expect(first).toContain('not supplied');
    expect(first).toMatch(
      /href="\/en\/match\/f1#pick"[^>]*data-testid="row-pick"|data-testid="row-pick"[^>]*href="\/en\/match\/f1#pick"/,
    );
    // Names whole: no ellipsis class on the home's rows any more.
    expect(html).not.toContain('truncate">Tractor');
  });

  it('offers no Pick once the match has kicked off', () => {
    const html = renderToStaticMarkup(
      <TodayByCompetition
        groups={groups}
        isToday
        day="2026-10-08"
        total={88}
        scoresHref="/en/scores"
        locale="en"
        timeZone="Asia/Tehran"
        now={Date.parse('2026-10-08T14:00:00Z')}
      />,
    );
    expect(html).not.toContain('data-testid="row-pick"');
  });

  it('says "Awaiting update" for a match still scheduled long after its kick-off (T-1710, D-343)', () => {
    const stuck = (locale: string) =>
      renderToStaticMarkup(
        <TodayByCompetition
          groups={[
            {
              kind: 'competition',
              competition: { id: 'pgpl', name: 'Pro League', short_name: null },
              cards: [card({ id: 'stuck', freshness: 'awaiting_update' })],
              more: 0,
            },
          ]}
          isToday
          day="2026-10-08"
          total={1}
          scoresHref={`/${locale}/scores`}
          locale={locale}
          timeZone="Asia/Tehran"
        />,
      );
    const en = stuck('en');
    expect(en).toContain('Awaiting update');
    expect(en).not.toContain('>17:00<');
    expect(stuck('fa')).toContain('در انتظار به‌روزرسانی');
  });

  it('says which day it is when today has no match', () => {
    expect(today('en', false)).toContain('Matches · Thursday 8 October');
  });

  it('in Persian uses Persian digits for the times and the counts', () => {
    const html = today('fa');
    expect(html).toContain('۱۷:۰۰');
    expect(html).toContain('همه‌ی ۸۸ بازی');
    expect(html).toContain('تیم‌های شما');
  });
});

describe('the side column', () => {
  it('gives the table its season in the page’s digits, and when it was updated (rule 4)', () => {
    const page = {
      competition: {
        id: 'pgpl',
        name: 'Persian Gulf Pro League',
        localised_name: 'لیگ برتر خلیج فارس',
        short_name: 'Pro League',
      },
      season: { id: 's', label: '2026/27' },
      table: {
        coverage: 'available',
        last_updated_at: '2026-10-08T15:25:00Z',
        data: [1, 2, 3, 4, 5, 6, 7].map((n) => ({
          ...row(`t${n}`, n, 20 - n),
          played: 8,
          goal_difference: 4 - n,
        })),
      },
    } as unknown as CompetitionTable;
    const fa = renderToStaticMarkup(<TableExcerpt page={page} locale="fa" timeZone="UTC" />);
    expect(fa).toContain('<bdi>۲۰۲۶/۲۷</bdi>');
    expect(fa).not.toContain('2026/27');
    const en = renderToStaticMarkup(<TableExcerpt page={page} locale="en" timeZone="UTC" />);
    expect(en).toContain('<bdi>2026/27</bdi>');
    // The top six, not seven, with the columns named in full for a screen reader.
    expect(en.match(/href="\/en\/team\//g)).toHaveLength(6);
    expect(en).toContain('title="Goal difference"');
    expect(en).toContain('updated 8 Oct 15:25');
    expect(en).toContain('−2');
  });

  it('says a table not yet computed rather than drawing empty rows', () => {
    const page = {
      competition: { id: 'c', name: 'Cup', short_name: null, localised_name: null },
      season: { id: 's', label: '2026' },
      table: { coverage: 'not_supplied', last_updated_at: null, data: null },
    } as unknown as CompetitionTable;
    const html = renderToStaticMarkup(<TableExcerpt page={page} locale="en" timeZone="UTC" />);
    expect(html).toContain('No league table has been computed for this season yet.');
    expect(html).toContain('data-coverage-badge="not_supplied"');
    expect(html).not.toContain('home-table-updated');
  });

  const metrics = (matches: number, accuracy: number, coverage: 'available' | 'limited') => ({
    forecasts: matches,
    matches,
    coverage,
    log_loss: 0.98,
    brier: 0.6,
    rps: 0.207,
    accuracy,
    uniform_rps: 0.242,
  });
  const figure: AccuracyFigure = {
    period: '2026-10',
    periodKind: 'month',
    periodStart: '2026-10-01',
    metrics: metrics(410, 0.546, 'available'),
    modelVersions: ['dixon-coles-elo@0.6.0'],
    lastUpdatedAt: '2026-10-08T03:00:00Z',
    competitions: [
      { id: 'ucl', name: 'Champions League', metrics: metrics(36, 0.667, 'available') },
      { id: 'bl', name: 'Bundesliga', metrics: metrics(25, 0.44, 'limited') },
    ],
    competitionCount: 9,
    minimumMatches: 30,
  };
  const month = (over: Partial<Parameters<typeof MonthFigures>[0]> = {}) =>
    renderToStaticMarkup(
      <MonthFigures figure={figure} reachable locale="en" timeZone="UTC" {...over} />,
    );

  it('gives the month: how often the favourite won, the skill over a blind guess, per league', () => {
    const html = month();
    expect(html).toContain('How it is doing · October 2026');
    expect(html).toContain('54.6%');
    expect(html).toContain('favourite won, 410 matches');
    // 1 − 0.207 / 0.242 = 14.5%, said with both scores.
    expect(html).toContain('>14%<');
    expect(html).toContain('better than a blind three-way guess (RPS 0.207 against 0.242)');
    expect(html.match(/data-testid="home-month-league"/g)).toHaveLength(2);
    expect(html).toContain('66.7%');
    // T-2083: the name wraps on its own line, never cut on the 337px card.
    expect(html).toContain('<bdi class="break-words">Champions League</bdi>');
    expect(html).not.toContain('truncate">Champions League');
    // One league is below the minimum: the card says so once.
    expect(html).toContain('a league with fewer than 30 matches is too few to call');
    expect(html).toContain('dixon-coles-elo<span>@</span>0.6.0');
    expect(html).toContain('Model versions in this sample:');
    expect(html).toContain('href="/en/model-accuracy"');
  });

  it('ends the list with every competition scored, one link away (T-2126)', () => {
    const html = month();
    const all = html.match(/<a[^>]*data-testid="home-month-all"[^>]*>.*?<\/a>/)?.[0] ?? '';
    expect(all).toContain('href="/en/model-accuracy#accuracy-competitions-heading"');
    expect(all).toContain('All 9 competitions');
    // After the last row, before the limited note.
    const at = html.indexOf('data-testid="home-month-all"');
    expect(at).toBeGreaterThan(html.lastIndexOf('data-testid="home-month-league"'));
    expect(at).toBeLessThan(html.indexOf('too few to call'));
    const fa = month({ locale: 'fa' });
    expect(fa).toContain('href="/fa/model-accuracy#accuracy-competitions-heading"');
    expect(fa).toContain('همهٔ ۹ رقابت');
    // No competition scored: no link that would promise a list.
    const empty = month({ figure: { ...figure, competitions: [], competitionCount: 0 } });
    expect(empty).not.toContain('home-month-all');
  });

  it('says worse when the model did worse than the guess, and never invents a month', () => {
    const worse = month({
      figure: { ...figure, metrics: { ...figure.metrics, rps: 0.26 } },
    });
    expect(worse).toContain('worse than a blind three-way guess');
    const none = month({ figure: null });
    expect(none).toContain('data-state="not_supplied"');
    expect(none).not.toContain('home-month-favourite');
    const down = month({ figure: null, reachable: false });
    expect(down).toContain('data-state="unreachable"');
    expect(down).toContain('could not be loaded');
  });

  it('in Persian names the month and writes every figure in Persian digits', () => {
    const html = month({ locale: 'fa' });
    expect(html).toContain('۵۴٫۶٪');
    expect(html).toContain('۴۱۰');
  });

  const upset = (over: Partial<ModelUpset> = {}): ModelUpsetResponse => ({
    date: '2026-10-24',
    time_zone: 'Europe/London',
    finished_matches: 38,
    still_to_play: 4,
    last_updated_at: '2026-10-24T19:50:00Z',
    coverage: 'available',
    reason: null,
    upset: {
      fixture_id: 'f9',
      kickoff_at: '2026-10-24T14:00:00Z',
      competition: { id: 'epl', name: 'Premier League', short_name: null },
      season_id: 's',
      home_team: { id: 'avl', name: 'Aston Villa', short_name: null },
      away_team: { id: 'mci', name: 'Manchester City', short_name: 'Man City' },
      score: { home: 2, away: 1 },
      outcome: 'home',
      probability: 0.2112,
      probabilities: { home: 0.2112, draw: 0.2476, away: 0.5412 },
      forecast: {
        version_number: 2,
        kind: 'lineups_confirmed',
        model_version: 'dixon-coles-elo@0.6.0',
        computed_at: '2026-10-24T13:05:00Z',
      },
      ...over,
    },
  });
  const upsetCard = (answer: ModelUpsetResponse | null, locale = 'en') =>
    renderToStaticMarkup(
      <UpsetCard answer={answer} placement="side" locale={locale} timeZone="Europe/London" />,
    );

  it('shows the day’s biggest miss: the score, what happened outlined and ticked, the share it was given', () => {
    const html = upsetCard(upset());
    expect(html).toContain('data-state="available"');
    expect(html).toContain('Forecast against reality');
    expect(html).toContain('<bdi>Aston Villa</bdi>');
    expect(html).toContain('<bdi>Man City</bdi>');
    expect(html).toContain('The model gave Aston Villa 21%.');
    expect(html).toContain('of 38 matches finished today');
    // The one bar (T-1748): Man City, the likeliest, is the full step; what
    // happened is an ink outline and a tick, never saffron (T-1749, D-369).
    expect(html).toContain('data-testid="home-upset-bar"');
    expect(html).toMatch(
      /data-segment="home" data-step="3" data-happened="" class="bg-model\/50 [^"]*outline-2 outline-offset-1 outline-fg/,
    );
    expect(html).toMatch(/data-segment="away" data-step="1" class="bg-model /);
    expect(html).toMatch(/data-outcome="home" data-happened=""[^>]*>.*?data-icon="check".*?21\.1%/);
    expect(html).toContain(
      'aria-label="Model forecast: Aston Villa 21.1% (happened), draw 24.8%, Man City 54.1%"',
    );
    const bar = /data-testid="home-upset-bar"[^]*?<\/div><\/div>/.exec(html)?.[0] ?? '';
    expect(bar).toContain('data-segment="away"');
    expect(bar).not.toMatch(/bg-accent|bg-brand|text-accent|text-live/);
    // The word is the match page's headline's alone.
    expect(html).not.toContain('data-happened-word');
    expect(html).toContain('version 2, Confirmed line-ups, computed 24 Oct, 14:05 UK time');
    expect(html).toContain('href="/en/match/f9"');
  });

  it('names the winner of an away upset, and the draw as a draw', () => {
    expect(upsetCard(upset({ outcome: 'away', probability: 0.12 }))).toContain(
      'The model gave Man City 12%.',
    );
    expect(upsetCard(upset({ outcome: 'draw', probability: 0.18 }))).toContain(
      'The model gave the draw 18%.',
    );
  });

  it('says why there is no card: nothing finished, no forecast on complete data, or no answer', () => {
    const gap = (reason: 'no_finished_match' | 'no_covered_forecast') =>
      upsetCard({ ...upset(), coverage: 'not_supplied', reason, upset: null });
    const none = gap('no_finished_match');
    expect(none).toContain('data-state="not_supplied"');
    expect(none).toContain('data-coverage-badge="not_supplied"');
    expect(none).toContain('No match in a fully covered competition has finished today yet.');
    expect(gap('no_covered_forecast')).toContain('had a forecast made on complete data');
    const down = upsetCard(null);
    expect(down).toContain('data-state="unreachable"');
    expect(down).toContain('could not be loaded');
    // The state is a word on the line (D-383): "Not loaded", not "not supplied".
    expect(down).toMatch(/data-row-status="">[^]*Not loaded/);
    expect(down).not.toContain('data-coverage-badge="available"');
  });

  it('is one folded 48px line when there is nothing to show, the word on it and the sentence behind it (T-1774, D-383)', () => {
    const none = upsetCard({
      ...upset(),
      coverage: 'not_supplied',
      reason: 'no_covered_forecast',
      upset: null,
    });
    expect(none).toContain('data-product-row="" data-folded=""');
    expect(none).toMatch(
      /<summary[^>]*min-h-\[2\.875rem\][^>]*>[^]*Forecast against reality[^]*not supplied[^]*<\/summary>/,
    );
    expect(none).toMatch(/<\/summary><div[^>]*data-row-sentence="">None of today/);
    expect(none).toContain('data-placement="side"');
    expect(none).not.toMatch(/(text|bg|border)-model/);
    // With data the card returns whole.
    expect(upsetCard(upset())).not.toContain('data-product-row');
  });

  it('in Persian keeps the score beside its own team, in Persian digits', () => {
    const html = upsetCard(upset(), 'fa');
    expect(html.indexOf('Aston Villa')).toBeLessThan(html.indexOf('Man City'));
    expect(html).toContain('۲–۱');
    expect(html).toContain('۲۱٪');
  });

  it('sits after the hero on a phone and in the side column on a desktop, never both', () => {
    const main = renderToStaticMarkup(
      <UpsetCard answer={upset()} placement="main" locale="en" timeZone="UTC" />,
    );
    expect(main).toMatch(
      /class="[^"]*lg:hidden[^"]*" data-testid="home-upset" data-placement="main"/,
    );
    expect(upsetCard(upset())).toMatch(/class="[^"]*hidden lg:flex[^"]*"/);
  });

  it('names each broadcaster as a link-out, and the listings’ source and last check', () => {
    const option = {
      id: 'o1',
      broadcaster: { id: 'b', name: 'IRIB TV3', homepage_url: null, kind: 'tv' },
      url: 'https://example.org/tv3',
      source: { id: 's', name: 'Editorial desk', rights: 'link' },
      last_updated_at: '2026-10-08T08:00:00Z',
    } as unknown as ViewingOption;
    const html = renderToStaticMarkup(
      <Broadcasts
        broadcasts={{
          state: 'listed',
          territory: 'Iran',
          rows: [{ card: card(), options: [option] }],
          sources: ['Editorial desk'],
          checkedAt: '2026-10-08T08:00:00Z',
        }}
        locale="en"
        timeZone="Asia/Tehran"
      />,
    );
    expect(html).toContain('data-link-out="IRIB TV3"');
    expect(html).toContain('Listings for Iran from Editorial desk · last checked');
    const none = renderToStaticMarkup(
      <Broadcasts
        broadcasts={{ state: 'none', territory: 'Iran', supplied: false }}
        locale="en"
        timeZone="UTC"
      />,
    );
    expect(none).toContain('We have no listings for today’s matches in Iran.');
  });

  it('gives each followed team its next match and its last result, or why not', () => {
    const fixture = (id: string, status: string, score: { home: number; away: number } | null) => ({
      id,
      kickoff_at: '2026-10-02T15:00:00Z',
      status,
      round: null,
      stage: null,
      home: { id: 'tractor', name: 'Tractor', short_name: null },
      away: { id: 'mes', name: 'Mes', short_name: null },
      score,
      competition: { id: 'pgpl', name: 'PGPL', short_name: null },
      season: { id: 's', label: '2026/27' },
      after_extra_time: false,
      penalties: null,
    });
    const page = {
      team: { id: 'tractor', name: 'Tractor', localised_name: null },
      next_match: fixture('n1', 'scheduled', null),
      previous_match: fixture('p1', 'finished', { home: 2, away: 1 }),
    } as unknown as TeamPage;
    const html = renderToStaticMarkup(
      <MyTeams
        teams={[
          { id: 'tractor', name: 'Tractor', page },
          { id: 'other', name: 'Other', page: null },
        ]}
        followsNone={false}
        locale="en"
        timeZone="UTC"
      />,
    );
    expect(html).toContain('data-testid="home-team-next"');
    expect(html).toMatch(/Last<\/b> · <b class="text-fg">W<\/b>/);
    expect(html).toContain('This team’s matches could not be loaded.');
    expect(html).toContain('href="/en/following"');
  });
});

describe('the table excerpt links each club (T-1479)', () => {
  it('opens the club from the homepage table', () => {
    const page = {
      competition: { id: 'c1', name: 'Premier League', short_name: null, localised_name: null },
      season: { id: 's1', label: '2026/27' },
      table: {
        coverage: 'available',
        last_updated_at: null,
        data: [
          {
            position: 1,
            team: { id: 't-city', name: 'Manchester City' },
            played: 7,
            goal_difference: 12,
            points: 21,
          },
        ],
      },
    } as unknown as CompetitionTable;
    const html = renderToStaticMarkup(<TableExcerpt page={page} locale="en" timeZone="UTC" />);
    expect(html).toMatch(/href="\/en\/team\/t-city"[^>]*><bdi>Manchester City<\/bdi>/);
  });
});

describe('the founder’s column (T-1774, D-383)', () => {
  const column = (analyses: Parameters<typeof ColumnAndPicks>[0]['analyses']): string =>
    renderToStaticMarkup(<ColumnAndPicks analyses={analyses} locale="en" timeZone="UTC" />);

  it('says "None yet" when nothing is published, and "Not loaded" when the feed failed (rule 3)', () => {
    const none = column([]);
    expect(none).toContain('data-testid="home-founder-none" data-state="none"');
    expect(none).toContain('None yet');
    expect(none).toContain('no analysis of a coming match published yet');
    const down = column(null);
    expect(down).toContain('data-testid="home-founder-none" data-state="unreachable"');
    expect(down).toContain('Not loaded');
    expect(down).not.toContain('None yet');
    expect(down).toContain('The analysis service is unreachable right now.');
    expect(down).not.toContain('published yet');
  });
});
