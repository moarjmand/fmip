import { describe, expect, it } from 'vitest';
import { looksLikeAddress, looksLikeAddressOrContact } from './address-shape';

describe('looksLikeAddress (T-2000)', () => {
  it.each([
    'example.com',
    'Visit EXAMPLE.co.uk.',
    'see sub.example.org/path',
    'mail a@b.cd',
    'ftp://host',
    'WWW.example',
  ])('is an address: %s', (text) => {
    expect(looksLikeAddress(text)).toBe(true);
  });

  it.each([
    'They drew 2.5 goals a game on average.',
    'A.C. Milan won.',
    'Arsenal won. Chelsea lost.',
    'The 1. FC Union side, e.g. at home.',
    'Terrace Voice (@terrace_voice) posted.',
  ])('is not an address: %s', (text) => {
    expect(looksLikeAddress(text)).toBe(false);
  });
});

describe('looksLikeAddressOrContact (T-2174)', () => {
  it.each([
    'More at example.net',
    'https://elsewhere',
    'Follow @someone for more',
    'Follow @ someone',
    'Tag a friend #NewTag',
    'Fullwidth ＠someone',
  ])('is an address or a contact: %s', (text) => {
    expect(looksLikeAddressOrContact(text)).toBe(true);
  });

  it.each([
    'A big night under the lights.',
    'A.C. Milan host the leaders.',
    'Who takes it? Tell us below.',
    'Kick-off soon & the stakes are high!',
  ])('is neither: %s', (text) => {
    expect(looksLikeAddressOrContact(text)).toBe(false);
  });
});
