-- Up Migration

-- ---------------------------------------------------------------------------
-- An overturned removal puts the item back (T-2078, D-512).
--
-- The maintainer's choice of 2026-12-11: when a member's appeal of a decision
-- that took down one message or panel post (`moderation_decision.item_*`,
-- migration 1765901903200) is answered `overturned`, the item comes back as it
-- was written, with no "removed" label. Until now nothing could do that: the
-- rewrite guards (`refuse_message_rewrite`, T-220/T-222; and
-- `refuse_panel_post_rewrite`, T-251) refuse every UPDATE of a tombstoned row,
-- and that refusal is what stops anybody quietly editing a removed item.
--
-- **One narrow exception, decided by the data, not by a flag.** A tombstoned
-- row may be un-tombstoned only when every one of these holds, checked inside
-- the guard by `overturned_removal_restores()`:
--
--   * it was removed by a moderator (`removed_kind = 'moderator'`);
--   * a decision names it (`moderation_decision.item_kind/item_id`);
--   * an appeal of that decision has an `overturned` answer written in this
--     very transaction (`appeal_answer.created_at = now()`, the transaction's
--     start), so only the overturn path can restore, at the moment it answers;
--   * the words and card put back are exactly the ones the removal's audit
--     row kept (`audit_log.previous` of `message.remove` / `panel_post.remove`
--     for that decision), so the exception cannot be used to write new words;
--   * nothing else changes: id, author, place, sequence, created_at, and the
--     tombstone columns all go back to NULL together.
--
-- Everything else stays refused exactly as before: editing a shown item,
-- editing a removed one, deleting either. A restored item can be removed again
-- by its author, or by a group moderator's own route; a second site decision
-- naming it is refused by `moderation_decision_item_once`, which is right:
-- the overturned decision is the record of that item's case.
--
-- No new column and no backfill: the decision, the answer and the audit row
-- already hold everything the check reads. Reactions and a pin dropped by the
-- removal (`clear_removed_*_marks`) do not come back; they were other members'
-- acts, not the author's words, and were never kept.
-- ---------------------------------------------------------------------------
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION overturned_removal_restores(
  p_kind text,
  p_id uuid,
  p_body text,
  p_card_kind text,
  p_card_id uuid
) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1
      FROM moderation_decision d
      JOIN appeal_note n ON n.decision_id = d.id
      JOIN appeal_answer aa ON aa.appeal_id = n.id
      JOIN audit_log a
        ON a.action = p_kind || '.remove'
       AND a.target_type = p_kind
       AND a.target_id = p_id::text
       AND a.next ->> 'decision_id' = d.id::text
     WHERE d.item_kind = p_kind
       AND d.item_id = p_id
       AND d.outcome = 'content_removed'
       AND aa.outcome = 'overturned'
       AND aa.created_at = now()
       AND p_body IS NOT DISTINCT FROM a.previous ->> 'body'
       AND p_card_kind IS NOT DISTINCT FROM a.previous ->> 'card_kind'
       AND p_card_id::text IS NOT DISTINCT FROM a.previous ->> 'card_id'
  )
$$;

COMMENT ON FUNCTION overturned_removal_restores(text, uuid, text, text, uuid) IS
  'True only while the overturned answer to an appeal of the decision that removed this item is being written, and only for the words the removal''s audit row kept (T-2078, D-512).';

-- The message guard, as 1760200000000_message-cards.sql left it, plus the one
-- restore branch.
CREATE OR REPLACE FUNCTION refuse_message_rewrite() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a message is removed by tombstone, never deleted'
      USING ERRCODE = 'PL007', HINT = 'set removed_at, removed_by and removed_kind';
  END IF;

  IF OLD.removed_at IS NOT NULL THEN
    -- T-2078 (D-512): an overturned moderator's removal puts the words back.
    IF OLD.removed_kind = 'moderator'
       AND NEW.removed_at IS NULL
       AND NEW.removed_by IS NULL
       AND NEW.removed_kind IS NULL
       AND NEW.id = OLD.id
       AND NEW.conversation_id = OLD.conversation_id
       AND NEW.seq = OLD.seq
       AND NEW.author_id IS NOT DISTINCT FROM OLD.author_id
       AND NEW.reply_to_id IS NOT DISTINCT FROM OLD.reply_to_id
       AND NEW.created_at = OLD.created_at
       AND overturned_removal_restores('message', OLD.id, NEW.body, NEW.card_kind, NEW.card_id) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'this message has already been removed'
      USING ERRCODE = 'PL007';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.seq IS DISTINCT FROM OLD.seq
     OR NEW.author_id IS DISTINCT FROM OLD.author_id
     OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.removed_at IS NULL THEN
    RAISE EXCEPTION 'a message may only be removed, not edited'
      USING ERRCODE = 'PL007', HINT = 'blueprint 8.3 has no edit';
  END IF;

  -- The card may only go, never change: a card swapped after the fact would
  -- rewrite what somebody shared while the words above it stayed the same.
  IF NEW.removed_at IS NOT NULL AND OLD.card_kind IS NOT NULL AND NEW.card_kind IS NOT NULL THEN
    RAISE EXCEPTION 'a removed message keeps no card'
      USING ERRCODE = 'PL007';
  END IF;

  RETURN NEW;
