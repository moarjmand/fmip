import { describe, expect, it } from 'vitest';
import { checkLookup, checkMembersQuery, isMemberId, maskEmail } from './members-rules';

describe('the members list query (T-2288)', () => {
  it('opens on every member, newest first', () => {
    expect(checkMembersQuery({})).toEqual({
      ok: true,
      value: { query: '', filter: 'all', sort: 'joined', page: 1 },
    });
  });

  it('takes a name with or without its @, and refuses an address', () => {
    expect(checkMembersQuery({ q: ' @sara ' })).toMatchObject({ value: { query: 'sara' } });
    expect(checkMembersQuery({ q: 'sara@example.test' })).toMatchObject({
      ok: false,
      fields: { q: expect.stringContaining('never in a URL') },
    });
    expect(checkMembersQuery({ q: 'x'.repeat(61) }).ok).toBe(false);
  });

  it('refuses a filter, an order and a page it does not have', () => {
    const checked = checkMembersQuery({ filter: 'rich', sort: 'email', page: '0' });
    expect(checked).toMatchObject({ ok: false });
    expect(checked.ok ? [] : Object.keys(checked.fields)).toEqual(['filter', 'sort', 'page']);
  });
});

describe('one member (T-2288)', () => {
  it('shows an address by its first letter and host, never its length', () => {
    expect(maskEmail('sara@example.org')).toBe('s***@example.org');
    expect(maskEmail('sara.longer.name@example.org')).toBe('s***@example.org');
    // One letter would be the whole name.
    expect(maskEmail('s@example.org')).toBe('***@example.org');
  });

  it('takes an id and nothing else', () => {
    expect(isMemberId('00000000-0000-4000-8000-000000000101')).toBe(true);
    for (const id of ['', '1', 'sara', "' OR 1=1"]) expect(isMemberId(id)).toBe(false);
  });
});

describe('a lookup by address (T-2288)', () => {
  it('takes one whole address and nothing less', () => {
    expect(checkLookup({ email: ' Sara@Example.test ' })).toBe('Sara@Example.test');
    for (const email of ['sara', 'sara@', '@example.test', 'sara@example', 'a b@c.test', 7]) {
      expect(checkLookup({ email })).toBeNull();
    }
    expect(checkLookup(null)).toBeNull();
    expect(checkLookup('sara@example.test')).toBeNull();
  });
});
