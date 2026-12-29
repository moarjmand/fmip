-- Up Migration
-- The door by which the crew's own rows can go (T-2462, D-658 point 9).
--
-- Eight tables refuse every DELETE: predictions and settlements (rules 5 and
-- 8), analyses and what was decided on them, messages, posts, and the
-- moderation assistant's notes. That is what keeps a member's rows safe from a
-- mistake in our code, and it would keep the crew's for ever too.
--
-- The door opens for one row at a time, and needs all of this at once:
--
--   * the row is of an account of the crew, whose kind can never change;
--   * a removal is running that names this account among its `members`;
--   * the transaction says it works for that very removal, by
--     `SET LOCAL fmip.crew_removal = '<its id>'`.
--
-- No row of a person or of the twelve robots can meet the first. UPDATE and
-- TRUNCATE stay refused as they were, for every row.
SET LOCAL lock_timeout = '5s';

CREATE TABLE crew_removal (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- What goes: what they did, or that and their accounts.
  scope       text NOT NULL,
  -- Whose: fixed when it was asked for. Ids of accounts that may be gone by now.
  members     uuid[] NOT NULL,
  names       text[] NOT NULL,
  reason      text NOT NULL,
  asked_by    uuid REFERENCES user_account (id) ON DELETE SET NULL,
  asked_at    timestamptz NOT NULL DEFAULT now(),
  -- What the preview said, a step each: the number the person typed back.
  preview     jsonb NOT NULL,
  state       text NOT NULL DEFAULT 'running',
  -- Why it waits, a word of the code's list; it goes on by itself once it can.
  held        text,
  -- What went so far, and what stayed because a person's words hang on it.
  gone        jsonb NOT NULL DEFAULT '{}',
  finished_at timestamptz,
  CONSTRAINT crew_removal_scope_check CHECK (scope IN ('activity', 'accounts')),
  CONSTRAINT crew_removal_state_check CHECK (state IN ('running', 'done', 'given_up')),
  CONSTRAINT crew_removal_somebody CHECK (cardinality(members) > 0),
  CONSTRAINT crew_removal_reason_not_blank CHECK (btrim(reason) <> ''),
  CONSTRAINT crew_removal_held_format CHECK (held ~ '^[a-z]+(_[a-z]+)*$'),
  CONSTRAINT crew_removal_objects CHECK (
    jsonb_typeof(preview) = 'object' AND jsonb_typeof(gone) = 'object'
  ),
  CONSTRAINT crew_removal_whole CHECK (
    (state = 'running') = (finished_at IS NULL) AND (state = 'running' OR held IS NULL)
  )
);

-- One at a time.
CREATE UNIQUE INDEX crew_removal_one_running ON crew_removal ((true)) WHERE state = 'running';

COMMENT ON TABLE crew_removal IS
  'Each time what the crew did was taken away, or its accounts too (T-2462, D-658 point 9): who asked, why, what the preview said and what went. Only while one runs do the eight tables let the crew''s rows go.';

CREATE FUNCTION refuse_crew_removal_change() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.state = 'running'
     AND to_jsonb(OLD) - ARRAY['state', 'held', 'gone', 'finished_at', 'asked_by']
         = to_jsonb(NEW) - ARRAY['state', 'held', 'gone', 'finished_at', 'asked_by']
     AND (NEW.asked_by IS NOT DISTINCT FROM OLD.asked_by OR NEW.asked_by IS NULL) THEN
    RETURN NEW;
  END IF;
  -- The account of who asked for it went.
  IF TG_OP = 'UPDATE' AND NEW.asked_by IS NULL
     AND to_jsonb(OLD) - 'asked_by' = to_jsonb(NEW) - 'asked_by' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'what a removal of the crew was asked to do, and what it did, is not rewritten'
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER crew_removal_final
  BEFORE UPDATE OR DELETE ON crew_removal FOR EACH ROW EXECUTE FUNCTION refuse_crew_removal_change();
CREATE TRIGGER crew_removal_no_truncate
  BEFORE TRUNCATE ON crew_removal FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

-- None of them starts again while what they did is being taken away, from
-- wherever it is asked.
CREATE FUNCTION refuse_crew_start_in_removal() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM crew_removal r
              WHERE r.state = 'running' AND NEW.user_id = ANY (r.members)) THEN
    RAISE EXCEPTION 'a removal of what "%" did is running: it is started after it', NEW.name
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER crew_member_not_in_removal
  BEFORE UPDATE OF acting ON crew_member FOR EACH ROW
  WHEN (NEW.acting AND NOT OLD.acting) EXECUTE FUNCTION refuse_crew_start_in_removal();

