-- Up Migration

-- ---------------------------------------------------------------------------
-- A moderator's decision removes one named item (T-2078, the business
-- adviser's biz-2026-12-10-01).
--
-- Until now a `content_removed` decision about a member named no item: a
-- moderator could warn or restrict a member but could not take down one chat
-- or group message, or one match-panel post. The tombstones already exist
-- (`message` since T-220, `panel_post` since T-251, both with
-- `removed_kind = 'moderator'`); what was missing is the decision that writes
-- one and says which.
--
-- **On the decision, not in a side table.** The decision is the thing a member
-- appeals (T-1973, T-2060), so the item it removed belongs on it: one row says
-- what was decided, why, by whom and about which item. `moderation_decision`
-- is immutable (`moderation_decision_immutable`, `refuse_change()` on UPDATE
-- and DELETE, and since T-2069 on TRUNCATE), so the two columns are written
-- once with the decision and never after. Adding nullable columns is DDL, not
-- an UPDATE, and needs no backfill: every earlier decision named no item, and
-- NULL says exactly that.
--
-- **Whole, and only on a removal.** Both columns or neither; an item only on
-- a `content_removed` decision about a member. Spelled with `IS NOT NULL`
-- beside the `IN` list, for the reason `panel_post_removal_is_whole` gives:
-- `NULL IN (...)` is NULL and a CHECK passes on NULL.
--
-- No foreign key: the id points at `message` or at `panel_post` depending on
-- the kind, and both refuse DELETE, so the row it names stays. The words are
-- not copied here; the audit row of the removal keeps them (rule 10).
-- ---------------------------------------------------------------------------
SET LOCAL lock_timeout = '5s';

ALTER TABLE moderation_decision
  ADD COLUMN item_kind text,
  ADD COLUMN item_id   uuid,
  ADD CONSTRAINT moderation_decision_item_is_whole
    CHECK (
      (item_kind IS NULL AND item_id IS NULL)
      OR (
        item_kind IS NOT NULL AND item_id IS NOT NULL
        AND item_kind IN ('message', 'panel_post')
        AND outcome = 'content_removed'
        AND subject_type = 'member'
      )
    );

COMMENT ON COLUMN moderation_decision.item_kind IS
  'The kind of item a content_removed decision took down (T-2078): message or panel_post; null when it named none.';
COMMENT ON COLUMN moderation_decision.item_id IS
  'The message or panel_post the decision took down (T-2078); written with the decision, never after.';

-- One decision per removal: a second decision cannot claim the same item.
CREATE UNIQUE INDEX moderation_decision_item_once
  ON moderation_decision (item_kind, item_id) WHERE item_id IS NOT NULL;

-- Down Migration

SET LOCAL lock_timeout = '5s';

-- Dropping the columns would cut a decision from the item it removed, and the
-- member's appeal from what it is about. Refused while any decision names one,
-- the way the team-merge migration refuses its own down.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM moderation_decision WHERE item_id IS NOT NULL) THEN
    RAISE EXCEPTION 'a decision names the item it removed; this down migration would lose that link'
      USING ERRCODE = 'PL007';
  END IF;
END
$$;

DROP INDEX IF EXISTS moderation_decision_item_once;
ALTER TABLE moderation_decision
  DROP CONSTRAINT IF EXISTS moderation_decision_item_is_whole,
  DROP COLUMN IF EXISTS item_id,
  DROP COLUMN IF EXISTS item_kind;
