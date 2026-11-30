import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FIXTURE_NOTE_CAUSES,
  FIXTURE_NOTE_DURATION_MAX,
  FIXTURE_NOTE_KINDS,
  FIXTURE_NOTE_MINUTE_MAX,
  FIXTURE_NOTE_SOURCE_NAME_MAX,
  FIXTURE_NOTE_SOURCE_URL_MAX,
  isNoteSourceUrl,
} from './fixture-note';
import type { FixtureNote } from './fixture-note';
import type { MatchCentre } from './match-centre';

/**
 * The note's contract (T-1987, D-473) is the table's: the closed lists, the
 * ranges and the source's address are written twice, here for the API and
 * the page and in the migration's checks for the database, and this spec
 * holds the two to one another.
 */
const MIGRATIONS = join(__dirname, '..', '..', 'db', 'migrations');
const migration = readFileSync(
  join(
    MIGRATIONS,
    readdirSync(MIGRATIONS).find((name) => name.endsWith('_fixture-note.sql')) ?? 'missing',
  ),
  'utf8',
);

/** The quoted words of the check named `name`. */
const listed = (name: string): string[] => {
  const check = new RegExp(`CONSTRAINT ${name}\\s+CHECK \\(\\w+ IN \\(([^)]*)\\)\\)`).exec(
    migration,
  );
  expect(check, name).not.toBeNull();
  return [...check![1]!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
};

describe('the fixture note contract (T-1987)', () => {
  it('names the same closed kinds and causes as the table', () => {
    expect(listed('fixture_note_kind_known')).toEqual([...FIXTURE_NOTE_KINDS]);
    expect(listed('fixture_note_cause_known')).toEqual([...FIXTURE_NOTE_CAUSES]);
    // Small on purpose (the architect's lists): a cause the source does not
    // give is said as such, never guessed.
    expect(FIXTURE_NOTE_KINDS).toEqual(['play_stopped', 'venue_moved', 'behind_closed_doors']);
    expect(FIXTURE_NOTE_CAUSES).toContain('not_stated');
  });

  it('holds the same ranges and lengths as the table', () => {
    expect(migration).toContain(`minute BETWEEN 1 AND ${FIXTURE_NOTE_MINUTE_MAX}`);
    expect(migration).toContain(`duration_minutes BETWEEN 1 AND ${FIXTURE_NOTE_DURATION_MAX}`);
    expect(migration).toContain(`char_length(source_name) <= ${FIXTURE_NOTE_SOURCE_NAME_MAX}`);
    expect(migration).toContain(`char_length(source_url) <= ${FIXTURE_NOTE_SOURCE_URL_MAX}`);
    // Only a stop has a minute or a duration.
    expect(migration).toMatch(
      /kind = 'play_stopped' OR \(minute IS NULL AND duration_minutes IS NULL\)/,
    );
  });

  it('takes a source only at an https address with a named host', () => {
    for (const url of [
      'https://www.uefa.com/uefaeuropaleague/news/0299-1d2f/',
      'https://uefa.com',
      'https://www.espn.com/soccer/story?id=1#top',
      'https://news.example.co.uk:8443/a',
    ])
      expect(isNoteSourceUrl(url), url).toBe(true);
    for (const url of [
      'http://www.uefa.com/',
      'https://localhost/',
      'https://user:pass@uefa.com/',
      'https://uefa.com/a b',
      'javascript:alert(1)',
      'ftp://uefa.com/',
      'uefa.com',
      '',
      `https://uefa.com/${'a'.repeat(FIXTURE_NOTE_SOURCE_URL_MAX)}`,
    ])
      expect(isNoteSourceUrl(url), url).toBe(false);
  });

  it('accepts the same addresses as the table, by the same expression', () => {
    // The check's expression, case-insensitive (`~*`) as there.
    const check = /source_url ~\* '([^']+)'/.exec(migration)?.[1];
    expect(check).toBeDefined();
    const table = new RegExp(check!.replace('[^[:space:]]', '\\S'), 'i');
    for (const url of [
      'https://www.uefa.com/x',
      'https://user:pass@uefa.com/',
      'http://uefa.com/',
      'https://localhost/',
    ])
      expect(table.test(url), url).toBe(isNoteSourceUrl(url));
  });

  it('is carried by the match centre as a list of sourced notes', () => {
    const note: FixtureNote = {
      id: 'n1',
      kind: 'play_stopped',
      cause: 'crowd_trouble',
      minute: 26,
      duration_minutes: 30,
      source: { name: 'UEFA', url: 'https://www.uefa.com/' },
      noted_at: '2026-11-29T10:00:00.000Z',
      edited_at: null,
    };
    const notes: MatchCentre['notes'] = [note];
    expect(notes?.[0]?.source.url).toMatch(/^https:/);
  });
});