-- Deleting a message looks for what answers it.
-- migration-check: allow big-table: no row on production on 2026-12-29, a moment's build, T-2462
CREATE INDEX message_reply_to_idx ON message (reply_to_id) WHERE reply_to_id IS NOT NULL;

-- Every table by its schema, and the temporary ones looked at last: a role that
-- may make a temporary table could else lay one called user_account over ours.
CREATE FUNCTION crew_removal_lets_go(author uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.crew_removal r JOIN public.user_account a ON a.id = author
     WHERE a.kind = 'crew'
       AND a.id = ANY (r.members)
       AND r.state = 'running'
       AND r.id::text = current_setting('fmip.crew_removal', true))
$$;

COMMENT ON FUNCTION crew_removal_lets_go(uuid) IS
  'Whether this transaction works for the running removal that names this account of the crew (T-2462). False for every person and every one of the twelve robots.';

CREATE FUNCTION refuse_change_but_crew_removal() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  -- Read as a document: the six tables name their owner by different columns.
  gone   jsonb;
  author uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    gone := to_jsonb(OLD);
    author := CASE TG_TABLE_NAME
      WHEN 'prediction_version' THEN
        (SELECT p.user_id FROM public.user_prediction p WHERE p.id = (gone ->> 'prediction_id')::uuid)
      WHEN 'settlement' THEN
        (SELECT p.user_id FROM public.user_prediction p WHERE p.id = (gone ->> 'prediction_id')::uuid)
      WHEN 'community_analysis_submission' THEN
        (SELECT a.author_id FROM public.community_analysis a WHERE a.id = (gone ->> 'analysis_id')::uuid)
      WHEN 'community_analysis_version' THEN
        (SELECT a.author_id FROM public.community_analysis a WHERE a.id = (gone ->> 'analysis_id')::uuid)
      WHEN 'community_analysis_review' THEN
        (SELECT a.author_id FROM public.community_analysis_submission s
           JOIN public.community_analysis a ON a.id = s.analysis_id
          WHERE s.id = (gone ->> 'submission_id')::uuid)
      WHEN 'moderation_suggestion' THEN
        (SELECT r.reporter_id FROM public.report r WHERE r.id = (gone ->> 'report_id')::uuid)
    END;
    IF author IS NOT NULL AND public.crew_removal_lets_go(author) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION '% rows are immutable (CLAUDE.md rule 5); write a new version instead', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

COMMENT ON FUNCTION refuse_change_but_crew_removal() IS
  'refuse_change(), with the one exception of crew_removal_lets_go() for a row that is the crew''s own (T-2462).';

CREATE OR REPLACE TRIGGER prediction_version_immutable
  BEFORE UPDATE OR DELETE ON prediction_version FOR EACH ROW EXECUTE FUNCTION refuse_change_but_crew_removal();
CREATE OR REPLACE TRIGGER settlement_immutable
  BEFORE UPDATE OR DELETE ON settlement FOR EACH ROW EXECUTE FUNCTION refuse_change_but_crew_removal();
CREATE OR REPLACE TRIGGER community_analysis_submission_immutable
  BEFORE UPDATE OR DELETE ON community_analysis_submission FOR EACH ROW EXECUTE FUNCTION refuse_change_but_crew_removal();
CREATE OR REPLACE TRIGGER community_analysis_version_immutable
  BEFORE UPDATE OR DELETE ON community_analysis_version FOR EACH ROW EXECUTE FUNCTION refuse_change_but_crew_removal();
CREATE OR REPLACE TRIGGER community_analysis_review_immutable
  BEFORE UPDATE OR DELETE ON community_analysis_review FOR EACH ROW EXECUTE FUNCTION refuse_change_but_crew_removal();
CREATE OR REPLACE TRIGGER moderation_suggestion_immutable
  BEFORE UPDATE OR DELETE ON moderation_suggestion FOR EACH ROW EXECUTE FUNCTION refuse_change_but_crew_removal();

