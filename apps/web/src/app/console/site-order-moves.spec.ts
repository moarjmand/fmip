import { describe, expect, it } from 'vitest';
import { orderMoves, placedAt, plainName } from './site-order-moves';

/** What the review of a new order says (T-2307): each move, and who only made room. */
const list = (letters: string): string[] => [...letters];
const words = (before: string, after: string) => {
  const { moved, shifted } = orderMoves(list(before), list(after));
  const said = (moves: typeof moved) =>
    moves.map(({ id, from, to }) => `${id}:${from ?? '-'}>${to ?? '-'}`).join(' ');
  return [said(moved), said(shifted)];
};

describe('what a new order moves (T-2307)', () => {
  it('names the one that was moved, not the many that made room', () => {
    expect(words('abcdef', 'fabcde')).toEqual(['f:6>1', 'a:1>2 b:2>3 c:3>4 d:4>5 e:5>6']);
    expect(words('abcdef', 'bcdefa')).toEqual(['a:1>6', 'b:2>1 c:3>2 d:4>3 e:5>4 f:6>5']);
  });

  it('names two that changed places, one given a place and one taken out', () => {
    expect(words('abcd', 'abdc')[0]).toMatch(/^[cd]:\d>\d$/);
    expect(words('abc', 'axbc')).toEqual(['x:->2', 'b:2>3 c:3>4']);
    expect(words('abc', 'ac')).toEqual(['b:2>-', 'c:3>2']);
    expect(words('abc', '')).toEqual(['a:1>- b:2>- c:3>-', '']);
  });

  it('names of two that changed places the one the person moved, and still the fewest', () => {
    const moved = (after: string, touched: string) =>
      orderMoves(list('abcdef'), list(after), list(touched)).moved.map((move) => move.id);
    expect(moved('abcdfe', 'f')).toEqual(['f']);
    expect(moved('abcdfe', 'e')).toEqual(['e']);
    expect(moved('adbcfe', 'df')).toEqual(['d', 'f']);
    // Six moved one by one, to the same end as one that went to the top.
    expect(moved('fabcde', 'abcde')).toEqual(['f']);
  });

  it('says nothing when nothing changed, and never misses a changed place', () => {
    expect(words('abc', 'abc')).toEqual(['', '']);
    let seed = 7;
    const next = () => (seed = (seed * 48271) % 2147483647);
    for (let round = 0; round < 200; round += 1) {
      const before = list('abcdefgh').filter(() => next() % 4 !== 0);
      const after = list('abcdefgh')
        .filter(() => next() % 4 !== 0)
        .sort(() => (next() % 2 === 0 ? 1 : -1));
      const { moved, shifted } = orderMoves(before, after);
      const said = new Set([...moved, ...shifted].map((move) => move.id));
      for (const id of list('abcdefgh'))
        if (before.indexOf(id) !== after.indexOf(id))
          expect(said, `${before} ${after}`).toContain(id);
      // Those that only made room are in the order they were in.
      const kept = after.filter((id) => before.includes(id) && !moved.some((m) => m.id === id));
      expect(kept).toEqual(before.filter((id) => kept.includes(id)));
    }
  });
});

describe('a step of the draft (T-2307)', () => {
  it('puts one at a place, inside the list, or takes it out', () => {
    expect(placedAt(list('abcd'), 'd', 2).join('')).toBe('adbc');
    expect(placedAt(list('abcd'), 'a', 99).join('')).toBe('bcda');
    expect(placedAt(list('abc'), 'x', 4).join('')).toBe('abcx');
    expect(placedAt(list('abc'), 'b', null).join('')).toBe('ac');
  });

  it('finds a name however it is typed', () => {
    expect(plainName(' ليگ  برتر\u200cانگلستان')).toBe('لیگ برتر انگلستان');
  });
});
