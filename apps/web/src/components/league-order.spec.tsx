import type { FollowedEntity } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LeagueOrder } from './league-order';

vi.mock('@/lib/auth-actions', () => ({ orderLeaguesAction: async () => undefined }));

const league = (entity_id: string, name: string, place?: number): FollowedEntity => ({
  entity_type: 'competition',
  entity_id,
  name,
  favourite: false,
  followed_at: '2026-12-29T00:00:00Z',
  ...(place === undefined ? {} : { place }),
});
const draw = (following: FollowedEntity[], locale = 'en') =>
  renderToStaticMarkup(
    <LeagueOrder locale={locale} following={following} stated={['a', 'b', 'c']} />,
  );
const posted = (html: string) =>
  [...html.matchAll(/name="order" value="([^"]*)"/g)].map((match) => match[1]);

describe('the order of leagues in Settings (T-2424)', () => {
  it('posts the whole order each button leads to, and stops at the ends', () => {
    const html = draw([
      league('c', 'Serie A'),
      league('a', 'Premier League'),
      league('b', 'La Liga'),
    ]);
    // Up and down of each row, in the site's order: a, b, c.
    expect(posted(html)).toEqual(['', 'b,a,c', 'b,a,c', 'a,c,b', 'a,c,b', '']);
    expect(html.match(/ disabled=""/g)).toHaveLength(2);
    expect(html).toContain('aria-label="Move La Liga up"');
    expect(html).toContain('aria-label="Move La Liga down"');
    // Nothing of theirs to give up yet.
    expect(html).not.toContain('league-order-reset');
  });

  it('shows the member’s own order, and the way back to the site’s', () => {
    const html = draw([league('a', 'Premier League'), league('b', 'La Liga', 1)]);
    expect(html.indexOf('La Liga')).toBeLessThan(html.indexOf('Premier League'));
    expect(html).toContain('league-order-reset');
    expect(posted(html).at(-1)).toBe('');
  });

  it('has nothing to order with one league, and speaks Persian on /fa', () => {
    expect(draw([league('a', 'Premier League')])).toBe('');
    const html = draw([league('a', 'لیگ برتر'), league('b', 'لالیگا')], 'fa');
    expect(html).toContain('ترتیب لیگ‌ها');
    expect(html).toContain('۲');
    expect(html).toContain('aria-label="بالا بردن لالیگا"');
  });
});
