import type { FollowedEntity } from '@fmip/contracts';
import { describe, expect, it } from 'vitest';
import { moved, orderedLeagues } from './league-order';

const follow = (entity_id: string, more: Partial<FollowedEntity> = {}): FollowedEntity => ({
  entity_type: 'competition',
  entity_id,
  name: entity_id,
  favourite: false,
  followed_at: '2026-12-29T00:00:00Z',
  ...more,
});
const ids = (items: FollowedEntity[]) => items.map((item) => item.entity_id);

describe('the order of a member’s leagues (T-2424)', () => {
  it('lists the placed ones first, then the rest as the site orders them', () => {
    const following = [
      follow('zz'),
      follow('serie-a'),
      follow('arsenal', { entity_type: 'team' }),
      follow('cup', { place: 2 }),
      follow('aa'),
      follow('premier'),
      follow('pro', { place: 1 }),
    ];
    expect(ids(orderedLeagues(following, ['premier', 'cup', 'serie-a', 'pro']))).toEqual([
      'pro',
      'cup',
      'premier',
      'serie-a',
      'aa',
      'zz',
    ]);
  });

  it('moves one a place, and has no move past an end', () => {
    expect(moved(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'c', 'b']);
    expect(moved(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moved(['a', 'b', 'c'], 0, -1)).toBeNull();
    expect(moved(['a', 'b', 'c'], 2, 3)).toBeNull();
  });
});
