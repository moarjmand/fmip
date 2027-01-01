import { describe, expect, it } from 'vitest';
import {
  addDays,
  checkComparison,
  checkCompetitor,
  checkCompetitorChanges,
  checkNote,
  checkPage,
  checkPageChanges,
  checkPicture,
  checkReason,
  checkUrl,
  dayOf,
  idsOf,
} from './internal/competitor-rules';

/** What the competitors page takes from a person (T-2372, D-620). */
const NOW = new Date('2026-12-27T12:00:00Z');
const ID = '3f0c6d3e-6a1a-4a51-9c56-0d3f6c1b2a10';
const OTHER = '3f0c6d3e-6a1a-4a51-9c56-0d3f6c1b2a11';

describe('an address', () => {
  it('is a public https page, and its host says whose it is', () => {
    expect(checkUrl(' https://www.sofascore.com/football ')).toEqual({
      url: 'https://www.sofascore.com/football',
      kind: 'site',
    });
    for (const [url, kind] of [
      ['https://www.instagram.com/varzesh3', 'instagram'],
      ['https://x.com/FotMob', 'x'],
      ['https://twitter.com/FotMob', 'x'],
      ['https://t.me/varzesh3', 'telegram'],
      ['https://m.youtube.com/@Sofascore', 'youtube'],
      ['https://cafebazaar.ir/app/com.farakav.varzesh3', 'app'],
      ['https://www.aparat.com/Tarafdari.com', 'aparat'],
      // A name that only ends like a network's is a site.
      ['https://notinstagram.com/x', 'site'],
      ['https://instagram.com.example-site.ir/x', 'site'],
    ] as const)
      expect(checkUrl(url)?.kind, url).toBe(kind);
  });

  it('is refused when it leads anywhere else', () => {
    for (const url of [
      'http://sofascore.com/',
      'javascript:alert(1)',
      'data:text/html,x',
      'https://user:pass@sofascore.com/',
      'https://sofascore.com:8443/',
      'https://localhost/',
      'https://127.0.0.1/',
      'https://2130706433/',
      'https://[::1]/',
      'https://printer.local/',
      'https://db.internal/x',
      'https://sofascore/',
      'not an address',
      `https://sofascore.com/${'x'.repeat(500)}`,
      42,
      null,
    ])
      expect(checkUrl(url), String(url).slice(0, 60)).toBeNull();
  });
});

describe('a competitor and its pages', () => {
  it('names each field it refuses', () => {
    expect(checkCompetitor({ name: ' ', field: 'tennis', main: 'yes' })).toEqual({
      ok: false,
      fields: {
        name: 'This is needed.',
        field: 'Choose one of the list.',
        main: 'Yes or no.',
      },
    });
    expect(checkCompetitor({ name: ' Bild ', field: 'media' })).toEqual({
      ok: true,
      value: { name: 'Bild', name_fa: null, field: 'media', summary: null, main: false },
    });
  });

  it('changes only what was sent, and refuses nothing at all', () => {
    expect(checkCompetitorChanges({ summary: '' })).toEqual({ ok: true, value: { summary: null } });
    expect(checkCompetitorChanges({ is_us: true }).ok).toBe(false);
    expect(checkPageChanges({}).ok).toBe(false);
    expect(checkPageChanges({ kind: 'site' }).ok).toBe(false);
  });

  it('reads the kind from the address, and lets any page hold pictures', () => {
    expect(checkPage({ url: 'https://x.com/goal', topic: 'account', kind: 'site' })).toEqual({
      ok: true,
      value: {
        kind: 'x',
        topic: 'account',
        label: null,
        url: 'https://x.com/goal',
        mode: 'by_hand',
      },
    });
    const site = checkPage({ url: 'https://www.goal.com/en', topic: 'home', mode: 'link_only' });
    expect(site.ok && site.value.mode).toBe('link_only');
  });
});

