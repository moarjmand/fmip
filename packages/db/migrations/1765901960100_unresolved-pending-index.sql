-- Up Migration

-- ---------------------------------------------------------------------------
-- The review queue's index follows how the queue is asked (T-2261).
--
-- `unresolved_entity_pending_idx` was ordered by `last_seen_at`, which the
-- feed moves every time it names an id nobody has mapped: 2,346,329 updates on
-- production by 2026-12-24, of which 26 could stay on their page, because an
-- indexed column changed. The index had grown to 33 MB for 1,228 pending rows
-- in a table of 52 MB, and no query orders by that column: every reader asks
-- for a provider's or a type's pending rows. Keyed by those, neither of which
-- ever changes on a row, moving `last_seen_at` seldom writes to an index: in a
-- rehearsal of 36,000 scattered updates 95% stayed on their page, against none,
-- and the index ended at 64 kB against 1.6 MB.
--
-- Both statements take moments: 134,407 rows, 1,228 of them in the index.
-- ---------------------------------------------------------------------------
SET LOCAL lock_timeout = '5s';

DROP INDEX unresolved_entity_pending_idx;
CREATE INDEX unresolved_entity_pending_idx
  ON unresolved_entity (provider, entity_type) WHERE status = 'pending';

-- Down Migration

SET LOCAL lock_timeout = '5s';
DROP INDEX unresolved_entity_pending_idx;
CREATE INDEX unresolved_entity_pending_idx
  ON unresolved_entity (last_seen_at DESC) WHERE status = 'pending';
