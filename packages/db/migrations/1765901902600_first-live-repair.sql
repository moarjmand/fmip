-- Up Migration

-- ---------------------------------------------------------------------------
-- Repair of the one stamp of migration 1765901902400 (T-2040, D-493,
-- sec-2026-12-06-05: a wrong stamp is repaired only by a migration).
--
-- 1765901902400 stamped a match put back on the calendar with no period rows
-- at the earlier of its kick-off and now: the run's own time. Its corrected
-- form (commit 9e49ad04, which first used the first current or half-time
-- score) never reached main. On production that was Rayo Vallecano v Athletic
-- (in play 2026-10-10 12:03) and Botswana v Tunisia (half-time score stored
-- 2026-11-10 04:07), both stamped 2026-12-07 16:06:08 UTC. Settlement cuts at
-- first_live_at, so the stamp must be when the match was first in play.
--
-- Rows touched: exactly those whose first_live_at equals the run time of
-- 1765901902400 (node-pg-migrate records run_on in the same transaction, so
-- now() there and run_on are the same instant). Each is set to its first
-- period's start, else its first current or half-time score's time, and only
-- ever moved earlier (LEAST), so the lock never opens. Rows the trigger
-- stamped later are not touched.
--
-- The trigger fixture_first_live_stamp is the column's only writer and keeps
-- an existing stamp, so it is disabled for this one UPDATE only, inside this
-- migration's transaction.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

ALTER TABLE fixture DISABLE TRIGGER fixture_first_live_stamp;

UPDATE fixture f
   SET first_live_at = LEAST(f.first_live_at, COALESCE(
         (SELECT min(p.started_at) FROM fixture_period p WHERE p.fixture_id = f.id),
         (SELECT min(s.created_at) FROM fixture_score s
           WHERE s.fixture_id = f.id AND s.kind IN ('current', 'half_time')),
         f.first_live_at))
 WHERE f.first_live_at = (SELECT m.run_on FROM schema_migration m
                           WHERE m.name = '1765901902400_prediction-lock-by-state');

ALTER TABLE fixture ENABLE TRIGGER fixture_first_live_stamp;

-- Down Migration

-- A repair of data: the earlier stamps are the correct ones and the run time
-- they replaced is not kept, so there is nothing to put back.
SELECT 1;