describe('a needed text', () => {
  it('shows a letter or a digit: fillers, marks and signs alone say nothing (T-2412)', () => {
    const none = { ok: false, fields: { reason: 'This is needed.' } };
    for (const reason of [
      '\u3164\u3164\u3164',
      '\uFFA0',
      '\u2800\u2800',
      '\u200C\u200C',
      '...',
      '\uD83D',
    ])
      expect(checkReason({ reason }), JSON.stringify(reason)).toEqual(none);
    expect(checkReason({ reason: 'تکراری بود' })).toEqual({ ok: true, value: 'تکراری بود' });
    // What may be left out is still nothing, not a refusal.
    expect(checkCompetitor({ name: 'Bild', field: 'media', summary: '' }).ok).toBe(true);
  });
});

describe('a picture', () => {
  const good = { device: 'phone', seen_on: '2026-12-27', note: 'The table' };
  it('comes with a width, a day that has come and what is compared', () => {
    expect(checkPicture(good, 180, NOW)).toEqual({ ok: true, value: good });
    expect(checkPicture({}, 180, NOW)).toEqual({
      ok: false,
      fields: {
        device: 'Choose one of the list.',
        note: 'This is needed.',
        seen_on: 'The day you saw it.',
      },
    });
    expect(checkPicture({ ...good, seen_on: '2026-12-29' }, 180, NOW).ok).toBe(false);
    expect(
      checkPicture({ ...good, seen_on: '2026-12-28' }, 180, new Date('2026-12-27T09:00:00Z')).ok,
    ).toBe(false);
    // It is already the 28th in Tehran.
    expect(
      checkPicture({ ...good, seen_on: '2026-12-28' }, 180, new Date('2026-12-27T21:00:00Z')).ok,
    ).toBe(true);
    expect(checkPicture({ ...good, seen_on: '2026-02-30' }, 180, NOW).ok).toBe(false);
  });

  it('is refused when its time is over already', () => {
    expect(addDays('2026-09-28', 90)).toBe('2026-12-27');
    expect(checkPicture({ ...good, seen_on: '2026-09-28' }, 90, NOW).ok).toBe(false);
    expect(checkPicture({ ...good, seen_on: '2026-09-29' }, 90, NOW).ok).toBe(true);
    expect(checkPicture({ ...good, seen_on: '2026-09-28' }, 180, NOW).ok).toBe(true);
  });

  it('reads a day that exists', () => {
    expect(dayOf('2028-02-29')).toBe('2028-02-29');
    for (const day of ['2026-02-29', '2026-13-01', '27/12/2026', '', 1])
      expect(dayOf(day)).toBeNull();
  });
});

describe('a note and a comparison', () => {
  it('marks a part inside the picture, or none', () => {
    const area = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };
    expect(checkNote({ kind: 'idea', body: 'Do this', area })).toEqual({
      ok: true,
      value: { kind: 'idea', body: 'Do this', area },
    });
    for (const bad of [
      { ...area, w: 0.95 },
      { ...area, x: -0.1 },
      { ...area, h: 0 },
      { ...area, y: '0.2' },
      { x: 0.1 },
      'all of it',
    ])
      expect(checkNote({ kind: 'idea', body: 'Do this', area: bad }).ok).toBe(false);
    // What cannot be stored or only hides is taken out.
    const cleaned = checkNote({ kind: 'remark', body: 'a\u0000b\r\nc' });
    expect(cleaned.ok && cleaned.value.body).toBe('ab\nc');
  });

  it('puts two to four different pictures side by side', () => {
    const with_ = (pictures: unknown) => checkComparison({ title: 'Tables', pictures }).ok;
    expect(with_([ID, OTHER])).toBe(true);
    expect(with_([ID])).toBe(false);
    expect(with_([ID, ID])).toBe(false);
    expect(with_([ID, 'x'])).toBe(false);
    expect(with_(undefined)).toBe(false);
    expect(with_(Array.from({ length: 5 }, (_, i) => `${ID.slice(0, -1)}${i}`))).toBe(false);
  });

  it('reads the ids of a list once each', () => {
    expect(idsOf(`${ID},x,${OTHER},${ID}`, 12)).toEqual([ID, OTHER]);
    expect(idsOf(`${ID},${OTHER}`, 1)).toEqual([ID]);
    expect(idsOf([ID], 12)).toEqual([]);
  });
});
