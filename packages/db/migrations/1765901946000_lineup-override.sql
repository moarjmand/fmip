-- Up Migration

-- ---------------------------------------------------------------------------
-- A line-up place corrected by an editor (T-2189, D-533).
--
-- API-Football sometimes files a player in a side's line-up under another
-- player's id (Al-Wahda's no. 68 under Al-Wasl's goalkeeper's id), or leaves
-- a player out. Our mapping is right: the id names the right person on his
-- own club. A rule here says what the id means on one side: in one match
-- (`participant_id`, the club in that match, kept when a match is turned
-- round, D-531) or in every match of one club in one season (`team_id` +
-- `season_id`). Ingestion applies the active rules before it looks an id up
-- (`apps/api/src/modules/ingestion/internal/lineup-override.ts`), so the next
-- ask keeps the correction instead of writing the feed's person back.
--
-- - `person`: the id on that side is `person_id`.
-- - `drop`: the id on that side is nobody; the place is not written.
-- - `add` (match scope only): `person_id` was in the line-up and the feed
--   left him out; kept with the role, shirt and position given here.
--
-- A match rule wins over a club-season rule. The rule's person is read
-- through `person_merged_into` (D-446), so a person merge needs no change.
-- The provider id lives here beside `provider_mapping` and never reaches the
-- API or a contract (rule 2).
--
-- Rules are never deleted and never rewritten; one is released once, with
-- who, when and why (the trigger below). They go only with their match,
-- club or season (the cascades), which production never deletes. Written
-- only by `packages/db/scripts/lineup-fix.mjs`, which writes the audit rows.
--
-- Two records beside them make a release exact (D-533 point 4):
-- `lineup_override_moved`, each row the command moved when it set the rule
-- (re-pointed, removed or inserted, with the row as it was), and
-- `lineup_override_applied`, each side on which ingestion has placed or
-- dropped an id by the rule. Releasing a rule moves those back. Both are
-- written once and never changed. Ingestion and the command hold the
-- per-fixture advisory lock `lineup_write` while they read the rules and
-- write a line-up, its incidents or its statistics.
--
-- Additive: a new table. The foreign keys to existing tables take a brief
-- lock on each, waited for at most 5 s (`docs/09-deploy.md` section 6).
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

CREATE TABLE lineup_override (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider       text NOT NULL,
  kind           text NOT NULL,
  participant_id uuid REFERENCES fixture_participant (id) ON DELETE CASCADE,
  team_id        uuid REFERENCES team (id) ON DELETE CASCADE,
  season_id      uuid REFERENCES season (id) ON DELETE CASCADE,
  external_id    text,
  person_id      uuid REFERENCES person (id) ON DELETE RESTRICT,
  role           text,
  shirt_number   smallint,
  position       text,
  reason         text NOT NULL,
  created_by     uuid NOT NULL REFERENCES user_account (id) ON DELETE RESTRICT,
  created_at     timestamptz NOT NULL DEFAULT now(),
  released_at    timestamptz,
  released_by    uuid REFERENCES user_account (id) ON DELETE RESTRICT,
  release_reason text,
  CONSTRAINT lineup_override_provider_check
    CHECK (provider IN ('api_football', 'football_data_org', 'highlightly')),
  CONSTRAINT lineup_override_kind_check CHECK (kind IN ('person', 'drop', 'add')),
  -- Exactly one scope: a match, or a club in a season (never `add`).
  CONSTRAINT lineup_override_one_scope CHECK (
    (participant_id IS NOT NULL AND team_id IS NULL AND season_id IS NULL)
    OR (participant_id IS NULL AND team_id IS NOT NULL AND season_id IS NOT NULL
        AND kind IN ('person', 'drop'))
  ),
  CONSTRAINT lineup_override_external_id_check CHECK (
    (kind IN ('person', 'drop')) = (external_id IS NOT NULL)
    AND (external_id IS NULL OR btrim(external_id) <> '')
  ),
  CONSTRAINT lineup_override_person_check CHECK ((kind IN ('person', 'add')) = (person_id IS NOT NULL)),
  -- A place's role, shirt and position belong to an `add` only, under
  -- `lineup`'s own checks.
  CONSTRAINT lineup_override_add_place_check CHECK (
    CASE WHEN kind = 'add' THEN role IS NOT NULL
         ELSE role IS NULL AND shirt_number IS NULL AND position IS NULL END
  ),
  CONSTRAINT lineup_override_role_check CHECK (role IS NULL OR role IN ('starter', 'bench')),
  CONSTRAINT lineup_override_shirt_range
    CHECK (shirt_number IS NULL OR shirt_number BETWEEN 1 AND 99),
  CONSTRAINT lineup_override_position_check
    CHECK (position IS NULL OR position IN ('goalkeeper', 'defender', 'midfielder', 'forward')),
  CONSTRAINT lineup_override_reason_not_blank CHECK (btrim(reason) <> ''),
  -- Released all at once: when, by whom and why.
  CONSTRAINT lineup_override_release_whole CHECK (
    (released_at IS NULL) = (released_by IS NULL)
    AND (released_at IS NULL) = (release_reason IS NULL)
    AND (release_reason IS NULL OR btrim(release_reason) <> '')
  )
);

