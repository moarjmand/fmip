import { describe, expect, it } from 'vitest';
import { directoryFilter } from './competitions-directory';

/** What the All competitions page's filter opens with (T-1433, T-2293). */
const DIRECTORY = [
  { country: { id: 'eng', name: 'انگلیس', code: 'ENG' } },
  { country: { id: 'irn', name: 'ایران', code: 'IRN' } },
  { country: null },
];

describe('directoryFilter', () => {
  it('is the words of the address, cut at a sane length', () => {
    expect(directoryFilter(DIRECTORY, {})).toBe('');
    expect(directoryFilter(DIRECTORY, { q: 'premier' })).toBe('premier');
    expect(directoryFilter(DIRECTORY, { q: ['liga', 'cup'] })).toBe('liga');
    expect(directoryFilter(DIRECTORY, { q: 'x'.repeat(200) })).toHaveLength(80);
  });

  it('still opens the country an older address names, case aside, with the words', () => {
    expect(directoryFilter(DIRECTORY, { country: 'eng' })).toBe('انگلیس');
    expect(directoryFilter(DIRECTORY, { country: 'ENG', q: 'جام' })).toBe('انگلیس جام');
  });

  it('opens the whole list for a country or a region it does not know', () => {
    for (const country of ['atlantis', 'international', 'continental', ''])
      expect(directoryFilter(DIRECTORY, { country })).toBe('');
  });
});
