import { describe, expect, it } from 'vitest';
import { cardColour } from './card-colours';

const SHAMS_AZAR = '50af2d1b-7ad4-4fd3-a2f8-237a2bdf6a0e';

describe('the colour a card paints a club in (T-2222, D-541)', () => {
  it('is the card-only colour of a club the catalogue holds none for', () => {
    expect(cardColour(SHAMS_AZAR, null)).toBe('#007a53');
  });

  it('gives way to a stored colour, once one is confirmed', () => {
    expect(cardColour(SHAMS_AZAR, '#123456')).toBe('#123456');
  });

  it('is nothing for any other club, and never a value that is no colour', () => {
    expect(cardColour('00000000-0000-4000-8000-000000000000', null)).toBeNull();
    expect(cardColour('00000000-0000-4000-8000-000000000000', 'green')).toBeNull();
  });
});
