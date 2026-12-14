import { describe, expect, it } from 'vitest';
import { heldOnly, swapHeldNote } from './held-for-review';

describe('heldOnly (T-2141)', () => {
  const held = (id: string) => `2026/27: ${swapHeldNote(id)}`;

  it('names the held matches when that is all the note says', () => {
    expect(heldOnly(held('1654478'))).toEqual(['1654478']);
    expect(heldOnly(`${held('1')}; ${held('2')}; ${held('1')}`)).toEqual(['1', '2']);
    expect(heldOnly(swapHeldNote('77'))).toEqual(['77']);
  });

  it('is null when the note says anything else, or nothing', () => {
    expect(heldOnly(null)).toBeNull();
    expect(heldOnly('  ')).toBeNull();
    expect(heldOnly('2026/27: provider unavailable')).toBeNull();
    expect(heldOnly(`${held('1')}; 2026/27: provider unavailable`)).toBeNull();
    expect(heldOnly(`2026/27: rate limited; ${held('1')}`)).toBeNull();
    expect(heldOnly(`${held('1')} (the day's budget was reached)`)).toBeNull();
  });
});
