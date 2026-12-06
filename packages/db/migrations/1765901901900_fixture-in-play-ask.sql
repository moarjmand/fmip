-- Up Migration

-- ---------------------------------------------------------------------------
-- A match held in play long after its kick-off is still asked about (T-2022,
-- D-491, aud-2026-12-05-01, aud-2026-12-06-02).
--
-- The live job asked only about matches that kicked off in its window (30
-- minutes ahead, 210 behind). Rayo Vallecano v Athletic Club, stopped at 25'
-- on 2026-10-10, stayed `live` for two months with nothing asking about it
-- but the daily season poll, and would not have been followed when it goes
-- on (2026-12-09). The live job now also asks about every match of the
-- polled competitions held `live` or `suspended` whatever its kick-off, with
-- a back-off; this row is that back-off's memory, and the time the provider
-- last answered about the match, which the pages show as "last checked"
-- instead of the row's last change.
--
-- `first_asked_at`: when this run of asks began (the back-off's clock; set
--   again when the provider reports the match in play, so a second stop
--   starts from fifteen minutes again).
-- `asked_at`: the newest ask; `asks` how many since `first_asked_at`.
-- `answered_at`: when the provider last answered about the match (its live
--   list carrying it, or its own fixture by id); null until it has.
-- `answered_status`: our status from that answer; `answered_by` which ask
--   gave it: `list` (the live list carried it) or `fixture` (asked by id).
--   `live` by `list` is "back in play": asked every minute again.
--
-- Written by the live job only. A new table, filled from the first ask: no
-- backfill. A match that ends keeps its row (it is never read again: the job
-- reads only matches held in play).
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

CREATE TABLE fixture_in_play_ask (
  fixture_id      uuid PRIMARY KEY REFERENCES fixture (id) ON DELETE CASCADE,
  provider        text NOT NULL,
  first_asked_at  timestamptz NOT NULL,
  asked_at        timestamptz NOT NULL,
  asks            integer NOT NULL DEFAULT 1,
  answered_at     timestamptz,
  answered_status text,
  answered_by     text,
  CONSTRAINT fixture_in_play_ask_asks_positive CHECK (asks >= 1),
  CONSTRAINT fixture_in_play_ask_order CHECK (asked_at >= first_asked_at),
  CONSTRAINT fixture_in_play_ask_answer_complete
    CHECK ((answered_at IS NULL) = (answered_status IS NULL)
           AND (answered_at IS NULL) = (answered_by IS NULL)),
  CONSTRAINT fixture_in_play_ask_answered_by_check
    CHECK (answered_by IS NULL OR answered_by IN ('list', 'fixture'))
);

COMMENT ON TABLE fixture_in_play_ask IS
  'T-2022 (D-491): the live job''s asks about a match held live or suspended past its window, with back-off, and the provider''s last answer.';

-- A suspended match keeps the minute it stopped at, where the provider gives
-- one (API-Football's `INT` and `SUSP` now map to `suspended`, not `live`):
-- the minute was allowed only while live. Widened, so every stored row
-- already holds. The drop and the add hold an ACCESS EXCLUSIVE lock on
-- `fixture` until this migration commits, so the validating scan runs under
-- it too (NOT VALID buys nothing here); the table is small and
-- `lock_timeout` above makes a busy table fail the deploy rather than wait.
ALTER TABLE fixture DROP CONSTRAINT fixture_minute_only_when_live;
ALTER TABLE fixture ADD CONSTRAINT fixture_minute_only_when_in_play
  CHECK (minute IS NULL OR status IN ('live', 'suspended')) NOT VALID;
ALTER TABLE fixture VALIDATE CONSTRAINT fixture_minute_only_when_in_play;

-- Down Migration

UPDATE fixture SET minute = NULL WHERE status = 'suspended' AND minute IS NOT NULL;
ALTER TABLE fixture DROP CONSTRAINT IF EXISTS fixture_minute_only_when_in_play;
ALTER TABLE fixture DROP CONSTRAINT IF EXISTS fixture_minute_only_when_live;
ALTER TABLE fixture ADD CONSTRAINT fixture_minute_only_when_live
  CHECK (minute IS NULL OR status = 'live');
DROP TABLE IF EXISTS fixture_in_play_ask;