COMMENT ON TABLE lineup_override IS
  'T-2189, D-533: what a provider id means on one side, per match (participant_id) or per club-season (team_id, season_id): person, drop or add. Applied by ingestion before lookup; written by lineup-fix.mjs; never deleted, released once.';

-- One active rule per id on a side of a match, and per id for a club-season;
-- one active `add` per person on a side.
CREATE UNIQUE INDEX lineup_override_match_id_active
  ON lineup_override (participant_id, provider, external_id)
  WHERE released_at IS NULL AND participant_id IS NOT NULL AND external_id IS NOT NULL;
CREATE UNIQUE INDEX lineup_override_club_id_active
  ON lineup_override (team_id, season_id, provider, external_id)
  WHERE released_at IS NULL AND team_id IS NOT NULL;
CREATE UNIQUE INDEX lineup_override_add_active
  ON lineup_override (participant_id, person_id)
  WHERE released_at IS NULL AND kind = 'add';

-- The foreign keys' own lookups (a cascade, ingestion's loader).
CREATE INDEX lineup_override_participant_idx ON lineup_override (participant_id)
  WHERE participant_id IS NOT NULL;
CREATE INDEX lineup_override_team_season_idx ON lineup_override (team_id, season_id)
  WHERE team_id IS NOT NULL;
CREATE INDEX lineup_override_season_idx ON lineup_override (season_id)
  WHERE season_id IS NOT NULL;
CREATE INDEX lineup_override_person_idx ON lineup_override (person_id)
  WHERE person_id IS NOT NULL;

