import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  checkFeature,
  checkOrder,
  checkReason,
  checkStoryQuery,
  checkTakeBack,
  checkWords,
} from './site-rules';

const HALF_SPACE = '\u200C';
const fieldsOf = (checked: { ok: boolean; fields?: Record<string, string> }): string[] =>
  checked.ok ? [] : Object.keys(checked.fields!);

describe('why a setting is changed (T-2304)', () => {
  it('takes words, on more than one line, and trims them', () => {
    const reason = `هرزنامه در گفت${HALF_SPACE}وگو\nاز ساعت ۱۰`;
    expect(checkReason({ reason: `  ${reason.replace('\n', '\r\n')} ` })).toEqual({
      ok: true,
      value: reason,
    });
  });

  it('refuses nothing said, too much, an address, and what is not seen', () => {
    for (const reason of [undefined, 7, '', '   ', 'ab', `a${HALF_SPACE}b`, 'x'.repeat(301)])
      expect(fieldsOf(checkReason({ reason })), String(reason)).toEqual(['reason']);
    for (const hidden of ['\u202E', '\u2066', '\u200B', '\uFEFF', '\u0000', '\u2028', '\u061C'])
      expect(
        checkReason({ reason: `spam wave${hidden}` }).ok,
        hidden.codePointAt(0)!.toString(16),
      ).toBe(false);
    expect(checkReason({ reason: 'asked by sara@example.test' }).ok).toBe(false);
    // Drawn as nothing, though some of them are letters to Unicode.
    for (const filler of [
      '\u3164',
      '\uFFA0',
      '\u2800',
      '\u034F',
      '\u17B4',
      '\u1160',
      '\uFE0F',
      '.',
    ])
      expect(
        checkReason({ reason: filler.repeat(5) }).ok,
        filler.codePointAt(0)!.toString(16),
      ).toBe(false);
    expect(checkReason({ reason: 'spam\u3164wave' }).ok).toBe(false);
  });

  it('takes these fields and no other', () => {
    for (const body of [null, 'x', [], { reason: 'spam wave', actor_id: randomUUID() }])
      expect(checkReason(body).ok).toBe(false);
  });

  it('needs the change it takes back, exactly as it was read', () => {
    const seen = '2026-12-27T08:00:00.123Z';
    expect(checkTakeBack({ reason: 'calm again', seen })).toMatchObject({ ok: true });
    for (const other of [undefined, '', '2026-12-27', '2026-12-27T08:00:00Z', 5])
      expect(fieldsOf(checkTakeBack({ reason: 'calm again', seen: other }))).toEqual(['seen']);
  });
});

describe('what readers see beside a match (T-2304)', () => {
  const feature = (note: unknown, hours: unknown = 24) =>
    checkFeature({ reason: 'the biggest match', note, hours });

  it('takes one line of words in either script', () => {
    for (const note of [
      `شهرآورد؛ بازی هفته ${HALF_SPACE}`.trim(),
      'Title decider: first v. second',
      'مسابقه‌ی پایانی. ساعت ۲۱:۳۰',
      '2.5 goals a match so far',
      'The best final of 2025-2026',
      'The final of 27.12.2026',
      'J.League title decider',
      '1.FC Union for the first time',
      'قهرمان ۱۴۰۴–۱۴۰۵ در برابر قهرمان جام',
      'The derby \u26BD\uFE0F',
    ])
      expect(feature(note).ok, note).toBe(true);
  });

  it('refuses rather than cuts', () => {
    expect(feature('x'.repeat(160)).ok).toBe(true);
    expect(fieldsOf(feature('x'.repeat(161)))).toEqual(['note']);
  });

  it('refuses a second line, a hidden character, a link, an address and a number to call', () => {
    for (const note of [
      'one\ntwo',
      'turned \u202E round',
      'https://evil.test/x',
      'www.evil.test',
      'see evil.com now',
      'see evil\uFF0Ecom now',
      't.me/evil',
      'write to me@x',
      'call 0912 345 6789',
      'تماس: ۰۹۱۲۳۴۵۶۷۸۹',
      '0912-3456-789',
      '\u3164\u3164\u3164\u3164',
      '',
      undefined,
    ])
      expect(fieldsOf(feature(note)), String(note)).toEqual(['note']);
  });

  it('lasts whole hours, from one to fourteen days', () => {
    for (const hours of [1, 336]) expect(feature('The derby', hours).ok).toBe(true);
    for (const hours of [0, 337, 1.5, '24', null, NaN])
      expect(fieldsOf(feature('The derby', hours)), String(hours)).toEqual(['hours']);
  });
});

describe('an order saved whole (T-2305)', () => {
  const [a, b] = [randomUUID(), randomUUID()];
  const order = (ids: unknown, seen: unknown = [a], locale: string | null = null) =>
    checkOrder({ reason: 'the season began', order: ids, seen }, locale);

  it('takes each competition once', () => {
    expect(order([a, b.toUpperCase()])).toMatchObject({ value: { order: [a, b], seen: [a] } });
    for (const ids of [[a, a], [a, a.toUpperCase()], [a, 'x'], 'x', undefined, { 0: a }])
      expect(fieldsOf(order(ids))).toEqual(['order']);
    expect(fieldsOf(order([a], undefined))).toEqual([]);
    expect(fieldsOf(checkOrder({ reason: 'the season began', order: [a] }, null))).toEqual([
      'seen',
    ]);
  });

  it("may be emptied for a language's own order alone", () => {
    expect(fieldsOf(order([]))).toEqual(['order']);
    expect(order([], [a], 'en').ok).toBe(true);
  });
});

describe('looking something up (T-2303)', () => {
  const id = randomUUID();
  const story = (q: unknown) => checkStoryQuery(q, 'https://site.test');

  it('reads the id out of a link of this site, and only of this site', () => {
    for (const link of [
      `https://site.test/en/news/story/${id}`,
      ` https://site.test/fa/news/story/${id.toUpperCase()}/?utm=x#top `,
      id,
    ])
      expect(story(link), link).toEqual({ ok: true, value: { id } });
    for (const link of [
      `http://site.test/en/news/story/${id}`,
      `https://site.test.evil.test/en/news/story/${id}`,
      `https://x@site.test/en/news/story/${id}`,
      `https://site.test/en/news/${id}`,
      `https://site.test/en/news/story/${id}/more`,
      `/en/news/story/${id}`,
      'javascript://site.test/en/news/story/x',
      `www.site.test/en/news/story/${id}`,
    ])
      expect(fieldsOf(story(link)), link).toEqual(['q']);
  });

  it('keeps an address and a control character out of the search, and out of the logs', () => {
    for (const q of ['sara@example.test', 'sara＠example', 'sara%40example', 'a\0bc', 'ab\u0007'])
      for (const check of [story, checkWords]) expect(fieldsOf(check(q)), q).toEqual(['q']);
  });

  it('takes words of a headline, and a name of at least two letters', () => {
    expect(story('  goalkeeper   signs ')).toEqual({
      ok: true,
      value: { words: 'goalkeeper signs' },
    });
    for (const q of ['', 'x', `${HALF_SPACE}x`, 'x'.repeat(65), undefined])
      expect(fieldsOf(checkWords(q)), String(q)).toEqual(['q']);
  });
});
