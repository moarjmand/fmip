import type { FixtureNote, FixtureStatus, MatchCentre } from '@fmip/contracts';
import { FIXTURE_NOTE_CAUSES, FIXTURE_NOTE_KINDS } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LOCALES } from '@/i18n/locales';
import { matchWords } from '@/lib/words-server';
import { LiveClockProvider } from './live-age';
import { MatchCentreView } from './match-centre-view';
import { liveSlots } from './match-live-slots';
import { matchNotesHero, noteSentenceKey } from './match-note';

vi.mock('./use-hydrated', () => ({ useHydrated: () => true }));

/**
 * An editor's sourced note on the match page (T-1987, D-473): the
 * catalogue's sentence in the reader's language, filled with the note's
 * numbers, the source's name as a link out, nothing at all without a note,
 * and nothing that claims the match is live or touches its result.
 */
const STOP: FixtureNote = {
  id: 'n1',
  kind: 'play_stopped',
  cause: 'crowd_trouble',
  minute: 26,
  duration_minutes: 30,
  source: { name: 'UEFA', url: 'https://www.uefa.com/uefaeuropaleague/news/' },
  noted_at: '2026-11-29T10:00:00.000Z',
  edited_at: null,
};

const html = (
  locale: string,
  notes: FixtureNote[] | undefined,
  status: FixtureStatus = 'finished',
): string => renderToStaticMarkup(<>{matchNotesHero(locale, { status }, notes)}</>);

/** The words a reader sees, tags dropped and spaces made one. */
const words = (markup: string): string =>
  markup
    .replace(/<[^>]+>/g, '')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

