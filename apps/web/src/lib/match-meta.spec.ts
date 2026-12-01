import { describe, expect, it } from 'vitest';
import { DESCRIPTION_LIMIT, type MetaFixture, matchMetaDescription } from './match-meta';

function fixture(over: Partial<MetaFixture> = {}): MetaFixture {
  return {
    kickoff_at: '2026-12-06T17:30:00.000Z',
    status: 'scheduled',
    competition: { id: 'c', name: 'Premier League', short_name: null, country_id: null },
    season: { id: 's', label: '2026/27' },
    home: { id: 'h', name: 'Arsenal' } as MetaFixture['home'],
    away: { id: 'a', name: 'Chelsea' } as MetaFixture['away'],
    scores: {
      current: null,
      half_time: null,
      full_time: null,
      extra_time: null,
      penalties: null,
      aggregate: null,
    },
    ...over,
  };
}

const finished = (scores: Partial<MetaFixture['scores']>): MetaFixture =>
  fixture({ status: 'finished', scores: { ...fixture().scores, ...scores } });

const ISO = /\d{4}-\d{2}-\d{2}T/;

describe('matchMetaDescription (T-2004)', () => {
  it('says an upcoming match with its kick-off in words, in UK time on /en', () => {
    const text = matchMetaDescription('en', fixture());
    expect(text).toBe(
      'Arsenal v Chelsea, Premier League 2026/27: kick-off Sun, 6 Dec 2026, 17:30 UK time. ' +
        'Line-ups, statistics, form, forecast and predictions.',
    );
    expect(text).not.toMatch(ISO);
  });

  it('says it on /fa in Tehran time, with Persian digits and no bidi isolates', () => {
    const text = matchMetaDescription('fa', fixture());
    expect(text).toContain('Arsenal مقابل Chelsea');
    expect(text).toContain('۲۰۲۶/۲۷');
    expect(text).toContain('یکشنبه ۱۵ آذر ۱۴۰۵، ۲۱:۰۰');
    expect(text).toContain('شروع بازی');
    expect(text).not.toMatch(/[0-9]/);
    expect(text).not.toMatch(/[⁦-⁩]/);
    expect(text).not.toMatch(ISO);
  });

  it('never puts a live score in a snippet that will outlive it (rule 4)', () => {
    const text = matchMetaDescription(
      'en',
      fixture({ status: 'live', scores: { ...fixture().scores, current: { home: 1, away: 0 } } }),
    );
    expect(text).toContain(
      'Arsenal v Chelsea, Premier League 2026/27: kick-off Sun, 6 Dec 2026, 17:30',
    );
    expect(text).not.toContain('1–0');
    // Nor that it is live: the sentence must still be true after the whistle.
    expect(text.toLowerCase()).not.toContain('live');
  });

  it('keeps to the snippet length, dropping the pitch before any fact', () => {
    const long = finished({
      current: { home: 2, away: 2 },
      full_time: { home: 2, away: 2 },
      extra_time: { home: 0, away: 0 },
      penalties: { home: 3, away: 2 },
    });
    const named = {
      ...long,
      home: { id: 'h', name: 'Rosario Central' } as MetaFixture['home'],
      away: { id: 'a', name: 'Barracas Central' } as MetaFixture['away'],
      competition: { ...long.competition, name: 'Liga Profesional Argentina' },
      season: { id: 's', label: '2026' },
    };
    for (const locale of ['en', 'fa']) {
      const text = matchMetaDescription(locale, named);
      expect(text.length, locale).toBeLessThanOrEqual(DESCRIPTION_LIMIT);
      expect(text, locale).not.toMatch(/Line-ups|ترکیب‌ها/);
    }
    expect(matchMetaDescription('en', named)).toBe(
      'Rosario Central 2–2 Barracas Central, Liga Profesional Argentina 2026: after extra time, ' +
        'Sun, 6 Dec 2026; Rosario Central won 3–2 on penalties.',
    );
    expect(matchMetaDescription('en', fixture()).length).toBeLessThanOrEqual(DESCRIPTION_LIMIT);
  });

  it('gives a finished match its result and its day', () => {
    const text = matchMetaDescription(
      'en',
      finished({ current: { home: 2, away: 1 }, full_time: { home: 2, away: 1 } }),
    );
    expect(text).toBe(
      'Arsenal 2–1 Chelsea, Premier League 2026/27: full time, Sun, 6 Dec 2026. ' +
        'Line-ups, statistics, form, forecast and predictions.',
    );
  });

  it('says extra time and the shoot-out winner, the winner’s kicks first', () => {
    const text = matchMetaDescription(
      'en',
      finished({
        current: { home: 1, away: 1 },
        full_time: { home: 1, away: 1 },
        extra_time: { home: 0, away: 0 },
        penalties: { home: 3, away: 4 },
      }),
    );
    expect(text).toContain(
      'Arsenal 1–1 Chelsea, Premier League 2026/27: after extra time, Sun, 6 Dec 2026; Chelsea won 4–3 on penalties.',
    );
  });

  it('takes the result after extra time, not the ninety minutes', () => {
    const text = matchMetaDescription(
      'fa',
      finished({
        current: { home: 3, away: 2 },
        full_time: { home: 2, away: 2 },
        extra_time: { home: 1, away: 0 },
      }),
    );
    expect(text).toContain('Arsenal ۳–۲ Chelsea');
    expect(text).toContain('پایان وقت‌های اضافه');
  });

  it('invents no score when there is none, or when the stored lines disagree (rule 3)', () => {
    const none = matchMetaDescription('en', finished({}));
    expect(none).toContain(
      'Arsenal v Chelsea, Premier League 2026/27: full time, Sun, 6 Dec 2026.',
    );
    const conflict = matchMetaDescription(
      'en',
      finished({ current: { home: 1, away: 0 }, full_time: { home: 2, away: 0 } }),
    );
    expect(conflict).toContain('Arsenal v Chelsea');
    expect(conflict).not.toMatch(/\d–\d/);
  });

  it('leaves the season out when it has no label', () => {
    const text = matchMetaDescription('en', fixture({ season: { id: 's', label: '' } }));
    expect(text).toContain('Arsenal v Chelsea, Premier League: kick-off');
  });

  it.each([
    ['postponed', 'postponed, was due Sun, 6 Dec 2026, 17:30 UK time'],
    ['suspended', 'suspended, kicked off Sun, 6 Dec 2026, 17:30 UK time'],
    ['cancelled', 'cancelled, was due Sun, 6 Dec 2026, 17:30 UK time'],
    ['abandoned', 'abandoned, kicked off Sun, 6 Dec 2026, 17:30 UK time'],
    ['awarded', 'result awarded, Sun, 6 Dec 2026'],
  ] as const)('says a %s match in words', (status, words) => {
    expect(matchMetaDescription('en', fixture({ status }))).toContain(words);
  });
});
