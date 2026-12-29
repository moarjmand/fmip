-- Up Migration

-- ---------------------------------------------------------------------------
-- A member's own order of the competitions they follow (T-2423, D-653).
--
-- The matches page lists leagues in the order the product states for a
-- language (`competition_display_order`), a follow lifting its league above the
-- rest. Among the ones a member follows it could not say which comes first.
-- `place` is that: 1 is the first. Null, as every row here starts, keeps the
-- stated order. No backfill: no member has said anything yet.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

ALTER TABLE followed_entity
  ADD COLUMN place smallint,
  ADD CONSTRAINT followed_entity_place_check CHECK (
    place IS NULL OR (entity_type = 'competition' AND place BETWEEN 1 AND 200)
  );

-- Two leagues of one member are never in one place.
CREATE UNIQUE INDEX followed_entity_place_idx ON followed_entity (user_id, place)
  WHERE place IS NOT NULL;

COMMENT ON COLUMN followed_entity.place IS
  'Where the member put this competition in their own order of the matches page, 1 first; null for one they have not placed (T-2423, D-653). A competition only.';

-- Down Migration

ALTER TABLE followed_entity
  DROP CONSTRAINT followed_entity_place_check,
  DROP COLUMN place;
