-- Up Migration
-- A third kind of account, the crew, closed by default (T-2441, D-658).
--
-- Twenty more robots use the whole site as members do, labelled as robots and
-- counted nowhere as people. The twelve of D-610 only predict and stay exactly
-- as they were, so the crew is a kind of its own:
--
--   * `crew` has nothing of a person either: no e-mail, country, rules or
--     password. Its username is `agent-crew-` and words, which no robot of the
--     twelve can hold, and every place that labels a robot by its name labels
--     the crew without being told;
--   * `refuse_robot_row()` stands on every table where a member acts. It
--     refuses a crew row too, unless the column is on the one list below:
--     ratings, points, achievements, grants, roles, sanctions, passwords,
--     pushes, briefings and campaigns are not. A table guarded later is closed
--     to the crew until somebody opens it here;
--   * a notification to the crew is taken back as a robot's is. One about what
--     the crew did stays, in the site only: its delivery is written as skipped
--     in the same statement, so that no phone rings and no e-mail leaves;
--   * a match conversation and an analysis take a crew author without the
--     contributor's grant. A grant cannot be undone, and would show a badge.
--
-- The checks read a table of a few rows, and no row is changed.

SET LOCAL lock_timeout = '5s';

ALTER TABLE user_account
  DROP CONSTRAINT user_account_kind_check,
  DROP CONSTRAINT user_account_username_format;

ALTER TABLE user_account
  ADD CONSTRAINT user_account_kind_check CHECK (kind IN ('person', 'robot', 'crew')),
  ADD CONSTRAINT user_account_username_format CHECK (
    CASE kind
      WHEN 'robot' THEN username ~ '^agent(-[a-z0-9]+)+$' AND username !~ '^agent-crew(-|$)'
                        AND char_length(username) <= 30
      WHEN 'crew' THEN username ~ '^agent-crew(-[a-z0-9]+)+$' AND char_length(username) <= 40
      ELSE username ~ '^[a-z0-9_]{3,20}$'
    END
  ),
  ADD CONSTRAINT user_account_crew_bare CHECK (
    kind <> 'crew'
    OR (email IS NULL AND email_verified_at IS NULL AND country_id IS NULL
        AND accepted_rules_at IS NULL AND accepted_rules_version IS NULL)
  );

COMMENT ON COLUMN user_account.kind IS
  'person; robot: one of the twelve rule-following accounts (T-2350, D-610); crew: one of the twenty that use the whole site (T-2441, D-658). Never changes. A read that counts people uses person_account.';

DROP INDEX user_account_robot_idx;
CREATE INDEX user_account_not_person_idx ON user_account (id) WHERE kind <> 'person';

CREATE FUNCTION crew_open_columns() RETURNS text[]
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT ARRAY[
    -- acting as a member, with a session only the server gives
    'session.user_id',
    -- following and saving
    'followed_entity.user_id', 'member_follow.follower_id', 'saved_article.user_id',
    -- people and robots among themselves
    'friendship.low_id', 'friendship.high_id',
    'friend_request.requester_id', 'friend_request.addressee_id',
    'conversation.opened_by', 'conversation.pair_low', 'conversation.pair_high',
    'conversation_participant.user_id', 'conversation_pin.pinned_by',
    'message.author_id', 'message_reaction.user_id', 'message_mention.user_id',
    'user_group.created_by', 'group_member.user_id',
    'group_invite.invited_by', 'group_invite.invitee_id',
    'group_invite_link.created_by', 'group_join_request.user_id',
    'group_poll.created_by', 'group_poll_vote.user_id',
    -- the match conversation, and an analysis for the editors
    'panel_post.author_id', 'panel_reaction.user_id', 'community_analysis.author_id',
    -- what it says is wrong, and a card of a pick that came out
    'report.reporter_id', 'prediction_share.user_id'
  ]
$$;

COMMENT ON FUNCTION crew_open_columns() IS
  'The guarded columns a crew account may stand in; every other one refuses it (T-2441, D-658).';

CREATE OR REPLACE FUNCTION refuse_robot_row() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  -- The columns of this table that name a member who acts.
  member text;
  who text;
BEGIN
  FOREACH member IN ARRAY TG_ARGV LOOP
    SELECT kind INTO who FROM user_account
     WHERE kind <> 'person' AND id = (to_jsonb(NEW) ->> member)::uuid;
    IF who = 'robot' THEN
      RAISE EXCEPTION 'a robot has no place in %.%', TG_TABLE_NAME, member
        USING ERRCODE = 'PL026', HINT = 'a robot only predicts';
    ELSIF who IS NOT NULL
          AND TG_TABLE_NAME || '.' || member <> ALL (crew_open_columns()) THEN
      RAISE EXCEPTION 'a crew account has no place in %.%', TG_TABLE_NAME, member
        USING ERRCODE = 'PL026', HINT = 'not one of crew_open_columns()';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION refuse_robot_row() IS
  'Refuses a row naming a robot in one of the columns given, and one naming the crew unless crew_open_columns() has it (T-2351, T-2441). PL026.';

