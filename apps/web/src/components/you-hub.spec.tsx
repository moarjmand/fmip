import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { YouHub } from './you-hub';

/**
 * A member's own page (T-2282, D-570): their picks, rating and follows, then
 * their other pages, Settings last. Each part says when it could not be read
 * or holds nothing, and no other prediction product is on it (rules 3 and 6).
 */

type Props = ComponentProps<typeof YouHub>;
type History = Extract<Props['history'], { ok: true }>['data'];
type Item = History['items'][number];

const pick = (n: number): Item =>
  ({
    fixture: {
      id: `f${String(n)}`,
      kickoff_at: '2026-12-26T15:00:00.000Z',
      status: 'finished',
      competition: { id: 'c', name: 'Premier League' },
      home: { id: 'h', name: `Home ${String(n)}`, short_name: null },
      away: { id: 'a', name: `Away ${String(n)}`, short_name: null },
      score: { home: 1, away: 0 },
    },
    prediction: {
      id: `p${String(n)}`,
      fixture_id: `f${String(n)}`,
      locks_at: '2026-12-26T15:00:00.000Z',
      locked: true,
      latest: {
        id: `v${String(n)}`,
        version_number: 1,
        outcome: 'home',
        score: null,
        confidence: 3,
        reason_tags: [],
        explanation: null,
        submitted_at: '2026-12-25T10:00:00.000Z',
      },
      versions: [],
      settlement: null,
    },
  }) as Item;
const history = (items: Item[], total = items.length): Props['history'] => ({
  ok: true,
  status: 200,
  setCookie: null,
  data: { kind: 'visible', username: 'sara', is_self: true, total, limit: 3, offset: 0, items },
});
const rating = (settled: number | null): Props['rating'] => ({
  ok: true,
  status: 200,
  setCookie: null,
  data: {
    username: 'sara',
    floor: 30,
    active_within_days: 90,
    recently_settled: true,
    rating:
      settled === null
        ? null
        : {
            username: 'sara',
            rating: 712,
            tier: 'silver',
            provisional: false,
            established: true,
            settled_count: settled,
            components: {},
            formula_version: 'rating@1',
            computed_at: '2026-12-26T18:00:00.000Z',
          },
  } as unknown as Extract<Props['rating'], { ok: true }>['data'],
});
const follow = (entity_type: string, id: string, name: string) =>
  ({ entity_type, entity_id: id, name, favourite: false, followed_at: '' }) as NonNullable<
    Props['following']
  >[number];
const failed = { ok: false, status: 503 } as unknown as Extract<Props['rating'], { ok: false }>;
const hub = (over: Partial<Props> = {}) =>
  renderToStaticMarkup(
    <YouHub
      locale="en"
      me={{ username: 'sara', display_name: 'Sara' }}
      history={history([])}
      rating={rating(null)}
      following={[]}
      timeZone="UTC"
      {...over}
    />,
  );

describe('a member’s own page', () => {
  it('stands in this order: picks, rating, follows, the other pages with Settings last', () => {
    const html = hub();
    const at = ['you-predictions', 'you-rating', 'you-following', 'you-pages'].map((id) =>
      html.indexOf(`data-testid="${id}"`),
    );
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    const pages = html.slice(at[3]);
    expect([...pages.matchAll(/href="\/en(\/[^"]*)"/g)].map((m) => m[1])).toEqual([
      '/friends',
      '/groups',
      '/messages',
      '/notifications',
      '/following/saved',
      '/settings',
    ]);
  });

  it('opens with the picks to make, then the newest three and the way to the rest', () => {
    const html = hub({ history: history([pick(1), pick(2), pick(3), pick(4)], 9) });
    expect(html.indexOf('href="/en/scores?unpicked=1"')).toBeLessThan(html.indexOf('Home 1'));
    expect(html.split('data-testid="history-item"').length - 1).toBe(3);
    expect(html).toContain('href="/en/u/sara#predictions"');
    // One page of three: no "newer" and "older" that lead nowhere.
    expect(html.split('<nav').length - 1).toBe(1);
    expect(hub({ history: history([pick(1)]) })).not.toContain('you-all-picks');
  });

  it('draws the way to the floor below it, and the figure alone from it on', () => {
    expect(hub()).toContain('data-testid="you-not-rated"');
    expect(hub()).toContain('data-count="0" data-floor="30"');
    const below = hub({ rating: rating(12) });
    expect(below).toContain('data-testid="you-rating-value"');
    expect(below).toContain('data-count="12"');
    expect(hub({ rating: rating(34) })).not.toContain('data-testid="settled-progress"');
  });

  it('links everything followed by its id, a match too', () => {
    const html = hub({
      following: [
        follow('team', 't1', 'Arsenal'),
        follow('person', 'p1', 'Bukayo Saka'),
        follow('fixture', 'x1', 'Arsenal v Spurs'),
      ],
    });
    expect(html).toContain('href="/en/team/t1"');
    expect(html).toContain('href="/en/player/p1"');
    expect(html).toContain('href="/en/match/x1"');
    const match = hub({ following: [follow('fixture', 'x1', 'Arsenal v Spurs')] });
    expect(match).not.toContain('you-follows-none');
    expect(html).toContain('data-testid="you-feed"');
  });

  it('counts what it does not name, and leads to the whole list', () => {
    const teams = (n: number) =>
      Array.from({ length: n }, (_, i) => follow('team', `t${String(i)}`, `Team ${String(i)}`));
    const html = hub({ following: teams(15) });
    expect(html.split('data-testid="you-follow"').length - 1).toBe(12);
    const rest = /<a [^>]*you-more-follows[^>]*>.*?<\/a>/.exec(html)?.[0] ?? '';
    expect(rest).toContain('href="/en/settings?section=following"');
    expect(rest).toContain('3 more');
    // The rest may be teams: never the moments rail's word for matches.
    const persian = hub({ locale: 'fa', following: teams(15) });
    expect(persian).toContain('۳ مورد دیگر');
    expect(persian).not.toContain('بازی دیگر');
    expect(hub({ following: teams(12) })).not.toContain('you-more-follows');
  });

  it('says that a pick waits for the e-mail confirmation, not that there is none', () => {
    const waiting = history([]);
    if (waiting.ok) waiting.data.has_pending_pick = true;
    const html = hub({ history: waiting });
    expect(html).toContain('data-testid="you-pending-pick"');
    expect(html).not.toContain('you-no-picks');
  });

  it('says what could not be read, in its place, never an empty list (rule 3)', () => {
    const html = hub({ history: failed, rating: failed, following: null } as Partial<Props>);
    expect(html).not.toContain('you-no-picks');
    expect(html).not.toContain('you-not-rated');
    expect(html).not.toContain('you-follows-none');
    expect(html.split('role="alert"').length - 1).toBe(3);
  });

  it('shows neither the model nor the founder (rule 6), and reads in Persian', () => {
    const html = hub({ locale: 'fa', history: history([pick(1)]) });
    expect(html).not.toMatch(/data-voice|model-accuracy|founder/);
    expect(html).toContain('دیدن نمایه');
    // The league's Latin name keeps to itself, or the date beside it breaks.
    expect(html).toContain('<bdi>Premier League</bdi> · ');
  });
});
