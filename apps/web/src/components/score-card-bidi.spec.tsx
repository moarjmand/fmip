import type { ScoreCard as ScoreCardData } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ScoreCard } from './score-card';
import { Score, nameIsolate, pairIsolate } from './score';
import { scoresWords } from '@/lib/words-server';

/**
 * T-1375: on a right-to-left page the home goals sit beside the home team.
 *
 * A score row is home, score, away from the inline start, so in Persian the
 * home team is on the right. The score was isolated left to right (T-153),
 * which put its first number -- the home goals -- on the left, beside the away
 * team: Sepahan 6 Fajr Sepasi 1 read as the visitors' six on /fa. The pair is
 * one run in the page's direction; since T-1496 the teams are stacked and each
 * line carries its own goals. The browser's geometry is asserted by
 * `tests/e2e/journeys/rtl-content.spec.ts`; this pins the markup it rests on.
 */
const card: ScoreCardData = {
  id: '00000000-0000-4000-8000-000000001375',
  kickoff_at: '2026-10-08T15:15:00.000Z',
  status: 'finished',
  minute: null,
  competition: { id: 'c', name: 'Persian Gulf Pro League', short_name: null, country_id: null },
  season: { id: 's', label: '2026/27' },
  stage: { id: 'st', name: 'Regular Season', kind: 'league' },
  round: 'Regular Season - 8',
  leg: null,
  home: { id: 'h', name: 'سپاهان', short_name: null, code: 'SEP' },
  away: { id: 'a', name: 'Fajr Sepasi', short_name: null, code: 'FAJ' },
  scores: {
    current: { home: 6, away: 1 },
    half_time: { home: 2, away: 1 },
    full_time: { home: 6, away: 1 },
    extra_time: null,
    penalties: null,
    aggregate: { home: 7, away: 2 },
  },
  red_cards: { home: 0, away: 0 },
  incidents: [],
  venue: null,
  coverage: 'available',
  last_updated_at: '2026-10-08T17:15:00.000Z',
  freshness: null,
  pinned: false,
};

const render = (locale: 'en' | 'fa'): string =>
  renderToStaticMarkup(
    <ul>
      <ScoreCard words={scoresWords(locale)} card={card} timeZone="UTC" locale={locale} />
    </ul>,
  );

/** The row's parts in document order: each team, then its own goals (T-1496). */
function rowOrder(html: string): string[] {
  return [...html.matchAll(/data-testid="(home-team|home-score|away-team|away-score)"/g)].map(
    (m) => m[1]!,
  );
}

describe('a score row in Persian (T-1375)', () => {
  const html = render('fa');

  it('stacks the teams, home first, each followed by its own goals', () => {
    expect(rowOrder(html)).toEqual(['home-team', 'home-score', 'away-team', 'away-score']);
  });

  it('puts the home goals on the home team’s line, so they can never sit beside the away team', () => {
    // T-1496: the pair the row once isolated as one run is now two numbers,
    // each on its own team's line, in Persian digits: Sepahan's six, Fajr Sepasi's one.
    expect(html).toMatch(/>سپاهان<\/bdi><\/span><span[^>]*data-testid="home-score">۶</);
    expect(html).toMatch(/>Fajr Sepasi<\/bdi><\/span><span[^>]*data-testid="away-score">۱</);
  });

  it('isolates an aggregate on the row the same way', () => {
    expect(html).toContain('⁧۷–۲⁩');
    expect(html).not.toContain('⁦۷–۲⁩');
  });
});

describe('a score row in English', () => {
  it('reads home first, its goals beside it, as before', () => {
    const html = render('en');
    expect(rowOrder(html)).toEqual(['home-team', 'home-score', 'away-team', 'away-score']);
    expect(html).toMatch(/data-testid="home-score">6</);
  });
});

