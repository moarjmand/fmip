import type { MatchCentre, ScoreCard as ScoreCardData } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MatchCentreView, SECTIONS, TABS } from './match-centre-view';
import { Coverage, HeadToHead, MatchForm } from './match-record';
import { MatchAvailability } from './match-availability';
import { liveSlots } from './match-live-slots';
import { CardDetails, ScoreCard } from './score-card';
import { EN } from '@/i18n/messages';
import { matchWords, scoresWords } from '@/lib/words-server';

const SCORES_EN = scoresWords('en');
const MATCH_EN = matchWords('en');

/**
 * Scores and the match centre, phone first (T-605). Rendered, not read from
 * the source: what is asserted is the markup a phone gets -- one row per
 * match with the rest in its preview's details (T-1496), and a
 * match page whose sections are plain anchors, the three prediction products
 * three of them.
 */

const card = (over: Partial<ScoreCardData> = {}): ScoreCardData => ({
  id: '00000000-0000-4000-8000-000000000901',
  kickoff_at: '2025-01-05T16:30:00.000Z',
  status: 'live',
  minute: 67,
  competition: { id: 'c', name: 'Premier League', short_name: null, country_id: null },
  season: { id: 's', label: '2024/25' },
  stage: null,
  round: 'Regular Season - 20',
  leg: null,
  home: { id: 'h', name: 'Liverpool', short_name: null, code: 'LIV' },
  away: { id: 'a', name: 'Manchester United', short_name: null, code: 'MUN' },
  scores: {
    current: { home: 2, away: 1 },
    half_time: null,
    full_time: null,
    extra_time: null,
    penalties: null,
    aggregate: null,
  },
  red_cards: { home: 0, away: 1 },
  incidents: [
    { minute: 12, added_time: null, kind: 'goal', side: 'home', player: 'Salah' },
  ] as ScoreCardData['incidents'],
  venue: { id: 'v', name: 'Anfield', city: 'Liverpool' },
  coverage: 'available',
  last_updated_at: '2025-01-05T17:40:00.000Z',
  freshness: null,
  pinned: false,
  ...over,
});

