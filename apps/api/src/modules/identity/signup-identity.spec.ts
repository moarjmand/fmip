import { describe, expect, it } from 'vitest';
import { signupAddressOf, subjectOf } from './internal/auth-rate-limit';
import {
  DELETED_EMAIL_HOLD_DAYS,
  canonicalEmail,
  deletedEmailKeyOf,
} from './internal/email-identity';

// The sign-up identity rules (T-2069, D-506; sec-2026-12-06-03), as pure
// functions. The database's half (`canonical_email()`, the unique column, the
// hold) is `email-identity.http.spec.ts`.

describe('canonicalEmail', () => {
  it.each([
    ['name@example.com', 'name@example.com'],
    ['Name@Example.COM', 'name@example.com'],
    // A plus-tag is cut on every domain.
    ['name+farm1@example.com', 'name@example.com'],
    ['name+a+b@example.org', 'name@example.org'],
    // Dots are kept off Gmail: elsewhere they may be different mailboxes.
    ['first.last@example.com', 'first.last@example.com'],
    ['first.last+x@example.com', 'first.last@example.com'],
    // Gmail ignores dots, and googlemail.com is the same mailbox.
    ['first.last@gmail.com', 'firstlast@gmail.com'],
    ['F.i.R.s.T.last+tag@GMAIL.com', 'firstlast@gmail.com'],
    ['first.last@googlemail.com', 'firstlast@gmail.com'],
    // Gmail's rules are Gmail's alone: a look-alike domain keeps its dots.
    ['first.last@gmail.co', 'first.last@gmail.co'],
    ['first.last@mail.gmail.com', 'first.last@mail.gmail.com'],
    // Nothing is cut down to an empty local part.
    ['+tag@example.com', '+tag@example.com'],
    ['...@gmail.com', '...@gmail.com'],
    // The tombstone's placeholder is unchanged, so it stays unique by its id.
    [
      'deleted-0b5c1e7e-4d1a-4f39-9f7e-0f7a1c2b3d4e@deleted.invalid',
      'deleted-0b5c1e7e-4d1a-4f39-9f7e-0f7a1c2b3d4e@deleted.invalid',
    ],
  ])('%s is %s', (typed, canonical) => {
    expect(canonicalEmail(typed)).toBe(canonical);
  });
});

describe('deletedEmailKeyOf', () => {
  const secret = 'hold-test-secret-'.repeat(3);

  it('is one key for every spelling of one mailbox, and never the address in clear', () => {
    const key = deletedEmailKeyOf('first.last@gmail.com', secret);
    expect(deletedEmailKeyOf('firstlast+again@googlemail.com', secret)).toBe(key);
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(key).not.toContain('firstlast');
  });

  it('differs by mailbox, by secret, and from the sign-in counters', () => {
    const key = deletedEmailKeyOf('name@example.com', secret);
    expect(deletedEmailKeyOf('other@example.com', secret)).not.toBe(key);
    expect(deletedEmailKeyOf('name@example.com', `${secret}x`)).not.toBe(key);
    expect(subjectOf('account', 'name@example.com', secret)).not.toBe(key);
  });

  it('holds for 30 days', () => {
    expect(DELETED_EMAIL_HOLD_DAYS).toBe(30);
  });
});

describe('signupAddressOf', () => {
  it('keeps an IPv4 address whole', () => {
    expect(signupAddressOf('203.0.113.7')).toBe('203.0.113.7');
  });

  it('counts an IPv6 address by its /64, however it is written', () => {
    const net = '2001:db8:1:2::/64';
    expect(signupAddressOf('2001:db8:1:2::1')).toBe(net);
    expect(signupAddressOf('2001:db8:1:2:ffff:ffff:ffff:ffff')).toBe(net);
    expect(signupAddressOf('2001:0db8:0001:0002:0000:0000:0000:0009')).toBe(net);
    expect(signupAddressOf('2001:db8:1:2:a:b:192.0.2.1')).toBe(net);
    expect(signupAddressOf('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
    expect(signupAddressOf('2001:db8:1:3::1')).not.toBe(net);
  });

  it('expands the shortest forms', () => {
    expect(signupAddressOf('::1')).toBe('0:0:0:0::/64');
    expect(signupAddressOf('::')).toBe('0:0:0:0::/64');
    expect(signupAddressOf('2001:db8::')).toBe('2001:db8:0:0::/64');
  });

  it('counts an IPv4 address mapped into IPv6 as that IPv4 address', () => {
    expect(signupAddressOf('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(signupAddressOf('::ffff:cb00:7107')).toBe('203.0.113.7');
  });
});
