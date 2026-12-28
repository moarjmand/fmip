-- Up Migration
-- A robot's row is refused wherever a member acts (T-2351, D-610 point 2).
--
-- A robot is an account in the people's tables (T-2350), so what it may not
-- do is refused by the database and not left to whoever writes the next
-- route: it has no password and no session, sends nothing, reacts to nothing,
-- joins nothing, wins nothing and holds no role.
--
-- What a robot may appear in is short: its own predictions, profile and
-- privacy setting, the count of its own predictions an hour, and as the one a
-- person follows or blocks. Every other column that names an account is
-- either closed here or belongs to a member of staff, which a robot cannot be
-- since `user_role` is closed. `robot-guards.spec.ts` asks the catalogue, so a
-- table added later fails until somebody decides.
--
-- A notification is the one row that is left out without an error: `emitMany`
-- writes a whole audience in one statement, and one robot in it must not stop
-- the others'.
--
-- Triggers only: no row is read, none is changed.

SET LOCAL lock_timeout = '5s';

-- A handful of rows on one page: every guard here asks for the robots.
CREATE INDEX user_account_robot_idx ON user_account (id) WHERE kind = 'robot';

CREATE FUNCTION refuse_robot_row() RETURNS trigger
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

DO $$
DECLARE
  closed record;
BEGIN
  FOR closed IN
    SELECT * FROM (VALUES
      -- signing in, and roles
      ('credential', 'user_id'),
      ('session', 'user_id'),
      ('email_token', 'user_id'),
      ('user_role', 'user_id'),
      ('console_user', 'member_id'),
      ('platform_rules_acceptance', 'user_id'),
      -- following, saving, being told
      ('followed_entity', 'user_id'),
      ('member_follow', 'follower_id'),
      ('saved_article', 'user_id'),
      ('notification_preference', 'user_id'),
      ('notification_mute', 'user_id'),
      ('quiet_hours', 'user_id'),
      ('push_subscription', 'user_id'),
      ('member_briefing', 'user_id'),
      ('campaign_send', 'user_id'),
      -- people among themselves
      ('friendship', 'low_id, high_id'),
      ('friend_request', 'requester_id, addressee_id'),
      ('user_block', 'blocker_id'),
      ('conversation', 'opened_by, pair_low, pair_high'),
      ('conversation_participant', 'user_id'),
      ('conversation_pin', 'pinned_by'),
      ('message', 'author_id'),
      ('message_reaction', 'user_id'),
      ('message_mention', 'user_id'),
      ('user_group', 'created_by'),
      ('group_member', 'user_id'),
      ('group_invite', 'invited_by, invitee_id'),
      ('group_invite_link', 'created_by'),
      ('group_join_request', 'user_id'),
      ('group_rules_version', 'created_by'),
      ('group_poll', 'created_by'),
      ('group_poll_vote', 'user_id'),
      ('panel_post', 'author_id'),
      ('panel_reaction', 'user_id'),
      -- analyses, and the right to write them
      ('community_analysis', 'author_id'),
      ('founder_analysis', 'author_id'),
      ('contributor_grant', 'user_id'),
      ('contributor_eligibility_state', 'user_id'),
      ('contributor_flag', 'user_id'),
      -- order: a robot is stopped from the console, not sanctioned
      ('report', 'reporter_id'),
      ('sanction', 'user_id'),
      ('appeal_note', 'author_id'),
      -- what a member earns
      ('rating_snapshot', 'user_id'),
      ('points_transaction', 'user_id'),
      ('achievement_unlocked', 'user_id'),
      ('prediction_share', 'user_id'),
      ('pending_pick', 'user_id')
    ) AS t (table_name, members)
  LOOP
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE INSERT OR UPDATE OF %s ON %I
         FOR EACH ROW EXECUTE FUNCTION refuse_robot_row(%s)',
      closed.table_name || '_no_robot',
      closed.members,
      closed.table_name,
      (SELECT string_agg(quote_literal(m), ', ')
         FROM unnest(string_to_array(closed.members, ', ')) AS m)
    );
  END LOOP;
END;
$$;

-- Once a statement and not once a row: asked a row at a time, it made a burst
-- of notifications a third to two thirds slower; asked once, under 2%.
-- So a robot's row is written and taken back within the same statement, and
-- only that statement's own RETURNING still names it.
CREATE FUNCTION take_back_robot_notification() RETURNS trigger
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

CREATE TRIGGER notification_no_robot
  AFTER INSERT ON notification
  REFERENCING NEW TABLE AS written
  FOR EACH STATEMENT EXECUTE FUNCTION take_back_robot_notification();

-- A robot does not change its mind: what it said a day ahead is its record.
CREATE FUNCTION refuse_robot_second_version() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM user_prediction p
      JOIN user_account u ON u.id = p.user_id AND u.kind = 'robot'
     WHERE p.id = NEW.prediction_id
  ) THEN
    RAISE EXCEPTION 'a robot does not change its prediction'
      USING ERRCODE = 'PL026', HINT = 'a robot only predicts, once a match';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER prediction_version_robot_once
  BEFORE INSERT ON prediction_version
  FOR EACH ROW WHEN (NEW.version_number > 1)
  EXECUTE FUNCTION refuse_robot_second_version();

-- Down Migration

DROP TRIGGER prediction_version_robot_once ON prediction_version;
DROP FUNCTION refuse_robot_second_version();
DROP TRIGGER notification_no_robot ON notification;
DROP FUNCTION take_back_robot_notification();

DO $$
DECLARE
  guard record;
BEGIN
  FOR guard IN
    SELECT tgname, tgrelid::regclass AS on_table FROM pg_trigger
     WHERE tgfoid = 'refuse_robot_row()'::regprocedure AND NOT tgisinternal
  LOOP
    EXECUTE format('DROP TRIGGER %I ON %s', guard.tgname, guard.on_table);
  END LOOP;
END;
$$;

DROP FUNCTION refuse_robot_row();
DROP INDEX user_account_robot_idx;
