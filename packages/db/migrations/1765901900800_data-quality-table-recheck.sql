-- Up Migration

-- ---------------------------------------------------------------------------
-- When the standings job last compared a past season's table again (T-2012,
-- D-482, review rev-2026-12-03 minor 2).
--
-- After each scheduled standings run, one past season whose open
-- `table_disagrees` findings no comparison has seen for a day is compared
-- again. The season asked longest ago (never first) goes next, and one asked
-- within a day waits, so a season the provider has no table for -- whose
-- findings no answer moves -- cannot keep the others from their turn, and a
-- restart does not ask anything twice. One row per season, overwritten on
-- each ask; nothing else reads it. A new table, no backfill.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

CREATE TABLE data_quality_table_recheck (
  season_id uuid PRIMARY KEY REFERENCES season (id) ON DELETE CASCADE,
  asked_at  timestamptz NOT NULL
);

COMMENT ON TABLE data_quality_table_recheck IS
  'T-2012 (D-482): when the standings job last compared each past season''s table again for its open table_disagrees findings.';

-- Down Migration

DROP TABLE data_quality_table_recheck;
