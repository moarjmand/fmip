-- Up Migration
-- The crew, who it may speak with, and everything it does (T-2451, D-658).
--
-- One of the crew is an account (T-2441); here stands what an account does not
-- say:
--
--   * `crew_member`: it is on the list, and whether it acts. It starts stopped,
--     its account hidden. The row outlives the account, so that a removal
--     leaves the journal whole;
--   * `crew_persona`: who it is and how it writes, one row a version. An act
--     names the version that did it, so a persona never changes under its acts;
--   * `crew_contact`: the members it may start with, answer, or have read to a
--     language model. Nobody else, by code (D-658 point 6);
--   * `crew_action`: plan and journal in one. The plan never changes, and once
--     an act has ended neither does its end. Only its own words can go, ninety
--     days after a removal, and with them the ids of what it was about and what
--     it made. A member's words never stand here: ids do.
--
-- And `audit_log` is closed to both kinds of robot: a row there can never go,
-- and holds the account it names. One of the crew may own a group, so without
-- this its rules, its invitations or a message taken down would leave such a
-- row, and the account could not be removed (D-658 point 9).
--
-- New tables, with keys to `user_account`, a table of a few rows.

SET LOCAL lock_timeout = '5s';

CREATE TABLE crew_member (
  name       text PRIMARY KEY,
  user_id    uuid UNIQUE,
  -- So that the key takes one of the crew and no other account.
  kind       text NOT NULL DEFAULT 'crew',
  acting     boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_member_account_fkey FOREIGN KEY (user_id, kind)
    REFERENCES user_account (id, kind) ON DELETE SET NULL (user_id),
  CONSTRAINT crew_member_name_format CHECK (name ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT crew_member_kind_check CHECK (kind = 'crew'),
  -- An account is not taken away from under one that acts.
  CONSTRAINT crew_member_acts_as_somebody CHECK (user_id IS NOT NULL OR NOT acting)
);

COMMENT ON TABLE crew_member IS
  'The crew: robots that use the site as members do (T-2451, D-658). acting: it may act; user_id is empty once its account has been removed.';

CREATE TRIGGER crew_member_set_updated_at
  BEFORE UPDATE ON crew_member FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE crew_persona (
  name       text NOT NULL REFERENCES crew_member (name) ON DELETE RESTRICT,
  version    integer NOT NULL,
  persona    jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (name, version),
  CONSTRAINT crew_persona_version_check CHECK (version > 0),
  CONSTRAINT crew_persona_object CHECK (jsonb_typeof(persona) = 'object')
);

COMMENT ON TABLE crew_persona IS
  'Who one of the crew is and how it writes, one row a version (T-2451, D-658). Immutable: a changed persona is a new version.';

CREATE TABLE crew_contact (
  member_id uuid PRIMARY KEY REFERENCES user_account (id) ON DELETE CASCADE,
  added_by  uuid REFERENCES user_account (id) ON DELETE SET NULL,
  reason    text NOT NULL,
  added_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_contact_reason_not_blank CHECK (btrim(reason) <> '')
);

COMMENT ON TABLE crew_contact IS
  'The members the crew may speak with, and the only ones whose words may reach the language model (T-2451, D-658 point 6).';

CREATE TRIGGER crew_contact_no_robot
  BEFORE INSERT OR UPDATE OF member_id ON crew_contact
  FOR EACH ROW EXECUTE FUNCTION refuse_robot_row('member_id');

CREATE TABLE crew_action (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The plan: who, which version of it, which act of which day, on what.
  name            text NOT NULL,
  persona_version integer NOT NULL,
  day             date NOT NULL,
  number          integer NOT NULL,
  planned_for     timestamptz NOT NULL,
  act             text NOT NULL,
  -- Ids only: the match, the group, the member, the post answered. Empty in the
  -- day's plan, and written once, when the act finds what it is about.
  target          jsonb NOT NULL DEFAULT '{}',
  seed            text NOT NULL,
  -- What came of it.
  status          text NOT NULL DEFAULT 'planned',
  started_at      timestamptz,
  finished_at     timestamptz,
  -- Why it did not act, a word of the code's list.
  reason          text,
  -- The route it asked, and what the site answered.
  route           text,
  http_status     integer,
  took_ms         integer,
  refusal         text,
  -- Whether the act knew it could be refused so, as with a closed conversation.
  expected        boolean,
  -- What it made, by id, and whether a second look found it.
  made            jsonb,
  seen            boolean,
  -- Its own words, and what wrote them. When they go, what it was about and
  -- what it made may go with them: those are ids of members too.
  said            text,
  said_gone_at    timestamptz,
  model           text,
  prompt_version  text,
  tokens_in       integer,
  tokens_out      integer,
  CONSTRAINT crew_action_persona_fkey FOREIGN KEY (name, persona_version)
    REFERENCES crew_persona (name, version) ON DELETE RESTRICT,
  -- The same day planned twice writes nothing the second time.
  CONSTRAINT crew_action_once UNIQUE (name, day, number),
  CONSTRAINT crew_action_number_check CHECK (number > 0),
  CONSTRAINT crew_action_act_format CHECK (act ~ '^[a-z]+(_[a-z]+)*$'),
  CONSTRAINT crew_action_target_object CHECK (jsonb_typeof(target) = 'object'),
  CONSTRAINT crew_action_made_object CHECK (made IS NULL OR jsonb_typeof(made) = 'object'),
  CONSTRAINT crew_action_reason_format CHECK (reason ~ '^[a-z]+(_[a-z]+)*$'),
  CONSTRAINT crew_action_status_check CHECK (
    status IN ('planned', 'running', 'done', 'refused', 'failed', 'skipped')
  ),
  CONSTRAINT crew_action_numbers_check CHECK (
    took_ms >= 0 AND tokens_in >= 0 AND tokens_out >= 0
  ),
  CONSTRAINT crew_action_times_check CHECK (finished_at >= started_at),
  CONSTRAINT crew_action_said_or_gone CHECK (said IS NULL OR said_gone_at IS NULL),
  CONSTRAINT crew_action_whole CHECK (
    CASE status
      WHEN 'planned' THEN num_nonnulls(started_at, finished_at, http_status, reason) = 0
      WHEN 'running' THEN started_at IS NOT NULL AND finished_at IS NULL
      WHEN 'skipped' THEN finished_at IS NOT NULL AND reason IS NOT NULL AND http_status IS NULL
      WHEN 'done' THEN started_at IS NOT NULL AND finished_at IS NOT NULL
                       AND http_status IS NOT NULL AND http_status BETWEEN 200 AND 299
      WHEN 'refused' THEN started_at IS NOT NULL AND finished_at IS NOT NULL
                          AND http_status IS NOT NULL AND http_status BETWEEN 400 AND 499
                          AND expected IS NOT NULL
      ELSE started_at IS NOT NULL AND finished_at IS NOT NULL AND reason IS NOT NULL
    END
  )
);

CREATE INDEX crew_action_open_idx ON crew_action (planned_for) WHERE status IN ('planned', 'running');
CREATE INDEX crew_action_day_idx ON crew_action (day, planned_for);

COMMENT ON TABLE crew_action IS
  'What each of the crew plans and what came of it (T-2451, D-658). The plan is fixed; once ended, only its own words, and with them what it was about and what it made, may be taken out. Never a member''s words.';

CREATE FUNCTION refuse_crew_action_change() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status IN ('planned', 'running') THEN
      -- Under way: all but the plan is written, its target once, and it never goes back.
      IF (OLD.id, OLD.name, OLD.persona_version, OLD.day, OLD.number, OLD.planned_for, OLD.act,
          OLD.seed)
         IS NOT DISTINCT FROM
         (NEW.id, NEW.name, NEW.persona_version, NEW.day, NEW.number, NEW.planned_for, NEW.act,
          NEW.seed)
         AND (OLD.target = NEW.target OR OLD.target = '{}')
         AND NOT (OLD.status = 'running' AND NEW.status = 'planned') THEN
        RETURN NEW;
      END IF;
    ELSIF NEW.said IS NULL AND NEW.said_gone_at IS NOT NULL
          -- When they went is written once, whatever goes after them.
          AND (OLD.said_gone_at IS NULL OR NEW.said_gone_at = OLD.said_gone_at)
          AND (NEW.target = OLD.target OR NEW.target = '{}')
          AND (NEW.made IS NOT DISTINCT FROM OLD.made OR NEW.made IS NULL)
          AND to_jsonb(OLD) - ARRAY['said', 'said_gone_at', 'target', 'made']
              = to_jsonb(NEW) - ARRAY['said', 'said_gone_at', 'target', 'made'] THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'what one of the crew planned or did is not rewritten'
    USING ERRCODE = 'restrict_violation';
END;
$$;

COMMENT ON FUNCTION refuse_crew_action_change() IS
  'crew_action: the plan never changes, an ended act loses only its words and the ids it names, no row is deleted (T-2451).';

CREATE TRIGGER crew_persona_immutable
  BEFORE UPDATE OR DELETE ON crew_persona FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER crew_persona_no_truncate
  BEFORE TRUNCATE ON crew_persona FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER crew_action_final
  BEFORE UPDATE OR DELETE ON crew_action FOR EACH ROW EXECUTE FUNCTION refuse_crew_action_change();
CREATE TRIGGER crew_action_no_truncate
  BEFORE TRUNCATE ON crew_action FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

CREATE TRIGGER audit_log_no_robot
  BEFORE INSERT OR UPDATE OF actor_id ON audit_log
  FOR EACH ROW EXECUTE FUNCTION refuse_robot_row('actor_id');

COMMENT ON FUNCTION refuse_unapproved_post() IS
  'A panel post needs an approved contributor grant (PL014), or one of the crew as its author (T-2441, D-658).';
COMMENT ON FUNCTION refuse_unapproved_analysis() IS
  'A community analysis needs an approved contributor grant (PL014), or one of the crew as its author (T-2441, D-658).';

-- Down Migration

DROP TRIGGER audit_log_no_robot ON audit_log;

DROP TABLE crew_action;
DROP TABLE crew_contact;
DROP TABLE crew_persona;
DROP TABLE crew_member;
DROP FUNCTION refuse_crew_action_change();
