-- Up Migration

-- ---------------------------------------------------------------------------
-- A pick set aside because its match was turned round (T-2392, D-645).
--
-- `fixture-turn.mjs` swaps a match's home and away when the competition itself
-- says the stored sides are wrong. A robot's pick was made on the old sides,
-- so the command writes it a void settlement with this reason. The other four
-- reasons end when the match is played after all; this one never does: the
-- pick is of a match that was not played that way round.
--
-- `settlement` stays immutable, and no row is changed. The constraint is
-- checked again over the rows there are, which hold none but the four.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

-- migration-check: allow big-table: settlement holds 11 rows on production; reading them all took 1.3 ms (2026-12-28), T-2392
ALTER TABLE settlement
  DROP CONSTRAINT settlement_void_reason_check,
  ADD CONSTRAINT settlement_void_reason_check CHECK (
    void_reason IS NULL
    OR void_reason IN ('postponed', 'abandoned', 'cancelled', 'awarded', 'sides_turned')
  );

COMMENT ON COLUMN settlement.void_reason IS
  'Why the pick has no result. sides_turned (T-2392, D-645) is for good: the match''s sides were turned round after it was made, and no later result judges it.';

-- Down Migration

-- Refuses, rather than deleting anything, while a pick is void for this
-- reason: the row is history (rule 8).
SET LOCAL lock_timeout = '5s';

COMMENT ON COLUMN settlement.void_reason IS NULL;

ALTER TABLE settlement
  DROP CONSTRAINT settlement_void_reason_check,
  ADD CONSTRAINT settlement_void_reason_check CHECK (
    void_reason IS NULL
    OR void_reason IN ('postponed', 'abandoned', 'cancelled', 'awarded')
  );