-- Whose an analysis or a report is decides whether the rows under it may go, so
-- it never changes. A prediction, a message and a post hold theirs already.
--
-- Nor does the id of a row that others hang on: with a person's account under
-- another id and one of the crew's put in its place, in one statement, every
-- key would still hold and the person's rows would be the crew's.
CREATE FUNCTION refuse_another_owner() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'whose a row of % is, and its id, do not change', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER community_analysis_author_fixed
  BEFORE UPDATE ON community_analysis FOR EACH ROW
  WHEN (NEW.author_id IS DISTINCT FROM OLD.author_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION refuse_another_owner();
CREATE TRIGGER report_reporter_fixed
  BEFORE UPDATE ON report FOR EACH ROW
  WHEN (NEW.reporter_id IS DISTINCT FROM OLD.reporter_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION refuse_another_owner();
CREATE TRIGGER user_account_id_fixed
  BEFORE UPDATE ON user_account FOR EACH ROW
  WHEN (NEW.id IS DISTINCT FROM OLD.id) EXECUTE FUNCTION refuse_another_owner();

-- Nor does a new row take the id of one that others still hang on: deleted and
-- made again in one statement, it would have the old one's rows for its own
-- before the keys are asked.
CREATE FUNCTION refuse_taken_id() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  taken boolean;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'user_account' THEN
      taken := EXISTS (SELECT 1 FROM public.message WHERE author_id = NEW.id)
            OR EXISTS (SELECT 1 FROM public.panel_post WHERE author_id = NEW.id)
            OR EXISTS (SELECT 1 FROM public.user_prediction WHERE user_id = NEW.id);
    WHEN 'user_prediction' THEN
      taken := EXISTS (SELECT 1 FROM public.prediction_version WHERE prediction_id = NEW.id)
            OR EXISTS (SELECT 1 FROM public.settlement WHERE prediction_id = NEW.id);
    WHEN 'community_analysis' THEN
      taken := EXISTS (SELECT 1 FROM public.community_analysis_submission WHERE analysis_id = NEW.id)
            OR EXISTS (SELECT 1 FROM public.community_analysis_version WHERE analysis_id = NEW.id);
    WHEN 'report' THEN
      taken := EXISTS (SELECT 1 FROM public.moderation_suggestion WHERE report_id = NEW.id);
  END CASE;
  IF taken THEN
    RAISE EXCEPTION 'a new row of % does not take an id that others hang on', TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER user_account_id_free
  BEFORE INSERT ON user_account FOR EACH ROW WHEN (NEW.kind = 'crew') EXECUTE FUNCTION refuse_taken_id();
CREATE TRIGGER user_prediction_id_free
  BEFORE INSERT ON user_prediction FOR EACH ROW EXECUTE FUNCTION refuse_taken_id();
CREATE TRIGGER community_analysis_id_free
  BEFORE INSERT ON community_analysis FOR EACH ROW EXECUTE FUNCTION refuse_taken_id();
CREATE TRIGGER report_id_free
  BEFORE INSERT ON report FOR EACH ROW EXECUTE FUNCTION refuse_taken_id();

-- As they stand since 1765901903300, with the door in the branch that refuses.
CREATE OR REPLACE FUNCTION refuse_message_rewrite() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF public.crew_removal_lets_go(OLD.author_id) THEN
      RETURN OLD;
    END IF;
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

CREATE OR REPLACE FUNCTION refuse_panel_post_rewrite() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF public.crew_removal_lets_go(OLD.author_id) THEN
      RETURN OLD;
    END IF;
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

CREATE OR REPLACE TRIGGER prediction_version_immutable
  BEFORE UPDATE OR DELETE ON prediction_version FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE OR REPLACE TRIGGER settlement_immutable
  BEFORE UPDATE OR DELETE ON settlement FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE OR REPLACE TRIGGER community_analysis_submission_immutable
  BEFORE UPDATE OR DELETE ON community_analysis_submission FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE OR REPLACE TRIGGER community_analysis_version_immutable
  BEFORE UPDATE OR DELETE ON community_analysis_version FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE OR REPLACE TRIGGER community_analysis_review_immutable
  BEFORE UPDATE OR DELETE ON community_analysis_review FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE OR REPLACE TRIGGER moderation_suggestion_immutable
  BEFORE UPDATE OR DELETE ON moderation_suggestion FOR EACH ROW EXECUTE FUNCTION refuse_change();

DROP TRIGGER report_id_free ON report;
DROP TRIGGER community_analysis_id_free ON community_analysis;
DROP TRIGGER user_prediction_id_free ON user_prediction;
DROP TRIGGER user_account_id_free ON user_account;
DROP FUNCTION refuse_taken_id();
DROP TRIGGER user_account_id_fixed ON user_account;
DROP TRIGGER report_reporter_fixed ON report;
DROP TRIGGER community_analysis_author_fixed ON community_analysis;
DROP FUNCTION refuse_another_owner();
DROP FUNCTION refuse_change_but_crew_removal();
DROP FUNCTION crew_removal_lets_go(uuid);
DROP INDEX message_reply_to_idx;
DROP TRIGGER crew_member_not_in_removal ON crew_member;
DROP FUNCTION refuse_crew_start_in_removal();
DROP TABLE crew_removal;
DROP FUNCTION refuse_crew_removal_change();