describe('the editor’s note on the match page (T-1987)', () => {
  it('says nothing when the match has no note', () => {
    expect(matchNotesHero('en', { status: 'finished' }, [])).toBeUndefined();
    expect(matchNotesHero('fa', { status: 'finished' }, undefined)).toBeUndefined();
  });

  it('tells a stop in English, the source linked out', () => {
    const markup = html('en', [STOP]);
    expect(words(markup)).toBe(
      'Stadiomind note: Play was stopped in the 26th minute for about 30 minutes after crowd trouble. Source: UEFA',
    );
    expect(markup).toContain('role="note"');
    expect(markup).toContain('href="https://www.uefa.com/uefaeuropaleague/news/"');
    expect(markup).toContain('rel="noopener noreferrer"');
    expect(markup).toContain('data-link-out="UEFA"');
    // The source's name is isolated, so a Latin name keeps its order on /fa.
    expect(markup).toContain('<bdi>UEFA</bdi>');
  });

  it('tells the same stop in Persian, in Persian digits', () => {
    const markup = html('fa', [STOP]);
    expect(words(markup)).toBe(
      'یادداشت Stadiomind: بازی در دقیقه\u200Cی ۲۶ حدود ۳۰ دقیقه به\u200Cخاطر درگیری تماشاگران متوقف شد. منبع: UEFA',
    );
    expect(markup).not.toContain('data-translation="untranslated"');
  });

  it('says only what the source gives: no minute, no duration, no cause', () => {
    expect(words(html('en', [{ ...STOP, duration_minutes: null }]))).toContain(
      'Play was stopped in the 26th minute after crowd trouble.',
    );
    expect(words(html('en', [{ ...STOP, minute: null }]))).toContain(
      'Play was stopped for about 30 minutes after crowd trouble.',
    );
    expect(
      words(html('en', [{ ...STOP, minute: null, duration_minutes: null, cause: 'not_stated' }])),
    ).toContain('Play was stopped during the match for a reason the source does not give.');
    expect(
      words(html('fa', [{ ...STOP, minute: null, duration_minutes: null, cause: 'not_stated' }])),
    ).toContain('جریان بازی به دلیلی که منبع اعلام نکرده است متوقف شد.');
  });

  it('counts minutes in English as English does', () => {
    const at = (minute: number, duration: number) =>
      words(html('en', [{ ...STOP, minute, duration_minutes: duration }]));
    expect(at(21, 1)).toContain('in the 21st minute for about 1 minute after');
    expect(at(22, 2)).toContain('in the 22nd minute for about 2 minutes');
    expect(at(23, 3)).toContain('in the 23rd minute');
    expect(at(11, 3)).toContain('in the 11th minute');
  });

  it('tells a moved ground and an empty stand in the tense of the match', () => {
    const moved = {
      ...STOP,
      kind: 'venue_moved',
      cause: 'security',
      minute: null,
      duration_minutes: null,
    } as const;
    expect(words(html('en', [moved], 'scheduled'))).toContain(
      'This match was moved from its original ground for security reasons.',
    );
    expect(words(html('fa', [moved]))).toContain(
      'این بازی به دلایل امنیتی از ورزشگاه اصلی\u200Cاش به ورزشگاه دیگری منتقل شد.',
    );
    const closed = { ...moved, kind: 'behind_closed_doors' } as const;
    expect(words(html('en', [closed], 'scheduled'))).toContain(
      'is to be played behind closed doors',
    );
    expect(words(html('en', [closed], 'live'))).toContain('is being played behind closed doors');
    expect(words(html('en', [closed], 'finished'))).toContain('was played behind closed doors');
    expect(words(html('fa', [closed], 'finished'))).toContain(
      'این بازی به دلایل امنیتی پشت درهای بسته برگزار شد.',
    );
    // Begun, then called off: it was played, behind closed doors.
    expect(words(html('en', [closed], 'abandoned'))).toContain('was played behind closed doors');
    // Suspended is still to be played on (`stillToPlay`): it is being played.
    expect(words(html('en', [closed], 'suspended'))).toContain(
      'This match is being played behind closed doors for security reasons.',
    );
    expect(words(html('fa', [closed], 'suspended'))).toContain(
      'این بازی به دلایل امنیتی پشت درهای بسته در حال برگزاری است.',
    );
    // Put off, called off, or awarded at a desk: it may never have been
    // played, so only what was arranged is said -- never "will be", never "was".
    for (const status of ['postponed', 'cancelled', 'awarded'] as const) {
      const said = words(html('en', [closed], status));
      expect(said, status).toContain(
        'This match was set to be played behind closed doors for security reasons.',
      );
      expect(said).not.toMatch(/is to be played|was played/);
      const farsi = words(html('fa', [closed], status));
      expect(farsi, status).toContain(
        'قرار بود این بازی به دلایل امنیتی پشت درهای بسته برگزار شود.',
      );
      expect(farsi).not.toMatch(/برگزار می\u200Cشود|برگزار شد\./);
    }
  });

  it('never says spectators twice: an empty stand after crowd trouble is "behind closed doors"', () => {
    const crowd = {
      ...STOP,
      kind: 'behind_closed_doors',
      minute: null,
      duration_minutes: null,
    } as const;
    for (const status of ['scheduled', 'live', 'finished', 'cancelled'] as const) {
      const farsi = words(html('fa', [crowd], status));
      expect(farsi.match(/تماشاگر/g), status).toHaveLength(1);
      expect(farsi).toContain('به\u200Cخاطر درگیری تماشاگران پشت درهای بسته');
      expect(words(html('en', [crowd], status))).toContain(
        'behind closed doors after crowd trouble. Source: UEFA',
      );
    }
    expect(words(html('fa', [crowd], 'scheduled'))).toContain(
      'این بازی به\u200Cخاطر درگیری تماشاگران پشت درهای بسته برگزار می\u200Cشود.',
    );
  });

  it('keeps "Source: UEFA ↗" one piece, so the link never stands alone on a line', () => {
    for (const locale of ['en', 'fa']) {
      const markup = html(locale, [STOP]);
      expect(markup).toContain('<span class="inline-block" data-testid="match-note-cite">');
      const cite = markup.slice(markup.indexOf('data-testid="match-note-cite">'));
      expect(cite).toMatch(/^data-testid="match-note-cite">(Source|منبع): <a /);
    }
  });

  it('draws several notes in their order, each its own note', () => {
    const markup = html('en', [
      STOP,
      {
        ...STOP,
        id: 'n2',
        kind: 'venue_moved',
        minute: null,
        duration_minutes: null,
        cause: 'security',
      },
    ]);
    expect(markup.match(/data-testid="match-note"/g)).toHaveLength(2);
    expect(markup.indexOf('play_stopped')).toBeLessThan(markup.indexOf('venue_moved'));
  });

  it('has words for every kind and cause in every locale, no placeholder left', () => {
    const statuses: FixtureStatus[] = [
      'scheduled',
      'live',
      'finished',
      'postponed',
      'suspended',
      'cancelled',
      'abandoned',
      'awarded',
    ];
    for (const locale of LOCALES)
      for (const kind of FIXTURE_NOTE_KINDS)
        for (const cause of FIXTURE_NOTE_CAUSES)
          for (const status of statuses) {
            const note: FixtureNote =
              kind === 'play_stopped'
                ? { ...STOP, cause }
                : { ...STOP, kind, cause, minute: null, duration_minutes: null };
            const text = words(html(locale, [note], status));
            expect(text, `${locale} ${kind} ${cause} ${status}`).not.toMatch(/[{}]/);
            expect(text).toContain('UEFA');
            expect(noteSentenceKey(note, status)).toMatch(/^matchNote\./);
          }
  });

  it('claims nothing live and uses no physical sides', () => {
    for (const locale of ['en', 'fa']) {
      const markup = html(locale, [STOP]);
      expect(words(markup)).not.toMatch(/\blive\b|زنده/i);
      for (const [, classes] of markup.matchAll(/class="([^"]*)"/g))
        expect(classes).not.toMatch(
          /(^|\s)-?(ml|mr|pl|pr|left|right|text-left|text-right)(-|\s|$)/,
        );
    }
  });
});

