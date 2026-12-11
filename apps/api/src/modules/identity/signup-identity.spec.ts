import { describe, expect, it } from 'vitest';
import { signupAddressOf, signupWideNetworkOf } from './internal/auth-rate-limit';
import { canonicalEmail } from './internal/email-identity';
import { signupsPerDayFromEnv } from './identity.module';

// The sign-up identity rules (T-2069, D-506; sec-2026-12-06-03), as pure
// functions. The database's half (`canonical_email()`, the unique column, the
// lookups) is `email-identity.http.spec.ts`.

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

describe('signupWideNetworkOf', () => {
  it('is an IPv6 address’s /48', () => {
    expect(signupWideNetworkOf('2001:db8:1:2::1')).toBe('2001:db8:1::/48');
    expect(signupWideNetworkOf('2001:db8:1:ffff::9')).toBe('2001:db8:1::/48');
    expect(signupWideNetworkOf('2001:db8:2:2::1')).toBe('2001:db8:2::/48');
  });

  it('is nothing for IPv4, which the per-address ceiling counts whole', () => {
    expect(signupWideNetworkOf('203.0.113.7')).toBeNull();
    expect(signupWideNetworkOf('::ffff:203.0.113.7')).toBeNull();
  });
});

describe('signupsPerDayFromEnv (T-2086)', () => {
  it('is 40 a day when unset or empty', () => {
    expect(signupsPerDayFromEnv({})).toBe(40);
    expect(signupsPerDayFromEnv({ REGISTER_IP_PER_DAY: '' })).toBe(40);
    expect(signupsPerDayFromEnv({ REGISTER_IP_PER_DAY: '  ' })).toBe(40);
  });

  it('reads a whole number from 1 to 1000', () => {
    expect(signupsPerDayFromEnv({ REGISTER_IP_PER_DAY: '1' })).toBe(1);
    expect(signupsPerDayFromEnv({ REGISTER_IP_PER_DAY: ' 60 ' })).toBe(60);
    expect(signupsPerDayFromEnv({ REGISTER_IP_PER_DAY: '1000' })).toBe(1000);
  });

  it.each(['0', '1001', '-5', '2.5', '40/day', 'off', '1e2'])(
    'refuses to start on %s, naming the variable',
    (value) => {
      expect(() => signupsPerDayFromEnv({ REGISTER_IP_PER_DAY: value })).toThrow(
        /REGISTER_IP_PER_DAY/,
      );
    },
  );
});
