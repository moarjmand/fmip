import { describe, expect, it } from 'vitest';
import { trimInvisible } from './visible-text';

/** T-2079: text made only of invisible characters is empty. */
describe('trimInvisible', () => {
  it.each([
    ['ZWNJ', '‌‌'],
    ['ZWJ', '‍'],
    ['zero-width space', '​ ​'],
    ['direction marks', '‎‏؜'],
    ['isolates and overrides', '⁦‮⁩'],
    ['byte-order mark and word joiner', '﻿⁠'],
    ['Hangul filler and blank Braille', 'ㅤ⠀'],
    ['whitespace mixed in', ' ‌\t‏\n'],
  ])('leaves nothing of %s', (_, text) => {
    expect(trimInvisible(text)).toBe('');
  });

  it('keeps a ZWNJ inside a Persian word', () => {
    expect(trimInvisible('می‌خواهم')).toBe('می‌خواهم');
  });

  it('trims invisible characters at the ends only', () => {
    expect(trimInvisible('‏ Ali ‌')).toBe('Ali');
    expect(trimInvisible('a​b')).toBe('a​b');
  });
});
