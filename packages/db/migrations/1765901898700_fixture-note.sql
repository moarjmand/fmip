-- Up Migration

-- ---------------------------------------------------------------------------
-- An editor's sourced note on a match page (T-1987, D-473; the architect's
-- paper of 2026-11-29, part 2 option B, chosen by the maintainer).
--
-- Some facts about a match reach no feed we hold: UEFA moving a tie to
-- another country, play stopped for half an hour after crowd trouble, a
-- match played behind closed doors. An editor states such a fact with its
-- source, and the match page tells it in the reader's language.
--
-- There is no free text. `kind` and `cause` are closed lists (adding one is a
-- migration and catalogue keys), `minute` and `duration_minutes` are numbers,
-- and every sentence a reader sees is the catalogue's, filled with them. The
-- only words an editor types are the source's name ("UEFA"), shown as a name
-- beside its link, never as prose. A note without a source cannot be stored
-- (rule 3: never an unsourced claim).
--
-- A note is edited in place and withdrawn rather than deleted; each write,
-- edit and withdrawal has its `audit_log` row (`fixture_note.write`,
-- `fixture_note.edit`, `fixture_note.withdraw`; target `fixture`) with the
-- actor, the reason and the note before and after, in the same transaction
-- (rule 10). An edit keeps the note's kind: another kind of fact is another
-- note. A withdrawn note keeps its row and is never
-- shown. A new table: nothing to backfill.
-- ---------------------------------------------------------------------------
CREATE TABLE fixture_note (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fixture_id        uuid NOT NULL REFERENCES fixture (id) ON DELETE CASCADE,
  kind              text NOT NULL,
  cause             text NOT NULL,
  -- The minute play stopped and about how long it stayed stopped, as the
  -- linked source gives them; only a stop has them, and either may be absent.
  minute            smallint,
  duration_minutes  smallint,
  -- Who says so: a publisher's name as readers know it, and its page.
  source_name       text NOT NULL,
  source_url        text NOT NULL,
  created_by        uuid NOT NULL REFERENCES user_account (id) ON DELETE RESTRICT,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        uuid REFERENCES user_account (id) ON DELETE RESTRICT,
  updated_at        timestamptz,
  withdrawn_by      uuid REFERENCES user_account (id) ON DELETE RESTRICT,
  withdrawn_at      timestamptz,
  withdraw_reason   text,
  CONSTRAINT fixture_note_kind_known
    CHECK (kind IN ('play_stopped', 'venue_moved', 'behind_closed_doors')),
  CONSTRAINT fixture_note_cause_known
    CHECK (cause IN ('crowd_trouble', 'security', 'weather', 'floodlight_failure',
                     'medical_emergency', 'not_stated')),
  CONSTRAINT fixture_note_minute_range CHECK (minute IS NULL OR minute BETWEEN 1 AND 130),
  CONSTRAINT fixture_note_duration_range
    CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 1 AND 600),
  CONSTRAINT fixture_note_minutes_only_for_a_stop
    CHECK (kind = 'play_stopped' OR (minute IS NULL AND duration_minutes IS NULL)),
  CONSTRAINT fixture_note_source_name_given
    CHECK (btrim(source_name) <> '' AND char_length(source_name) <= 80),
  CONSTRAINT fixture_note_source_url_https
    CHECK (source_url ~* '^https://[a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]{1,5})?([/?#][^[:space:]]*)?$'
           AND char_length(source_url) <= 500),
  CONSTRAINT fixture_note_updated_is_whole CHECK ((updated_at IS NULL) = (updated_by IS NULL)),
  CONSTRAINT fixture_note_withdrawn_is_whole
    CHECK ((withdrawn_at IS NULL) = (withdrawn_by IS NULL)
           AND (withdrawn_at IS NULL) = (withdraw_reason IS NULL)),
  CONSTRAINT fixture_note_withdraw_reason_given
    CHECK (withdraw_reason IS NULL OR btrim(withdraw_reason) <> '')
);

-- The match page reads a match's notes in force, oldest first.
CREATE INDEX fixture_note_shown_idx ON fixture_note (fixture_id, created_at)
  WHERE withdrawn_at IS NULL;

COMMENT ON TABLE fixture_note IS
  'An editor''s sourced note on a match page from a closed list (T-1987, D-473): kind, cause, minute and duration, the source''s name and https link; edited and withdrawn with an audit_log row each.';

-- Down Migration

DROP TABLE fixture_note;
