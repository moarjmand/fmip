import { describe, expect, it } from 'vitest';
import { dateTimeFormat, numberFormat, pluralRules, relativeTimeFormat } from './intl-cache';
import { formatFixed, formatPercent, pickPlural } from './words';

/**
 * One formatter per locale and option set (T-1466): asked twice the same, the
 * same object; asked differently, a different one that formats as `Intl`
 * itself would.
 */
describe('Intl formatters, made once', () => {
  it('hands back the same formatter for the same locale and options', () => {
    const options = { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' } as const;
    expect(dateTimeFormat('en-GB', options)).toBe(dateTimeFormat('en-GB', { ...options }));
    expect(numberFormat('fa')).toBe(numberFormat('fa'));
    expect(relativeTimeFormat('es', { numeric: 'auto' })).toBe(
      relativeTimeFormat('es', { numeric: 'auto' }),
    );
  });

  it('keeps a different locale, zone or option set apart, formatting as Intl does', () => {
    const at = new Date('2026-10-22T16:28:00Z');
    const london = dateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const tehran = dateTimeFormat('en-GB', {
      timeZone: 'Asia/Tehran',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    expect(london).not.toBe(tehran);
    expect(london.format(at)).toBe('17:28');
    expect(tehran.format(at)).toBe('19:58');
    expect(numberFormat('fa').format(2026)).toBe(new Intl.NumberFormat('fa').format(2026));
    expect(numberFormat('fa', { useGrouping: false })).not.toBe(numberFormat('fa'));
  });
});

/**
 * The scores list's per-row figures (T-2103): `formatPercent`, `formatFixed`
 * and `pickPlural` built a new `Intl` object on every call -- six per row with
 * a model line, about 0.1 ms each -- and were most of the list's hydration.
 * They now share the cached ones and say exactly what they said before.
 */
describe("the live surfaces' figures, on the cached formatters", () => {
  it('keeps one plural rules object per tag, choosing as Intl does', () => {
    expect(pluralRules('en-GB')).toBe(pluralRules('en-GB'));
    expect(pluralRules('ar')).not.toBe(pluralRules('en-GB'));
    for (const n of [0, 1, 2, 3, 11, 100]) {
      expect(pluralRules('ar').select(n)).toBe(new Intl.PluralRules('ar').select(n));
    }
  });

  it('formats percentages, fixed figures and plurals exactly as a fresh Intl would', () => {
    for (const locale of ['en', 'fa', 'ar', 'de']) {
      const tag = locale === 'en' ? 'en-GB' : locale;
      for (const digits of [0, 1]) {
        const fresh = new Intl.NumberFormat(tag, {
          style: 'percent',
          minimumFractionDigits: digits,
          maximumFractionDigits: digits,
        });
        expect(formatPercent(locale, 46.4, digits)).toBe(fresh.format(0.464));
        expect(formatPercent(locale, 46.4, digits)).toBe(formatPercent(locale, 46.4, digits));
      }
      expect(formatFixed(locale, 1.25, 1)).toBe(
        new Intl.NumberFormat(tag, {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
          useGrouping: false,
        }).format(1.25),
      );
    }
    const listings = {
      forms: { one: '{count} listing', other: '{count} listings' },
      rules: 'en-GB',
      status: 'source' as const,
    };
    expect(pickPlural(listings, 'en', 1).text).toBe('1 listing');
    expect(pickPlural(listings, 'en', 3).text).toBe('3 listings');
    expect(pickPlural(listings, 'fa', 3).text).toBe('۳ listings');
  });
});