describe('a match on the scores list', () => {
  const html = renderToStaticMarkup(
    <ul>
      <ScoreCard words={SCORES_EN} card={card()} timeZone="UTC" locale="en" />
    </ul>,
  );

  it('is one link to the match with the live minute, both names isolated and wrapped, never cut', () => {
    expect(html).toContain('data-testid="match-link"');
    expect(html).toContain('href="/en/match/00000000-0000-4000-8000-000000000901"');
    expect(html).toMatch(/data-testid="score-status"[^>]*>67′</);
    expect(html).toMatch(/text-live" data-testid="score-status"/);
    // T-1757 (D-374): a name wraps inside its own line and is never clamped;
    // between words only, never hyphenated (T-1796, D-395).
    expect(html).toMatch(
      /<bdi class="min-w-0 break-words hyphens-manual leading-tight text-sm @xl:text-base font-semibold">Liverpool<\/bdi>/,
    );
    expect(html).toMatch(
      /<bdi class="min-w-0 break-words hyphens-manual leading-tight text-sm @xl:text-base font-semibold">Manchester United/,
    );
    expect(html).not.toContain('line-clamp');
    expect(html).toContain('min-h-11');
    expect(html).toContain('aria-label="one red card"');
    // T-1496: the teams stacked, each with its own goals at the line's end.
    expect(html).toMatch(/data-testid="home-score"[^>]*>2</);
    expect(html).toMatch(/data-testid="away-score"[^>]*>1</);
  });

  it('keeps every label in the preview’s details, none on the row (T-1496)', () => {
    expect(html).not.toContain('<details');
    for (const id of ['score-card', 'home-team', 'away-team', 'home-score', 'row-forecast']) {
      expect(html).toContain(`data-testid="${id}"`);
    }
    const details = renderToStaticMarkup(
      <CardDetails words={SCORES_EN} card={card()} timeZone="UTC" locale="en" revealed />,
    );
    for (const id of ['incidents', 'card-labels']) {
      expect(details).toContain(`data-testid="${id}"`);
    }
    // T-940: three lines, each saying why when it has no figure.
    expect(details).toContain('data-testid="card-forecast" data-state="not_loaded"');
    expect(details).toContain('data-testid="card-community" data-state="not_loaded"');
    expect(details).toContain('data-testid="card-viewing" data-state="not_loaded"');
    expect(details).toContain('not loaded for this list');
    expect(details).toContain('Updated <time dateTime="2025-01-05T17:40:00.000Z">');
    expect(details).toContain('Anfield, Liverpool');
  });

  it('carries the model line, the community totals and the viewing line, each named (T-940)', () => {
    const full = renderToStaticMarkup(
      <CardDetails
        words={SCORES_EN}
        card={card({ status: 'scheduled', minute: null })}
        timeZone="UTC"
        locale="en"
        revealed
        forecast={{
          state: 'available',
          home: 46.4,
          draw: 26.2,
          away: 27.4,
          version: 3,
          model_version: 'dixon-coles-elo@0.3.0',
          computed_at: '2025-01-05T15:30:00.000Z',
        }}
        community={{ state: 'below_floor' }}
        viewing={{ state: 'ask' }}
      />,
    );
    expect(full).toMatch(/data-testid="card-forecast" data-state="available"/);
    expect(full).toContain('46.4%');
    expect(full).toContain('forecast no. 3');
    expect(full).toContain('not published until 5 members have predicted');
    expect(full).toContain('href="/en/watch"');

    const none = renderToStaticMarkup(
      <CardDetails
        words={SCORES_EN}
        card={card()}
        timeZone="UTC"
        locale="en"
        revealed
        forecast={{ state: 'none' }}
        community={{ state: 'available', sample: 7, home: 4, draw: 1, away: 2 }}
        viewing={{ state: 'nothing_listed', territory: 'Iran' }}
      />,
    );
    expect(none).toContain('the model had no forecast for this match before kick-off.');
    expect(none).toContain('of 7 members, not the model');
    expect(none).toContain('nothing listed in Iran');
  });

  it('keeps a leg, an aggregate and the competition of a favourite on the row', () => {
    const row = renderToStaticMarkup(
      <ScoreCard
        words={SCORES_EN}
        card={card({ leg: 2, scores: { ...card().scores, aggregate: { home: 3, away: 3 } } })}
        timeZone="UTC"
        locale="en"
        showCompetition
      />,
    );
    const meta = row.slice(row.indexOf('data-testid="row-meta"'), row.indexOf('</a>'));
    expect(meta).toContain('Premier League');
    expect(meta).toContain('Leg 2');
    expect(meta).toContain('Agg');
  });

  it('says on the row itself when its data is behind (rule 4)', () => {
    const row = renderToStaticMarkup(
      <ScoreCard
        words={SCORES_EN}
        card={card({ freshness: 'stale' })}
        timeZone="UTC"
        locale="en"
        now={Date.parse('2025-01-05T18:00:00Z')}
      />,
    );
    expect(row).toContain('data-testid="behind"');
    expect(row).toContain('role="status"');
    expect(row).toMatch(/data-testid="score-status"[^>]*>Behind</);
  });
});

/**
 * The view as the page renders it (T-1384): the parts that do not move in
 * play -- form, head-to-head, absences (T-1810), coverage -- are drawn on the server
 * and handed in as slots, so they are rendered here the same way.
 */
function FullView(props: React.ComponentProps<typeof MatchCentreView>) {
  const { centre, timeZone, locale, words, slots = {} } = props;
  return (
    <MatchCentreView
      {...props}
      slots={{
        form: <MatchForm centre={centre} timeZone={timeZone} locale={locale} words={words} />,
        headToHead: (
          <HeadToHead centre={centre} timeZone={timeZone} locale={locale} words={words} />
        ),
        coverage: <Coverage centre={centre} words={words} locale={locale} />,
        // The moving modules, as the page draws them (D-409).
        ...liveSlots({ centre, locale, timeZone, words }),
        availability: (
          <MatchAvailability
            centre={centre}
            locale={locale}
            timeZone={timeZone}
            now={props.now}
            words={words}
          />
        ),
        ...slots,
      }}
    />
  );
}

const covered = <T,>(data: T) => ({
  coverage: 'available' as const,
  last_updated_at: '2025-01-05T17:40:00.000Z',
  data,
});

const centre: MatchCentre = {
  fixture: {
    id: '00000000-0000-4000-8000-000000000901',
    kickoff_at: '2025-01-05T16:30:00.000Z',
    status: 'live',
    minute: 67,
    competition: { id: 'c', name: 'Premier League', short_name: null, country_id: null },
    season: { id: 's', label: '2024/25' },
    stage: null,
    round: null,
    group_name: null,
    leg: null,
    home: {
      id: 'h',
      name: 'Liverpool',
      short_name: null,
      code: 'LIV',
      formation: '4-3-3',
      coach: null,
    },
    away: {
      id: 'a',
      name: 'Manchester United',
      short_name: null,
      code: 'MUN',
      formation: null,
      coach: null,
    },
    scores: {
      current: { home: 2, away: 1 },
      half_time: { home: 1, away: 1 },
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
    last_updated_at: '2025-01-05T17:40:00.000Z',
    freshness: null,
  },
  timeline: covered([]),
  statistics: covered([{ metric: 'shots', home: 10, away: 4 }]),
  lineups: covered({ home: [], away: [] }),
  availability: covered([]),
  player_statistics: { coverage: 'not_supplied', last_updated_at: null, data: null },
  player_expected_goals: {
    source: 'highlightly',
    unplaced: 0,
    coverage: 'not_supplied',
    last_updated_at: null,
    data: null,
  },
  form: {
    home: { coverage: 'not_supplied', last_updated_at: null, data: null },
    away: { coverage: 'not_supplied', last_updated_at: null, data: null },
  },
  head_to_head: covered([]),
  coverage: {
    scores: 'available',
    incidents: 'available',
    lineups: 'available',
    statistics: 'available',
    standings: 'limited',
    availability: 'limited',
    advanced_statistics: 'not_supplied',
  },
};

describe('the match centre', () => {
  const html = renderToStaticMarkup(
    <FullView
      words={MATCH_EN}
      centre={centre}
      timeZone="Asia/Tehran"
      locale="en"
      slots={{
        outcome: <p>OUTCOME</p>,
        pick: <p>PICK</p>,
        context: <p>TABLE</p>,
        forecast: <p>MODEL</p>,
        analysis: <p>FOUNDER</p>,
        community: <p>CROWD</p>,
        robots: <p>ROBOTS</p>,
        discussion: <p>TALK</p>,
        watch: <p>TV</p>,
        news: <p>NEWS</p>,
        players: <p>PLAYERS</p>,
      }}
    />,
  );

  it('opens with the score band: teams, score, minute, kick-off in the viewer’s zone', () => {
    const header = html.slice(0, html.indexOf('</header>'));
    expect(header).toContain('data-testid="match-header"');
    expect(header).toMatch(/data-testid="match-status">67′</);
    expect(header).toMatch(/<bdi class="[^"]*">Liverpool<\/bdi>/);
    // The live badge in saffron, with the word and the pulsing dot (T-1497,
    // the Design System's LiveBadge since T-1523).
    expect(header).toMatch(
      /data-testid="live-badge" data-live="true"><span data-live-badge="" class="[^"]*bg-brand\/14[^"]*"><span aria-hidden="true" class="live-dot/,
    );
    // The score large and narrow, home first in the page's direction (D-193).
    expect(header).toMatch(
      /<span dir="ltr" class="[^"]*font-stretch-condensed[^"]*" data-testid="score">2</,
    );
    // 16:30 UTC is 20:00 in Tehran.
    expect(header).toMatch(/Kick-off <time dateTime="2025-01-05T16:30:00.000Z">[^<]*20:00/);
    expect(header).toContain('Last data update');
  });

  it('has a tab bar of plain anchors, each to a section that exists (T-1384, T-1497)', () => {
    const nav = html.slice(html.indexOf('<nav'), html.indexOf('</nav>'));
    // At every width, directly after the score band: jump links from 768px.
    // Outside the band and a child of the page column, in the sticky box
    // (T-1742): a sticky row holds only inside its parent.
    expect(nav).toContain('data-testid="section-nav"');
    expect(html).toMatch(
      /<\/header><div class="sticky z-10 [^"]*" data-match-sticky=""><div aria-hidden="true"[^>]*data-score-bar=""[^>]*>.*?<\/div><nav [^>]*data-testid="section-nav"/,
    );
    expect(html).toMatch(/<header [^>]*data-match-band=""/);
    for (const [tab, label] of TABS) {
      expect(nav).toContain(`href="#${tab}"`);
      expect(nav).toContain(`data-tab-link="${tab}"`);
      expect(nav).toContain(EN[label].replace("'", '&#x27;'));
      expect(html).toContain(`id="${tab}"`);
    }
    expect(nav).not.toContain('<button');
    // Every anchor another page links to is still on the page, in its tab.
    for (const [id, tab] of Object.entries(SECTIONS)) {
      const at = html.indexOf(`id="${id}"`);
      expect(at).toBeGreaterThan(-1);
      const panel = html.lastIndexOf(`data-tab="${tab}"`, at + `id="${id}"`.length + 200);
      expect(panel).toBeGreaterThan(-1);
    }
  });

  it('lays the sections out in a main and a side column from 768px and as tabs below it', () => {
    expect(html).toContain('data-match-tabs=""');
    for (const column of ['main', 'side']) {
      expect(html).toMatch(new RegExp(`max-md:contents[^"]*" data-column="${column}"`));
    }
    // The Design System's flex: the main column 999 1 640px, the side 1 1 340px.
    expect(html).toMatch(/md:grow-999 md:basis-160" data-column="main"/);
    expect(html).toMatch(/md:grow md:basis-85" data-column="side"/);
    // The side column's sections belong to the Summary tab on a phone.
    expect(html).toMatch(/data-column="side"><div class="[^"]*" data-tab="summary">/);
  });

  it('keeps the model, the founder and the community in three sections, each once (T-1744)', () => {
    const at = (id: string) => html.indexOf(`id="${id}"`);
    // The match is in play, so its events come first (T-2281, D-569). The
    // founder's analysis and the community follow the pick; how the model's
    // forecast was reached is the lower Predictions section.
    expect(at('timeline')).toBeLessThan(at('pick'));
    expect(at('pick')).toBeLessThan(at('predictions'));
    expect(at('predictions')).toBeLessThan(at('analysis'));
    expect(at('analysis')).toBeLessThan(at('community'));
    expect(at('community')).toBeLessThan(at('forecast'));
    const section = (id: string, next: string) => html.slice(at(id), at(next));
    // The robots' picks are a part of their own after the members', in none of the three (T-2368).
    expect(at('community')).toBeLessThan(at('robots'));
    expect(section('community', 'robots')).not.toContain('ROBOTS');
    expect(section('analysis', 'community')).toContain('FOUNDER');
    expect(section('analysis', 'community')).not.toMatch(/MODEL|CROWD/);
    expect(section('community', 'forecast')).toContain('CROWD');
    expect(section('community', 'forecast')).not.toMatch(/MODEL|FOUNDER/);
    expect(section('forecast', 'watch')).toContain('MODEL');
    expect(section('forecast', 'watch')).not.toMatch(/FOUNDER|CROWD/);
    // Each of the three is on the page once.
    for (const product of ['MODEL', 'FOUNDER', 'CROWD']) {
      expect(html.split(product).length - 1).toBe(1);
    }
    // The founder's and the community's sections are Predictions sections the
    // Summary also shows, as the pick is: one element each, never a copy.
    expect(html).toMatch(
      /id="predictions"[^>]*data-tab="predictions" data-tab-also="summary"><div id="analysis"/,
    );
    expect(html).toMatch(/id="forecast"[^>]*data-tab="predictions"/);
    expect(html).not.toContain('id="verdict"');
  });

  it('places the pick directly under the model’s card, a Predictions section the Summary also shows (T-1739)', () => {
    const at = (needle: string) => html.indexOf(needle);
    // In play the Summary opens with the events, then the model's card
    // (T-2281, D-569); the pick is the next thing, in its own section `#pick`.
    expect(at('id="timeline"')).toBeGreaterThan(at('id="summary"'));
    expect(at('OUTCOME')).toBeGreaterThan(at('id="timeline"'));
    expect(at('OUTCOME')).toBeLessThan(at('id="pick"'));
    expect(html.slice(at('OUTCOME'), at('PICK'))).not.toMatch(/MODEL|FOUNDER|CROWD/);
    // Outside the Summary's panel, so the phone's Predictions tab shows it
    // too (`globals.css`), and once on the page.
    expect(html).toMatch(
      /<p>OUTCOME<\/p><\/div><div id="pick" class="[^"]*scroll-mt-\(--match-stack\)[^"]*" data-testid="section-pick" data-tab="predictions" data-tab-also="summary"><p>PICK<\/p><\/div>/,
    );
    expect(html.split('id="pick"').length - 1).toBe(1);
    // The live view says its status, so a page left open past kick-off can
    // drop the phone's pick bar without a script.
    expect(html).toContain('data-match-root="" data-status="live"');
    // This match is live: the Predictions tab leads to its own panel.
    expect(html).toContain('href="#predictions"');
    expect(html).not.toContain('href="#pick"');
  });

  it('points the Predictions tab at the pick card while the match is scheduled (T-1739)', () => {
    const view = (slots: Parameters<typeof FullView>[0]['slots']) =>
      renderToStaticMarkup(
        <FullView
          words={MATCH_EN}
          centre={{ ...centre, fixture: { ...centre.fixture, status: 'scheduled', minute: null } }}
          timeZone="UTC"
          locale="en"
          slots={slots}
        />,
      );
    const open = view({ pick: <p>PICK</p>, forecast: <p>MODEL</p> });
    expect(open).toMatch(/href="#pick" data-tab-link="predictions"/);
    expect(open).not.toContain('href="#predictions"');
    // The panel itself keeps its anchor: other pages link to it.
    expect(open).toContain('id="predictions"');
    expect(open).toContain('data-match-root="" data-status="scheduled"');
    // No pick card on the page: the tab is the panel's, as before.
    const none = view({ forecast: <p>MODEL</p> });
    expect(none).toMatch(/href="#predictions" data-tab-link="predictions"/);
    expect(none).not.toContain('id="pick"');
  });

  it('draws each statistic as a split bar, home in ink and away in grey (Design System StatBar)', () => {
    const stats = html.slice(html.indexOf('data-testid="statistics"'));
    expect(stats).toContain('data-testid="stat-grid"');
    expect(stats).toMatch(/data-metric="shots"/);
    // 10 of 14 shots: the two shares of one bar, home from the inline start.
    expect(stats).toMatch(/bg-fg" style="inline-size:71\.42\d*%" data-side="home"/);
    expect(stats).toMatch(/bg-caption" style="inline-size:28\.57\d*%" data-side="away"/);
    // Never a club colour: the brand green and the neutral token only.
    expect(stats.slice(0, stats.indexOf('</section>'))).not.toMatch(/bg-(model|founder|community)/);
  });

  it('gives a coverage badge its own gap and direction, and an empty module its own sentence', () => {
    // A flex gap, not a margin: beside an English title in a right-to-left
    // paragraph the margin landed on the far side and the two words touched.
    expect(html).toMatch(
      /<h2 class="flex flex-wrap items-center justify-between gap-x-2[^"]*"><span class="[^"]*">Player statistics<\/span><span dir="auto"/,
    );
    expect(html).toContain(
      '<p dir="auto" class="text-sm text-muted">Not supplied for this match.</p>',
    );
    expect(html).toContain(
      '<p dir="auto" class="text-xs text-muted">No competitive results held.</p>',
    );
  });

  it('leaves a tab out when the page has nothing for it', () => {
    const bare = renderToStaticMarkup(
      <FullView words={MATCH_EN} centre={centre} timeZone="UTC" locale="en" />,
    );
    expect(bare).toContain('href="#summary"');
    expect(bare).toContain('id="timeline"');
    expect(bare).not.toContain('href="#predictions"');
    expect(bare).not.toContain('id="forecast"');
    expect(bare).not.toContain('href="#watch"');
  });
});

describe('the scores card and the match centre in Persian (T-1303)', () => {
  const card_ =
    renderToStaticMarkup(
      <ul>
        <ScoreCard words={scoresWords('fa')} card={card()} timeZone="UTC" locale="fa" />
      </ul>,
    ) +
    renderToStaticMarkup(
      <CardDetails words={scoresWords('fa')} card={card()} timeZone="UTC" locale="fa" revealed />,
    );
  const view = renderToStaticMarkup(
    <FullView words={matchWords('fa')} centre={centre} timeZone="Asia/Tehran" locale="fa" />,
  );

  it('says the card in Persian, with the minute and the score in Persian digits, isolated', () => {
    expect(card_).toMatch(/data-testid="score-status"[^>]*>۶۷′</);
    // Each side's goals on its own line, beside its own team (T-1375, T-1496).
    expect(card_).toMatch(/data-testid="home-score"[^>]*>۲</);
    expect(card_).toMatch(/data-testid="away-score"[^>]*>۱</);
    expect(card_).toContain('aria-label="یک کارت قرمز"');
    expect(card_).toContain('شروع بازی');
    expect(card_).toContain('نتایج: موجود');
    expect(card_).not.toContain('Kick-off');
  });

  it('names the match centre’s sections and coverage in Persian', () => {
    // In play too the card is the server's "Key events" (T-1812, D-409).
    expect(view).toContain('رویدادهای کلیدی');
    expect(view).toContain('پوشش داده‌ها در این فصل');
    expect(view).toContain('موجود');
    expect(view).not.toContain('Live timeline');
    expect(view).not.toContain('data-translation="untranslated"');
  });
});

describe('coverage said once (T-1776, D-384; board P6-3)', () => {
  const allAvailable: MatchCentre = {
    ...centre,
    coverage: {
      scores: 'available',
      incidents: 'available',
      lineups: 'available',
      statistics: 'available',
      standings: 'available',
      availability: 'available',
      advanced_statistics: 'available',
    },
  };
  const line = (c: MatchCentre, locale = 'en') =>
    renderToStaticMarkup(<Coverage centre={c} words={matchWords(locale)} locale={locale} />);

  it('is one folded line when every module is available, the count from the data', () => {
    const html = line(allAvailable);
    expect(html).toContain('data-testid="coverage" data-state="available"');
    expect(html).toContain('<details class="group"><summary');
    const summary = /<summary[^>]*>([^]*)<\/summary>/.exec(html)?.[1] ?? '';
    expect(summary).toContain('All 7 available this season');
    // The block's name for a screen reader, the line for the eye.
    expect(summary).toContain('<span class="sr-only">Coverage for this season: </span>');
    // No badge, no chip: the good news said once.
    expect(html).not.toContain('data-coverage-badge');
    // Opened, it names the seven.
    expect(html).toMatch(
      /data-testid="coverage-available">scores, incidents, lineups, statistics, standings, availability, advanced statistics<\/p>/,
    );
  });

  it('turns into the exception when a module is limited or not supplied: the words on the line', () => {
    const html = line(centre);
    expect(html).toContain('data-state="exception"');
    const summary = /<summary[^>]*>([^]*)<\/summary>/.exec(html)?.[1] ?? '';
    expect(summary).toContain('4 of 7 available');
    // Each exception's state is a word on the line (rule 3), never only behind the tap.
    expect(summary).toContain('data-coverage-badge="limited"');
    expect(summary).toContain('data-coverage-badge="not_supplied"');
    // Behind the tap: each module with its state and why, then the available ones.
    expect(html).toContain('standings: limited');
    expect(html).toContain('advanced statistics: not supplied');
    expect(html).toContain('We do not receive this for this competition.');
    expect(html).toContain('Limited: our source supplies only part of this');
    expect(html).toContain('available: scores, incidents, lineups, statistics');
  });

  it('is Persian on /fa with Persian digits', () => {
    const html = line(allAvailable, 'fa');
    expect(html).toContain('هر ۷ مورد در این فصل موجود است');
    expect(html).toContain('نتایج، رویدادها');
    expect(line(centre, 'fa')).toContain('۴ از ۷ مورد موجود');
    expect(html).not.toContain('data-translation="untranslated"');
  });

  it('a module that shows its content drops its visible "available" badge, never the word for a screen reader', () => {
    const page = renderToStaticMarkup(
      <FullView words={MATCH_EN} centre={centre} timeZone="UTC" locale="en" />,
    );
    // Statistics is available and drawn: no badge, a hidden word in its heading.
    const stats = page.slice(page.indexOf('data-testid="statistics"'));
    const heading = stats.slice(0, stats.indexOf('</h2>'));
    expect(heading).not.toContain('data-coverage-badge');
    expect(heading).toContain(
      '<span class="sr-only" data-coverage-hidden="available"> available</span>',
    );
    // Player statistics is not supplied: its badge stays visible.
    const players = page.slice(page.indexOf('data-testid="player-statistics"'));
    expect(players.slice(0, players.indexOf('</h2>'))).toContain(
      'data-coverage-badge="not_supplied"',
    );
  });
});

describe('why the line-ups and the absences are empty (T-1364)', () => {
  const empty = { coverage: 'not_supplied' as const, last_updated_at: null, data: null };
  const page = (over: Partial<MatchCentre>, status: MatchCentre['fixture']['status'] = 'live') =>
    renderToStaticMarkup(
      <FullView
        words={MATCH_EN}
        centre={{ ...centre, fixture: { ...centre.fixture, status }, ...over }}
        timeZone="UTC"
        locale="en"
      />,
    );
  const section = (html: string, testId: string) => {
    const from = html.indexOf(`data-testid="${testId}"`);
    return html.slice(from, html.indexOf('</section>', from));
  };

  it('says when the official line-up is usually announced, before kick-off only', () => {
    // Before kick-off the line-ups are named in the one card of what will
    // come (T-1745), which keeps their sentence; there is no empty module.
    const scheduled = page({ lineups: empty }, 'scheduled');
    expect(scheduled).not.toContain('data-testid="lineups"');
    const before = scheduled.slice(scheduled.indexOf('data-testid="coming-lineups"'));
    expect(before.slice(0, before.indexOf('</p>'))).toContain(EN['matchCentre.lineupsNotYet']);
    expect(before).toContain('about an hour before kick-off');
    // After it, they are in the line of what the match has no data for (T-2284).
    const finished = page({ lineups: empty }, 'finished');
    const line = finished.slice(finished.indexOf('data-absent="all"'));
    const after = line.slice(0, line.indexOf('</section>'));
    expect(after).toContain('data-module="lineups"');
    expect(after).not.toContain('kick-off');
  });

  it('says the provider has no absences for the competition, never "nobody"', () => {
    const html = section(page({ availability: { ...empty, gap: 'not_covered' } }), 'availability');
    expect(html).toContain('data-coverage="not_supplied"');
    expect(html).toContain(EN['matchCentre.absencesNotCovered']);
    expect(html).not.toContain(EN['matchCentre.noAbsences']);
  });

  it('says absences are asked for from about three days out, for a match further away', () => {
    const html = section(
      page({ availability: { ...empty, gap: 'not_yet' } }, 'scheduled'),
      'availability',
    );
    expect(html).toContain(EN['matchCentre.absencesNotYet']);
    expect(html).not.toContain('Not supplied for this match.');
  });

  it('keeps the plain sentence for a match never asked about, or an API without a reason', () => {
    for (const availability of [{ ...empty, gap: 'not_asked' as const }, empty]) {
      expect(section(page({ availability }), 'availability')).toContain(
        'Not supplied for this match.',
      );
    }
  });

  it('has each sentence in Persian', () => {
    const fa = renderToStaticMarkup(
      <FullView
        words={matchWords('fa')}
        centre={{
          ...centre,
          fixture: { ...centre.fixture, status: 'scheduled' },
          lineups: empty,
          availability: { ...empty, gap: 'not_covered' },
        }}
        timeZone="UTC"
        locale="fa"
      />,
    );
    expect(fa).toContain('ترکیب رسمی را حدود یک ساعت');
    expect(fa).toContain('غایبان این رقابت ثبت نمی‌شوند');
  });
});

// T-1371: «آخرین به‌روزرسانی داده‌ها ۱۶:۱۵» on 8 October, for a time on 26
// September, read as this afternoon. Every freshness time says its day.
describe('the freshness times on the match centre (T-1371)', () => {
  const NOW = Date.parse('2026-10-08T12:00:00.000Z');
  const header = (html: string) => {
    const from = html.indexOf('data-testid="last-update"');
    return html.slice(from, html.indexOf('</li>', from));
  };
  const page = (
    fixture: Partial<MatchCentre['fixture']>,
    over: Partial<MatchCentre> = {},
    locale = 'en',
  ) =>
    renderToStaticMarkup(
      <FullView
        words={matchWords(locale)}
        centre={{ ...centre, fixture: { ...centre.fixture, ...fixture }, ...over }}
        timeZone="Asia/Tehran"
        locale={locale}
        now={NOW}
      />,
    );
  const old = { status: 'scheduled' as const, last_updated_at: '2026-09-26T16:15:00.000Z' };

  it('dates a last update from another day in the viewer zone', () => {
    // 16:15 UTC is 19:45 in Tehran, twelve days before.
    expect(header(page(old))).toContain('Last data update');
    expect(header(page(old))).toContain('12 days ago (26 Sept 2026, 19:45)');
  });

  it('keeps the clock reading alone for today', () => {
    const today = header(page({ ...old, last_updated_at: '2026-10-08T09:00:00.000Z' }));
    expect(today).toMatch(/Last data update <time[^>]*>12:30</);
  });

  it('shows the last check when it is newer than the last change, and keeps the change', () => {
    const checked = header(page({ ...old, last_checked_at: '2026-10-08T11:00:00.000Z' }));
    expect(checked).toContain('Data last checked');
    expect(checked).toContain('14:30');
    expect(checked).toContain('unchanged since');
    expect(checked).toContain('12 days ago (26 Sept 2026, 19:45)');
    // A check older than the change says nothing new: the change stands.
    const stale = header(page({ ...old, last_checked_at: '2026-09-20T11:00:00.000Z' }));
    expect(stale).toContain('Last data update');
    expect(stale).not.toContain('checked');
  });

  it('says the check in Persian', () => {
    const fa = header(page({ ...old, last_checked_at: '2026-10-08T11:00:00.000Z' }, {}, 'fa'));
    expect(fa).toContain('آخرین بررسی داده‌ها');
    expect(fa).toContain('روز پیش');
  });

  it('dates an absence answer, and says past six hours before kick-off it may have changed', () => {
    const asked = (at: string, status: MatchCentre['fixture']['status']) => {
      const html = page(
        { status },
        { availability: { coverage: 'available', last_updated_at: at, data: [] } },
      );
      const from = html.indexOf('data-testid="no-absences"');
      return html.slice(from, html.indexOf('</p>', from));
    };
    const fresh = asked('2026-10-08T09:00:00.000Z', 'scheduled');
    expect(fresh).toContain('(asked 12:30)');
    expect(fresh).not.toContain('may have changed');
    const older = asked('2026-10-05T16:30:00.000Z', 'scheduled');
    expect(older).toContain('3 days ago (5 Oct 2026, 20:00)');
    expect(older).toContain('more than six hours old and may have changed');
    // After kick-off the answer is history, not a forecast: no stale words.
    expect(asked('2026-10-05T16:30:00.000Z', 'finished')).not.toContain('may have changed');
  });
});

// T-1378: the timeline said "Normal Goal", "Substitution 1" and "Goal
// cancelled" as the provider wrote them, in English on /fa (rule 2).
describe('an incident in our words, never the provider’s (T-1378)', () => {
  type Incident = NonNullable<MatchCentre['timeline']['data']>[number];
  const incident = (kind: Incident['kind'], detail: unknown): Incident => ({
    id: `${kind}-${String(detail)}`,
    sequence: 1,
    minute: 70,
    added_time: null,
    kind,
    side: 'home',
    player: kind === 'var' ? null : { id: 'p', name: 'Salah' },
    related_player: null,
    detail: detail as Incident['detail'],
  });
  const timeline = (incidents: Incident[], locale = 'en') => {
    const html = renderToStaticMarkup(
      <FullView
        words={matchWords(locale)}
        centre={{ ...centre, timeline: covered(incidents) }}
        timeZone="UTC"
        locale={locale}
      />,
    );
    const from = html.indexOf('data-testid="timeline"');
    return html.slice(from, html.indexOf('</section>', from));
  };

  it('says what a VAR review decided after its kind', () => {
    const html = timeline([incident('var', 'goal_cancelled')]);
    expect(html).toContain('VAR');
    expect(html).toContain('<span data-testid="incident-detail"> · Goal disallowed</span>');
  });

  it('says it in Persian on /fa', () => {
    const html = timeline(
      [incident('var', 'goal_cancelled'), incident('var', 'penalty_confirmed')],
      'fa',
    );
    expect(html).toContain('گل مردود شد');
    expect(html).toContain('پنالتی تأیید شد');
    expect(html).not.toMatch(/Goal disallowed|Penalty confirmed|goal_cancelled/);
  });

  it('shows only the kind for none, and never a text it does not know', () => {
    const html = timeline([
      incident('goal', null),
      // An older API, or a row that slipped past the mapping: never printed.
      incident('goal', 'Normal Goal'),
      incident('substitution', 'Substitution 1'),
      incident('var', 'Goal cancelled'),
    ]);
    expect(html).not.toContain('data-testid="incident-detail"');
    expect(html).not.toMatch(/Normal Goal|Substitution 1|Goal cancelled/);
    expect(html).toContain('Goal');
    expect(html).toContain('VAR');
  });
});