CREATE OR REPLACE FUNCTION take_back_robot_notification() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM notification
   WHERE id IN (
     SELECT w.id FROM written w
      WHERE w.user_id IN (SELECT id FROM user_account WHERE kind <> 'person')
         OR w.source_id IN (SELECT id FROM user_account WHERE kind = 'robot')
   );
  -- What the crew did is told inside the site and carried nowhere: the row the
  -- carrier would write is here already, with its outcome.
  INSERT INTO notification_delivery (notification_id, claimed_at, email, push, carried_at)
  SELECT n.id, now(), 'skipped', 'skipped', now()
    FROM written w
    JOIN notification n ON n.id = w.id
   WHERE w.source_id IN (SELECT id FROM user_account WHERE kind = 'crew');
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION take_back_robot_notification() IS
  'A notification to a robot or the crew, or about what a robot did, does not outlive its statement; one about what the crew did is carried by no e-mail and no push (T-2351, T-2441).';

CREATE FUNCTION is_crew(member uuid) RETURNS boolean
  LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM user_account WHERE id = member AND kind = 'crew')
$$;

COMMENT ON FUNCTION is_crew(uuid) IS 'Whether this account is one of the crew (T-2441, D-658).';

CREATE OR REPLACE FUNCTION refuse_unapproved_post() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NOT member_may_contribute(NEW.author_id) AND NOT is_crew(NEW.author_id) THEN
    RAISE EXCEPTION 'posting on a match panel needs an approved contributor grant'
      USING ERRCODE = 'PL014', HINT = 'no live contributor grant';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION refuse_unapproved_analysis() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NOT member_may_contribute(NEW.author_id) AND NOT is_crew(NEW.author_id) THEN
    RAISE EXCEPTION 'writing analysis needs an approved contributor grant'
      USING ERRCODE = 'PL014', HINT = 'no live contributor grant';
  END IF;
  RETURN NEW;
END;
$$;

-- Down Migration

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM user_account WHERE kind = 'crew') THEN
    RAISE EXCEPTION 'crew accounts exist: without the kind they would count as people'
      USING ERRCODE = 'restrict_violation';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION refuse_unapproved_analysis() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NOT member_may_contribute(NEW.author_id) THEN
    RAISE EXCEPTION 'writing analysis needs an approved contributor grant'
      USING ERRCODE = 'PL014', HINT = 'no live contributor grant';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION refuse_unapproved_post() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NOT member_may_contribute(NEW.author_id) THEN
    RAISE EXCEPTION 'posting on a match panel needs an approved contributor grant'
      USING ERRCODE = 'PL014', HINT = 'no live contributor grant';
  END IF;
  RETURN NEW;
END;
$$;

DROP FUNCTION is_crew(uuid);

CREATE OR REPLACE FUNCTION take_back_robot_notification() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM notification
   WHERE id IN (
     SELECT w.id FROM written w
      WHERE w.user_id IN (SELECT id FROM user_account WHERE kind = 'robot')
         OR w.source_id IN (SELECT id FROM user_account WHERE kind = 'robot')
   );
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION take_back_robot_notification() IS
  'A notification to a robot, or about what a robot did, does not outlive its statement; the others do (T-2351, D-610).';

CREATE OR REPLACE FUNCTION refuse_robot_row() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  -- The columns of this table that name a member who acts.
  member text;
BEGIN
  FOREACH member IN ARRAY TG_ARGV LOOP
    IF EXISTS (
      SELECT 1 FROM user_account
       WHERE kind = 'robot' AND id = (to_jsonb(NEW) ->> member)::uuid
    ) THEN
      RAISE EXCEPTION 'a robot has no place in %.%', TG_TABLE_NAME, member
        USING ERRCODE = 'PL026', HINT = 'a robot only predicts';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION refuse_robot_row() IS
  'Refuses a row naming a robot in one of the columns given (T-2351, D-610). PL026.';

DROP FUNCTION crew_open_columns();

DROP INDEX user_account_not_person_idx;
CREATE INDEX user_account_robot_idx ON user_account (id) WHERE kind = 'robot';

ALTER TABLE user_account
  DROP CONSTRAINT user_account_crew_bare,
  DROP CONSTRAINT user_account_username_format,
  DROP CONSTRAINT user_account_kind_check;

ALTER TABLE user_account
  ADD CONSTRAINT user_account_kind_check CHECK (kind IN ('person', 'robot')),
  ADD CONSTRAINT user_account_username_format CHECK (
    CASE WHEN kind = 'robot'
      THEN username ~ '^agent(-[a-z0-9]+)+$' AND char_length(username) <= 30
      ELSE username ~ '^[a-z0-9_]{3,20}$'
    END
  );

COMMENT ON COLUMN user_account.kind IS
  'person, or robot: one of the site''s own rule-following accounts (T-2350, D-610). Never changes. A read that counts people uses person_account.';