const team = (id: string, name: string) => ({
  id,
  name,
  short_name: null,
  code: null,
  formation: null,
  coach: null,
});
const empty = { coverage: 'not_supplied' as const, last_updated_at: null, data: null };
const centre = (notes: FixtureNote[]): MatchCentre =>
  ({
    fixture: {
      id: 'e80ce516-1523-4930-835c-9c64e5eac500',
      kickoff_at: '2026-11-26T17:45:00.000Z',
      status: 'finished',
      minute: null,
      competition: { id: 'c', name: 'UEFA Europa League', short_name: null, country_id: null },
      season: { id: 's', label: '2026/2027' },
      stage: null,
      round: null,
      group_name: null,
      leg: null,
      home: team('h', 'Beşiktaş'),
      away: team('a', "Hapoel Be'er Sheva"),
      scores: {
        current: { home: 2, away: 1 },
        half_time: { home: 1, away: 1 },
        full_time: { home: 2, away: 1 },
        extra_time: null,
        penalties: null,
        aggregate: null,
      },
      venue: null,
      is_neutral_venue: false,
      referee: null,
      attendance: null,
      periods: [],
      last_updated_at: '2026-11-26T20:17:00.000Z',
      freshness: null,
    },
    timeline: empty,
    statistics: empty,
    lineups: empty,
    availability: empty,
    player_statistics: empty,
    player_expected_goals: { ...empty, source: 'highlightly', unplaced: 0 },
    form: { home: empty, away: empty },
    head_to_head: empty,
    coverage: {
      scores: 'available',
      incidents: 'available',
      lineups: 'available',
      statistics: 'available',
      standings: 'available',
      availability: 'available',
      advanced_statistics: 'not_supplied',
    },
    notes,
  }) as MatchCentre;

const page = (c: MatchCentre, locale: 'en' | 'fa'): string => {
  const matchWordsFor = matchWords(locale);
  return renderToStaticMarkup(
    <LiveClockProvider
      value={{ now: undefined, behind: { events: false, stats: false }, drawnAt: undefined }}
    >
      <MatchCentreView
        words={matchWordsFor}
        centre={c}
        timeZone="Europe/London"
        locale={locale}
        now={undefined}
        hero={{ note: matchNotesHero(locale, c.fixture, c.notes) }}
        slots={liveSlots({ centre: c, locale, timeZone: 'Europe/London', words: matchWordsFor })}
      />
    </LiveClockProvider>,
  );
};

describe('the note in the match band (T-1987)', () => {
  for (const locale of ['en', 'fa'] as const) {
    it(`${locale}: stands in the band under the score, and the result stays the feed's`, () => {
      const markup = page(centre([STOP]), locale);
      const header = markup.slice(markup.indexOf('<header'), markup.indexOf('</header>'));
      expect(header).toContain('data-testid="match-note"');
      expect(header.indexOf('data-testid="home-team"')).toBeLessThan(
        header.indexOf('data-testid="match-note"'),
      );
      // The same band without the note differs by the note alone.
      const plain = page(centre([]), locale);
      expect(plain).not.toContain('match-note');
      expect(
        markup.replace(/<div class="flex flex-col gap-1" data-testid="match-notes">.*?<\/div>/, ''),
      ).toBe(plain);
    });
  }
});
