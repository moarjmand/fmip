import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIMIT,
  MAX_LIMIT,
  QUERY_MAX_LENGTH,
  normaliseQuery,
  parseSearchQuery,
} from './internal/search-query';

describe('parseSearchQuery', () => {
  it('needs a query of at least two characters and defaults the rest', () => {
    expect(parseSearchQuery({ q: 'Man Utd' })).toEqual({
      ok: true,
      query: {
        q: 'Man Utd',
        types: ['team', 'competition', 'person', 'story', 'group', 'member'],
        limit: DEFAULT_LIMIT,
      },
    });
    expect(parseSearchQuery({})).toMatchObject({ ok: false, fields: { q: expect.any(String) } });
    expect(parseSearchQuery({ q: ' x ' }).ok).toBe(false);
    expect(parseSearchQuery({ q: 'a'.repeat(QUERY_MAX_LENGTH + 1) }).ok).toBe(false);
  });

  it('refuses signs alone, in any script, and takes them beside a letter or a digit (T-2406)', () => {
    for (const q of ['%%', '__', '\\\\', '٪٪', '％％', '--', '\u0000\u0000'])
      expect(parseSearchQuery({ q }), q).toMatchObject({
        ok: false,
        fields: { q: expect.any(String) },
      });
    for (const q of ['100%', 'ali_r', 'گل!', '1.'])
      expect(parseSearchQuery({ q }), q).toMatchObject({ ok: true, query: { q } });
  });

  it('takes a control character for a space', () => {
    expect(parseSearchQuery({ q: '\u0000man\u0000\tutd\u0007' })).toMatchObject({
      ok: true,
      query: { q: 'man utd' },
    });
  });

  it('collapses whitespace but leaves case and accents to the database', () => {
    expect(normaliseQuery('  Real   Madrid ')).toBe('Real Madrid');
    expect(normaliseQuery('Testović')).toBe('Testović');
  });

  it('narrows the types to a known subset, in canonical order', () => {
    expect(parseSearchQuery({ q: 'salah', types: 'person,team' })).toMatchObject({
      ok: true,
      query: { types: ['team', 'person'] },
    });
    expect(parseSearchQuery({ q: 'salah', types: 'member,story,team' })).toMatchObject({
      ok: true,
      query: { types: ['team', 'story', 'member'] },
    });
    expect(parseSearchQuery({ q: 'salah', types: 'person,match' }).ok).toBe(false);
    expect(parseSearchQuery({ q: 'salah', types: 'user' }).ok).toBe(false);
    expect(parseSearchQuery({ q: 'salah', types: ',' }).ok).toBe(false);
  });

  it('bounds the limit and names every bad field at once', () => {
    expect(parseSearchQuery({ q: 'liv', limit: String(MAX_LIMIT) })).toMatchObject({
      ok: true,
      query: { limit: MAX_LIMIT },
    });
    const parsed = parseSearchQuery({ q: 'x', types: 'nope', limit: '0' });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(Object.keys(parsed.fields).sort()).toEqual(['limit', 'q', 'types']);
  });

  it('takes the first value of a repeated parameter', () => {
    expect(parseSearchQuery({ q: ['real', 'x'] })).toMatchObject({
      ok: true,
      query: { q: 'real' },
    });
  });
});