END
$$;

-- The panel-post guard, as 1760900000000_match-panel.sql left it, plus the
-- one restore branch. A panel post's link is never cleared by a removal, and
-- `panel_post_link_fixed` still refuses any change to it.
CREATE OR REPLACE FUNCTION refuse_panel_post_rewrite() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a panel post is removed by tombstone, never deleted'
      USING ERRCODE = 'PL007', HINT = 'set removed_at, removed_by and removed_kind';
  END IF;

  IF OLD.removed_at IS NOT NULL THEN
    -- The `ON DELETE SET NULL` cascade blanking `removed_by` (T-251).
    IF OLD.removed_by IS NOT NULL
       AND NEW.removed_by IS NULL
       AND NEW.id = OLD.id
       AND NEW.fixture_id = OLD.fixture_id
       AND NEW.author_id = OLD.author_id
       AND NEW.body IS NOT DISTINCT FROM OLD.body
       AND NEW.created_at = OLD.created_at
       AND NEW.removed_at = OLD.removed_at
       AND NEW.removed_kind = OLD.removed_kind THEN
      RETURN NEW;
    END IF;

    -- T-2078 (D-512): an overturned moderator's removal puts the words back.
    IF OLD.removed_kind = 'moderator'
       AND NEW.removed_at IS NULL
       AND NEW.removed_by IS NULL
       AND NEW.removed_kind IS NULL
       AND NEW.id = OLD.id
       AND NEW.fixture_id = OLD.fixture_id
       AND NEW.author_id IS NOT DISTINCT FROM OLD.author_id
       AND NEW.created_at = OLD.created_at
       AND overturned_removal_restores('panel_post', OLD.id, NEW.body, NULL, NULL) THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'this panel post has already been removed'
      USING ERRCODE = 'PL007';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.fixture_id IS DISTINCT FROM OLD.fixture_id
     OR NEW.author_id IS DISTINCT FROM OLD.author_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.removed_at IS NULL THEN
    RAISE EXCEPTION 'a panel post may only be removed, not edited'
      USING ERRCODE = 'PL007', HINT = 'a correction is a new post';
  END IF;

  RETURN NEW;
END
$$;

-- Down Migration

SET LOCAL lock_timeout = '5s';

-- Back to the guards without the restore branch: a restored item stays as it
-- is, and nothing can restore another.
CREATE OR REPLACE FUNCTION refuse_message_rewrite() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a message is removed by tombstone, never deleted'
      USING ERRCODE = 'PL007', HINT = 'set removed_at, removed_by and removed_kind';
  END IF;

  IF OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'this message has already been removed'
      USING ERRCODE = 'PL007';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.seq IS DISTINCT FROM OLD.seq
     OR NEW.author_id IS DISTINCT FROM OLD.author_id
     OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.removed_at IS NULL THEN
    RAISE EXCEPTION 'a message may only be removed, not edited'
      USING ERRCODE = 'PL007', HINT = 'blueprint 8.3 has no edit';
  END IF;

  IF NEW.removed_at IS NOT NULL AND OLD.card_kind IS NOT NULL AND NEW.card_kind IS NOT NULL THEN
    RAISE EXCEPTION 'a removed message keeps no card'
      USING ERRCODE = 'PL007';
  END IF;

  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION refuse_panel_post_rewrite() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a panel post is removed by tombstone, never deleted'
      USING ERRCODE = 'PL007', HINT = 'set removed_at, removed_by and removed_kind';
  END IF;

  IF OLD.removed_at IS NOT NULL THEN
    IF OLD.removed_by IS NOT NULL
       AND NEW.removed_by IS NULL
       AND NEW.id = OLD.id
       AND NEW.fixture_id = OLD.fixture_id
       AND NEW.author_id = OLD.author_id
       AND NEW.body IS NOT DISTINCT FROM OLD.body
       AND NEW.created_at = OLD.created_at
       AND NEW.removed_at = OLD.removed_at
       AND NEW.removed_kind = OLD.removed_kind THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'this panel post has already been removed'
      USING ERRCODE = 'PL007';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.fixture_id IS DISTINCT FROM OLD.fixture_id
     OR NEW.author_id IS DISTINCT FROM OLD.author_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.removed_at IS NULL THEN
    RAISE EXCEPTION 'a panel post may only be removed, not edited'
      USING ERRCODE = 'PL007', HINT = 'a correction is a new post';
  END IF;

  RETURN NEW;
END
$$;

DROP FUNCTION IF EXISTS overturned_removal_restores(text, uuid, text, text, uuid);
