import type { FixtureNoteRecord } from '@fmip/contracts';
import { FIXTURE_NOTE_CAUSES, FIXTURE_NOTE_KINDS } from '@fmip/contracts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MatchNotesAdmin } from './match-notes-admin';

vi.mock('@/lib/match-note-actions', () => ({
  writeMatchNoteAction: async () => ({ ok: true }),
  editMatchNoteAction: async () => ({ ok: true }),
  withdrawMatchNoteAction: async () => ({ ok: true }),
}));

/** The console's match notes (T-1987, D-473): the closed lists, the source, a reason for every write. */
const HERE = __dirname;
const ACTIONS = readFileSync(join(HERE, '..', 'lib', 'match-note-actions.ts'), 'utf8');
const ADMIN = readFileSync(join(HERE, '..', 'app', '[locale]', 'admin', 'page.tsx'), 'utf8');
const PAGE = readFileSync(
  join(HERE, '..', 'app', '[locale]', 'admin', 'match-notes', 'page.tsx'),
  'utf8',
);

const NOTE: FixtureNoteRecord = {
  id: '6b0e3f5e-1111-4000-8000-000000000001',
  fixture_id: 'e80ce516-1523-4930-835c-9c64e5eac500',
  home: 'Beşiktaş',
  away: "Hapoel Be'er Sheva",
  kickoff_at: '2026-11-26T17:45:00.000Z',
  kind: 'play_stopped',
  cause: 'crowd_trouble',
  minute: 26,
  duration_minutes: 30,
  source: { name: 'UEFA', url: 'https://www.uefa.com/uefaeuropaleague/' },
  noted_at: '2026-11-29T10:00:00.000Z',
  edited_at: null,
  noted_by: 'editor_one',
  edited_by: null,
  withdrawn_by: null,
  withdraw_reason: null,
  withdrawn_at: null,
  state: 'shown',
};

const draw = (
  notes: FixtureNoteRecord[],
  { reachable = true, showing = 'shown', more = false } = {} as {
    reachable?: boolean;
    showing?: 'shown' | 'withdrawn';
    more?: boolean;
  },
) =>
  renderToStaticMarkup(
    <MatchNotesAdmin
      locale="en"
      showing={showing}
      notes={notes}
      more={more}
      reachable={reachable}
    />,
  );

describe('the match notes page (T-1987)', () => {
  it('offers every kind and cause of the closed lists, and nothing else', () => {
    const html = draw([]);
    const kind = html.slice(
      html.indexOf('name="kind"'),
      html.indexOf('</select>', html.indexOf('name="kind"')),
    );
    const cause = html.slice(
      html.indexOf('name="cause"'),
      html.indexOf('</select>', html.indexOf('name="cause"')),
    );
    expect([...kind.matchAll(/value="([a-z_]+)"/g)].map((m) => m[1])).toEqual([
      ...FIXTURE_NOTE_KINDS,
    ]);
    expect([...cause.matchAll(/value="([a-z_]+)"/g)].map((m) => m[1])).toEqual([
      ...FIXTURE_NOTE_CAUSES,
    ]);
    expect(html).toContain('No match carries a note.');
  });

  it('asks for the source and a reason on every write', () => {
    const html = draw([NOTE]);
    for (const field of ['source_name', 'source_url', 'reason'])
      expect(html).toMatch(new RegExp(`name="${field}"[^>]*required|required[^>]*name="${field}"`));
    expect(html).toContain('pattern="https://.*"');
    expect(ACTIONS).toContain("reason === ''");
    expect(ACTIONS).toContain('/notes`');
    expect(ACTIONS).toContain("'PUT'");
    expect(ACTIONS).toContain('/withdraw`');
  });

  it('lists a note shown now with its source, an edit form filled with it, and a withdrawal', () => {
    const html = draw([NOTE]);
    expect(html).toContain('Play was stopped (at 26′, about 30 min); crowd trouble.');
    expect(html).toContain('href="https://www.uefa.com/uefaeuropaleague/"');
    expect(html).toContain(`data-testid="match-note-edit-${NOTE.id}"`);
    expect(html).toContain(`data-testid="match-note-withdraw-${NOTE.id}"`);
    expect(html).toContain('value="UEFA"');
    expect(html).toContain('href="/en/match/e80ce516-1523-4930-835c-9c64e5eac500"');
    expect(html).toContain('href="/en/admin/match-notes?withdrawn=1"');
    expect(html).not.toContain('data-testid="match-notes-more"');
  });

  it('edits a note without changing what kind of fact it is', () => {
    const html = draw([NOTE]);
    const edit = html.slice(html.indexOf('<details'), html.indexOf('</details>'));
    // Only the new note's form chooses a kind; the edit sends the note's own.
    expect(html.match(/<select[^>]*name="kind"/g)).toHaveLength(1);
    expect(edit).not.toMatch(/<select[^>]*name="kind"/);
    expect(edit).toMatch(/<input type="hidden" name="kind" value="play_stopped"\/>/);
    expect(edit).toContain('withdraw this note and write a new one');
  });

  it('lists the withdrawn notes apart, with who withdrew them and why, without forms', () => {
    const html = draw(
      [
        {
          ...NOTE,
          state: 'withdrawn',
          withdrawn_by: 'editor_two',
          withdraw_reason: 'Wrong match',
          withdrawn_at: '2026-11-29T11:00:00.000Z',
        },
      ],
      { showing: 'withdrawn' },
    );
    expect(html).toContain('data-testid="match-notes-withdrawn"');
    expect(html).not.toContain('data-testid="match-notes-shown"');
    expect(html).toContain('withdrawn by editor_two: Wrong match');
    expect(html).not.toContain(`match-note-withdraw-${NOTE.id}`);
    expect(html).toContain('href="/en/admin/match-notes"');
  });

  it('says when a list is cut at the limit, or cannot be read; and is linked from the console', () => {
    expect(draw([NOTE], { more: true })).toContain('data-testid="match-notes-more"');
    expect(draw([], { reachable: false })).toContain('data-testid="match-notes-unreachable"');
    expect(ADMIN).toContain('/admin/match-notes');
    expect(PAGE).toContain("withdrawn === '1'");
  });
});
