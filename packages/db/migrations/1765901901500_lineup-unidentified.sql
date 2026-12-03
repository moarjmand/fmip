-- Up Migration

-- ---------------------------------------------------------------------------
-- A line-up place the feed names but nobody has identified yet (T-2015,
-- D-484, aud-2026-12-03-07).
--
-- `lineup` holds a person (rule 1), so a player the resolver cannot place
-- was skipped and the side showed ten starters with no word why. This keeps
-- the place: the provider's name for him, his role, shirt and position,
-- under the provider's id, and no person -- it is never a profile, a link or
-- a key. Each line-up answer rewrites the side's rows as it rewrites
-- `lineup` (the feed is the whole side, T-539): a player resolved since is
-- written to `lineup` and his row here goes. The match centre lists these
-- places beside the side, unlinked and marked "not yet identified".
--
-- A new table, written from the next line-up answer on: no backfill.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

CREATE TABLE lineup_unidentified (
  participant_id uuid NOT NULL REFERENCES fixture_participant (id) ON DELETE CASCADE,
  provider       text NOT NULL,
  external_id    text NOT NULL,
  name           text NOT NULL,
  role           text NOT NULL,
  shirt_number   smallint,
  position       text,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (participant_id, provider, external_id),
  CONSTRAINT lineup_unidentified_role_check CHECK (role IN ('starter', 'bench')),
  CONSTRAINT lineup_unidentified_shirt_range
    CHECK (shirt_number IS NULL OR shirt_number BETWEEN 1 AND 99),
  CONSTRAINT lineup_unidentified_position_check
    CHECK (position IS NULL OR position IN ('goalkeeper', 'defender', 'midfielder', 'forward')),
  CONSTRAINT lineup_unidentified_name_not_blank CHECK (btrim(name) <> '')
);

COMMENT ON TABLE lineup_unidentified IS
  'T-2015 (D-484): line-up places the feed names whose player is not yet identified; the provider''s name only, never a person.';

-- Down Migration

DROP TABLE lineup_unidentified;
