// ---------------------------------------------------------------------------
// An editor's sourced note on a match page (T-1987, D-473): a fact about the
// match that no feed we hold reports -- play stopped, the ground moved, no
// spectators admitted -- stated by an editor with its source, from closed
// lists. The match page words it from the catalogue in the reader's language;
// nothing an editor types is shown as prose, only the source's name beside
// its link. A note never changes the result or the status and never says a
// match is live; it is not the model's forecast, the founder's analysis or the
// community's picks (rule 6).
// ---------------------------------------------------------------------------

/** What happened. Closed: a new kind is a migration and catalogue sentences. */
export const FIXTURE_NOTE_KINDS = ['play_stopped', 'venue_moved', 'behind_closed_doors'] as const;
export type FixtureNoteKind = (typeof FIXTURE_NOTE_KINDS)[number];

/**
 * Why, as the linked source gives it. `not_stated` when it gives none: the
 * page then says the source gives no reason, and never guesses one (rule 3).
 */
export const FIXTURE_NOTE_CAUSES = [
  'crowd_trouble',
  'security',
  'weather',
  'floodlight_failure',
  'medical_emergency',
  'not_stated',
] as const;
export type FixtureNoteCause = (typeof FIXTURE_NOTE_CAUSES)[number];

/** The minute a stop began: 1 to 130 (extra time and its added minutes). */
export const FIXTURE_NOTE_MINUTE_MAX = 130;
/** About how long play stayed stopped, in minutes: 1 to 600. */
export const FIXTURE_NOTE_DURATION_MAX = 600;
/** The source's name as readers know it ("UEFA"), at most this long. */
export const FIXTURE_NOTE_SOURCE_NAME_MAX = 80;
/** The source's page, an `https` address at most this long. */
export const FIXTURE_NOTE_SOURCE_URL_MAX = 500;
/** The most notes in force a match carries: past this, an editor withdraws one first. */
export const FIXTURE_NOTE_LIMIT = 4;

/** One note as the match centre carries it (`MatchCentre.notes`). Public. */
export interface FixtureNote {
  id: string;
  kind: FixtureNoteKind;
  cause: FixtureNoteCause;
  /** Only a `play_stopped` note has a minute or a duration; either may be null. */
  minute: number | null;
  duration_minutes: number | null;
  source: { name: string; url: string };
  /** When the note was written, and last edited (null if never). */
  noted_at: string;
  edited_at: string | null;
}

/**
 * `POST /admin/fixtures/:id/notes` (a new note) and
 * `PUT /admin/fixtures/:id/notes/:noteId` (the same note, edited; every field
 * is given again, and `kind` as it was: another kind of fact is another note,
 * written after this one is withdrawn). Editors and administrators; `reason`
 * is audited with the note before and after (rule 10).
 */
export interface FixtureNoteRequest {
  kind: FixtureNoteKind;
  cause: FixtureNoteCause;
  minute?: number | null;
  duration_minutes?: number | null;
  source_name: string;
  source_url: string;
  reason: string;
}

/** `POST /admin/fixtures/:id/notes/:noteId/withdraw`: the reason is audited. */
export interface FixtureNoteWithdrawRequest {
  reason: string;
}

/** `POST /admin/fixtures/:id/notes`'s answer (201). */
export interface FixtureNoteCreated {
  id: string;
}

/** One note as the editors' list shows it, in force or withdrawn. */
export interface FixtureNoteRecord extends FixtureNote {
  fixture_id: string;
  home: string;
  away: string;
  kickoff_at: string;
  noted_by: string;
  edited_by: string | null;
  withdrawn_by: string | null;
  withdraw_reason: string | null;
  withdrawn_at: string | null;
  state: 'shown' | 'withdrawn';
}

/**
 * `GET /admin/fixture-notes?state=shown|withdrawn&limit=`: the notes in force
 * (the default) or the withdrawn ones, newest first. Apart, so withdrawn
 * notes never push one still shown out of the list. Editors and administrators.
 */
export interface FixtureNoteListResponse {
  generated_at: string;
  state: 'shown' | 'withdrawn';
  /** True when more notes of this state exist than the list carries. */
  more: boolean;
  notes: FixtureNoteRecord[];
}

/**
 * An `https` address whose host is a dotted name (no credentials, no spaces),
 * an optional port, then anything. The table's check
 * (`fixture_note_source_url_https`) is the same expression.
 */
const SOURCE_URL = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]{1,5})?([/?#]\S*)?$/i;

/**
 * Whether `url` may be a note's source: `SOURCE_URL`, within
 * `FIXTURE_NOTE_SOURCE_URL_MAX`. The API refuses anything else.
 */
export function isNoteSourceUrl(url: string): boolean {
  return url.length <= FIXTURE_NOTE_SOURCE_URL_MAX && SOURCE_URL.test(url);
}