-- Never rewritten: the only change is the release, once. Never deleted but
-- with its match, club or season (the cascade runs after the parent row is
-- gone, so the parent's absence is what lets it through).
CREATE FUNCTION lineup_override_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (OLD.participant_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM fixture_participant WHERE id = OLD.participant_id))
       OR (OLD.team_id IS NOT NULL
          AND (NOT EXISTS (SELECT 1 FROM team WHERE id = OLD.team_id)
               OR NOT EXISTS (SELECT 1 FROM season WHERE id = OLD.season_id))) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'a line-up override is never deleted; release it (lineup-fix.mjs --release)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.released_at IS NOT NULL
     OR NEW.released_at IS NULL
     OR (NEW.id, NEW.provider, NEW.kind, NEW.participant_id, NEW.team_id, NEW.season_id,
         NEW.external_id, NEW.person_id, NEW.role, NEW.shirt_number, NEW.position,
         NEW.reason, NEW.created_by, NEW.created_at)
        IS DISTINCT FROM
        (OLD.id, OLD.provider, OLD.kind, OLD.participant_id, OLD.team_id, OLD.season_id,
         OLD.external_id, OLD.person_id, OLD.role, OLD.shirt_number, OLD.position,
         OLD.reason, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'a line-up override is never rewritten; only released, once'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER lineup_override_fixed
  BEFORE UPDATE OR DELETE ON lineup_override
  FOR EACH ROW EXECUTE FUNCTION lineup_override_guard();
CREATE TRIGGER lineup_override_no_truncate
  BEFORE TRUNCATE ON lineup_override
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

-- What the command moved when it set a rule: the row as it was before
-- (`removed`: the whole row; `repointed`: its key, column and the two
-- persons; `inserted`: its key). Read by `lineup-fix.mjs --release`.
CREATE TABLE lineup_override_moved (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  override_id uuid NOT NULL REFERENCES lineup_override (id) ON DELETE CASCADE,
  table_name  text NOT NULL,
  action      text NOT NULL,
  row         jsonb NOT NULL,
  CONSTRAINT lineup_override_moved_table_check CHECK (table_name IN (
    'lineup', 'fixture_player_stat', 'incident', 'team_squad_member', 'lineup_unidentified')),
  CONSTRAINT lineup_override_moved_action_check
    CHECK (action IN ('repointed', 'removed', 'inserted')),
  CONSTRAINT lineup_override_moved_row_object CHECK (jsonb_typeof(row) = 'object')
);

CREATE INDEX lineup_override_moved_override_idx ON lineup_override_moved (override_id, id);

COMMENT ON TABLE lineup_override_moved IS
  'T-2189, D-533: each row lineup-fix.mjs moved when it set a line-up rule, as it was; a release moves them back. Written once.';

-- Each side on which ingestion has applied a rule (placed its person, or
-- dropped its id): a release also hands those sides back.
CREATE TABLE lineup_override_applied (
  override_id     uuid NOT NULL REFERENCES lineup_override (id) ON DELETE CASCADE,
  participant_id  uuid NOT NULL REFERENCES fixture_participant (id) ON DELETE CASCADE,
  first_applied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (override_id, participant_id)
);

CREATE INDEX lineup_override_applied_participant_idx ON lineup_override_applied (participant_id);

COMMENT ON TABLE lineup_override_applied IS
  'T-2189, D-533: the sides on which ingestion applied a line-up rule, written once per side; read by lineup-fix.mjs --release.';

-- Written once: no update; a delete only with its rule or side.
CREATE FUNCTION lineup_override_record_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE'
     AND (NOT EXISTS (SELECT 1 FROM lineup_override WHERE id = OLD.override_id)
          OR (TG_TABLE_NAME = 'lineup_override_applied'
              AND NOT EXISTS (SELECT 1 FROM fixture_participant WHERE id = (to_jsonb(OLD) ->> 'participant_id')::uuid))) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% rows are written once and never changed', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER lineup_override_moved_fixed
  BEFORE UPDATE OR DELETE ON lineup_override_moved
  FOR EACH ROW EXECUTE FUNCTION lineup_override_record_guard();
CREATE TRIGGER lineup_override_moved_no_truncate
  BEFORE TRUNCATE ON lineup_override_moved
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER lineup_override_applied_fixed
  BEFORE UPDATE OR DELETE ON lineup_override_applied
  FOR EACH ROW EXECUTE FUNCTION lineup_override_record_guard();
CREATE TRIGGER lineup_override_applied_no_truncate
  BEFORE TRUNCATE ON lineup_override_applied
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

-- Down Migration

SET LOCAL lock_timeout = '5s';

DROP TABLE IF EXISTS lineup_override_applied;
DROP TABLE IF EXISTS lineup_override_moved;
DROP TABLE IF EXISTS lineup_override;
DROP FUNCTION IF EXISTS lineup_override_record_guard();
DROP FUNCTION IF EXISTS lineup_override_guard();
