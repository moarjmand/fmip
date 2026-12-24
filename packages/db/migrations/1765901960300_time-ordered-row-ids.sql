-- Up Migration

-- ---------------------------------------------------------------------------
-- New rows of the five tables the feeds fill get ids that rise with time
-- (T-2261, D-560).
--
-- A random id lands on a random page of the primary key, so every row written
-- after a checkpoint logs one more full page and reads one more page from the
-- disk. `fixture_player_stat` alone (21.3 million rows, a primary key of 847
-- MB against 512 MB of shared buffers) wrote 3.3 GB of the 7.8 GB of
-- write-ahead log of 2026-12-18 to 24, at a full page a row. `uuidv7()` puts
-- new ids side by side at the end of the index: the same 20,000 rows into a
-- copy of its shape logged 13 MB against 50 MB.
--
-- Only the default changes: no row is rewritten and an id stays a `uuid`. An
-- `incident` id is public (the match centre returns it) and now tells when the
-- event was written, which is no secret; none of the five is a member's.
-- ---------------------------------------------------------------------------
SET LOCAL lock_timeout = '5s';

ALTER TABLE fixture_player_stat ALTER COLUMN id SET DEFAULT uuidv7();
ALTER TABLE fixture_stat ALTER COLUMN id SET DEFAULT uuidv7();
ALTER TABLE lineup ALTER COLUMN id SET DEFAULT uuidv7();
ALTER TABLE incident ALTER COLUMN id SET DEFAULT uuidv7();
ALTER TABLE ingest_run ALTER COLUMN id SET DEFAULT uuidv7();

-- Down Migration

SET LOCAL lock_timeout = '5s';
ALTER TABLE ingest_run ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE incident ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE lineup ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE fixture_stat ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE fixture_player_stat ALTER COLUMN id SET DEFAULT gen_random_uuid();