describe('a row whose recorded goals disagree with its result (T-1717, D-347)', () => {
  const disputed = (locale: 'en' | 'fa'): string =>
    renderToStaticMarkup(
      <ul>
        <ScoreCard
          words={scoresWords(locale)}
          card={{ ...card, score_dispute: { recorded_goals: 9, reported: { home: 6, away: 1 } } }}
          timeZone="UTC"
          locale={locale}
        />
      </ul>,
    );

  it('says the score is unclear, draws no winner and keeps the numbers quiet', () => {
    const html = disputed('en');
    expect(html).toContain('Score unclear in the source');
    expect(html).toMatch(/class="[^"]*text-muted[^"]*" data-testid="home-score"/);
    // Without the dispute the home side is drawn as the winner, in bold.
    expect(render('en')).toMatch(/font-bold">سپاهان</);
    expect(html).not.toMatch(/font-bold">سپاهان</);
    expect(render('en')).not.toContain('Score unclear in the source');
  });

  it('says it in Persian', () => {
    expect(disputed('fa')).toContain('نتیجه در منبع نامشخص است');
  });
});

describe('a row whose stored scores contradict each other (T-1819, D-414)', () => {
  const conflicted = (locale: 'en' | 'fa'): string =>
    renderToStaticMarkup(
      <ul>
        <ScoreCard
          words={scoresWords(locale)}
          card={{
            ...card,
            // As the API serves it: the lines in conflict withheld.
            scores: { ...card.scores, current: null, full_time: null, extra_time: null },
            coverage: 'limited',
            score_conflict: { coverage: 'limited', reasons: ['ninety_exceeds_final'] },
          }}
          timeZone="UTC"
          locale={locale}
        />
      </ul>,
    );

  it('draws no score, no winner, and says the score is unclear', () => {
    const html = conflicted('en');
    expect(html).toContain('Score unclear in the source');
    expect(html).not.toContain('data-testid="home-score"');
    expect(html).not.toContain('data-testid="away-score"');
    expect(html).not.toMatch(/font-bold">سپاهان</);
    expect(conflicted('fa')).toContain('نتیجه در منبع نامشخص است');
  });
});

describe('the score primitives', () => {
  it('isolates a pair in the page’s direction, or the inherited one without a locale', () => {
    expect(renderToStaticMarkup(<Score home={2} away={1} locale="fa" />)).toBe(
      '<span dir="rtl" class="[unicode-bidi:isolate]">۲–۱</span>',
    );
    expect(renderToStaticMarkup(<Score home={2} away={1} locale="en" />)).toBe(
      '<span dir="ltr" class="[unicode-bidi:isolate]">2–1</span>',
    );
    expect(renderToStaticMarkup(<Score home={2} away={1} />)).toBe(
      '<span class="[unicode-bidi:isolate]">2–1</span>',
    );
  });

  it('isolates a pair and a name inside a string', () => {
    expect(pairIsolate('fa', '۲–۱')).toBe('⁧۲–۱⁩');
    expect(pairIsolate('ar', '2–1')).toBe('⁧2–1⁩');
    expect(pairIsolate('en', '2–1')).toBe('⁦2–1⁩');
    expect(nameIsolate('Leeds')).toBe('⁨Leeds⁩');
  });
});

describe('a row whose shoot-out is stored as a bare 1–0 (T-2011, D-481)', () => {
  const flag = (locale: 'en' | 'fa', penalties: { home: number; away: number }): string =>
    renderToStaticMarkup(
      <ul>
        <ScoreCard
          words={scoresWords(locale)}
          card={{
            ...card,
            scores: {
              ...card.scores,
              current: { home: 1, away: 1 },
              full_time: { home: 1, away: 1 },
              penalties,
              aggregate: null,
            },
          }}
          timeZone="UTC"
          locale={locale}
        />
      </ul>,
    );

  it('names the winner and prints no shoot-out score', () => {
    const text = flag('en', { home: 0, away: 1 }).replace(/<[^>]+>/g, '');
    expect(text).toContain('Fajr Sepasi won on pens');
    expect(text).not.toContain('Pens 0–1');
    expect(flag('fa', { home: 1, away: 0 })).toContain('پیروزی سپاهان در پنالتی');
    // A real shoot-out score is printed as before.
    expect(flag('en', { home: 4, away: 3 }).replace(/<[^>]+>/g, '')).toMatch(/Pens .4–3/);
  });
});
