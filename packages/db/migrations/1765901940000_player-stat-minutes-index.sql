-- Up Migration

-- migration-check: allow big-table: fixture_player_stat holds 21.0M rows (5.1 GB) on production, 1.76M of them minutes; the build's scan and sort read on production in 5.5 s (2026-12-16), so writers wait about 10 s, T-2178

-- ---------------------------------------------------------------------------
-- The minutes each player was on the pitch, readable from a small index alone
-- (T-2178, finding ops-2026-12-12-01). Three readers look up one row of
-- metric 'minutes' per player and side: the power index's ratings
-- (`power-index-store.ts`, minutes >= 20), the player and leader boards'
-- minutes (`player-store.ts`, `WITH starts`) and the key players' count
-- (`key-players-store.ts`). Through the unique (participant_id, person_id,
-- metric) index each lookup reads a random page of the 5 GB heap; the
-- ratings query instead ran a parallel full scan of all 21M rows, 3.5 s a
-- call (EXPLAIN ANALYZE on production, 2026-12-16). This partial index holds
-- the 1.76M minutes rows with their value (about 75 MB), so the planner
-- reads it alone, per participant, and it stays in the cache.
--
-- Built plainly, not CONCURRENTLY: node-pg-migrate runs every pending
-- migration in one transaction (docs/09-deploy.md section 6). The build
-- holds off writes to fixture_player_stat for its length (the marker above).
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

CREATE INDEX fixture_player_stat_minutes
  ON fixture_player_stat (participant_id, person_id) INCLUDE (value)
  WHERE metric = 'minutes';

-- Down Migration

SET LOCAL lock_timeout = '5s';

DROP INDEX fixture_player_stat_minutes;
