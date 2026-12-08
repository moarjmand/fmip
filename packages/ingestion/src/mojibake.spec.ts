import { describe, expect, it } from 'vitest';
import { isMojibake, repairMojibake } from './mojibake';

/**
 * Doubled UTF-8 put right, and nothing else touched (T-2015, D-485,
 * aud-2026-12-03-11). The garbled forms are built here from the right ones,
 * as the provider's doubling makes them, so the cases cannot drift.
 */
const doubled = (text: string, encoding: 'latin1' | 'cp1252' = 'cp1252'): string => {
  const bytes = new TextEncoder().encode(text);
  if (encoding === 'latin1') return String.fromCharCode(...bytes);
  return new TextDecoder('windows-1252').decode(bytes);
};

describe('repairMojibake', () => {
  it('puts right the names the audit found', () => {
    expect(repairMojibake('Dani MartÃ­nez')).toBe('Dani Martínez');
    expect(repairMojibake('O. HÃ¸jlund')).toBe('O. Højlund');
  });

  it.each([
    'Dani Martínez',
    'O. Højlund',
    'Altay Bayındır',
    'Abdoulaye Niakhaté',
    'Luka Modrić',
    'Ł. Fabiański',
    'Kahramanmaraş İstiklal Spor',
    'Jérémie Boga',
    'Çağlar Söyüncü',
    'Nicolás Iván González',
  ])('undoes the doubling of %s, by Windows-1252 and by Latin-1', (name) => {
    expect(repairMojibake(doubled(name))).toBe(name);
    expect(repairMojibake(doubled(name, 'latin1'))).toBe(name);
    expect(isMojibake(doubled(name))).toBe(true);
  });

  it('undoes text doubled twice', () => {
    expect(repairMojibake(doubled(doubled('Martínez')))).toBe('Martínez');
  });

  it.each([
    'Thomas Müller',
    'Martin Ødegaard',
    'Ã',
    'Â',
    'São Paulo',
    'Atlético Madrid',
    'محمد صلاح',
    'پرسپولیس',
    'Ronaldo',
    '',
    'Ã©tienne Ł',
    // Albanian names with Ç (review note 5); the rule acts only on Ç before a
    // symbol such as ’ or ¿, which no name has: the dry run shows any case.
    'Ç. Daku',
    'Çaushi',
    'Mërgim Ç’ka',
  ])('leaves %j as it is', (name) => {
    expect(repairMojibake(name)).toBe(name);
    expect(isMojibake(name)).toBe(false);
  });
});
