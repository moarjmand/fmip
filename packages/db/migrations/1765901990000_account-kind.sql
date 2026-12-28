-- Up Migration
-- An account says whether it is a person or a robot (T-2350, D-610).
--
-- The site's twelve robots are ordinary accounts with a label. They live in
-- the people's tables, so the database says which is which, and refuses an
-- account that is half of each:
--
--   * a person has an e-mail, a country and accepted rules, as before; a robot
--     has none of them, because an invented one would be a false record;
--   * a robot's username is `agent-` and words, and the hyphen is refused to
--     people, so nobody can take a robot's name and a name alone tells;
--   * a robot is shown or hidden (`active`, `suspended`), never deleted;
--   * `kind` never changes: a person's picks never become a robot's.
--
-- A read that counts or lists people selects from the three `person_*` views.
-- They carry every column of their table; a column added to one of the tables
-- is added to its view in the same migration (`account-kind.spec.ts` asks).
--
-- The default makes every account a person, so nothing is filled in. Checks
-- read a table of a few rows; no table is rewritten.

SET LOCAL lock_timeout = '5s';

ALTER TABLE user_account
  ADD COLUMN kind text NOT NULL DEFAULT 'person',
  ALTER COLUMN email DROP NOT NULL,
  ALTER COLUMN country_id DROP NOT NULL,
  ALTER COLUMN accepted_rules_at DROP NOT NULL,
  ALTER COLUMN accepted_rules_version DROP NOT NULL,
  DROP CONSTRAINT user_account_username_format;

ALTER TABLE user_account
  ADD CONSTRAINT user_account_kind_check CHECK (kind IN ('person', 'robot')),
  ADD CONSTRAINT user_account_username_format CHECK (
    CASE WHEN kind = 'robot'
      THEN username ~ '^agent(-[a-z0-9]+)+$' AND char_length(username) <= 30
      ELSE username ~ '^[a-z0-9_]{3,20}$'
    END
  ),
  ADD CONSTRAINT user_account_person_complete CHECK (
    kind <> 'person'
    OR (email IS NOT NULL AND country_id IS NOT NULL
        AND accepted_rules_at IS NOT NULL AND accepted_rules_version IS NOT NULL)
  ),
  ADD CONSTRAINT user_account_robot_bare CHECK (
    kind <> 'robot'
    OR (email IS NULL AND email_verified_at IS NULL AND country_id IS NULL
        AND accepted_rules_at IS NULL AND accepted_rules_version IS NULL
        AND status IN ('active', 'suspended'))
  );

COMMENT ON COLUMN user_account.kind IS
  'person, or robot: one of the site''s own rule-following accounts (T-2350, D-610). Never changes. A read that counts people uses person_account.';

CREATE FUNCTION refuse_kind_change() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'an account stays the kind it was made (%)', OLD.kind
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER user_account_kind_fixed
  BEFORE UPDATE OF kind ON user_account
  FOR EACH ROW WHEN (OLD.kind IS DISTINCT FROM NEW.kind)
  EXECUTE FUNCTION refuse_kind_change();

CREATE VIEW person_account AS
SELECT u.* FROM user_account u WHERE u.kind = 'person';

CREATE VIEW person_prediction AS
SELECT p.*
  FROM user_prediction p
  JOIN user_account u ON u.id = p.user_id AND u.kind = 'person';

CREATE VIEW person_settlement AS
SELECT s.*
  FROM settlement s
  JOIN user_prediction p ON p.id = s.prediction_id
  JOIN user_account u ON u.id = p.user_id AND u.kind = 'person';

COMMENT ON VIEW person_account IS 'The accounts of people: user_account without the robots (T-2350, D-610).';
COMMENT ON VIEW person_prediction IS 'The predictions of people: user_prediction without the robots'' (T-2350, D-610).';
COMMENT ON VIEW person_settlement IS 'The settlements of people''s predictions (T-2350, D-610).';

-- Down Migration

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM user_account WHERE kind = 'robot') THEN
    RAISE EXCEPTION 'robots exist: without the column they would count as people'
      USING ERRCODE = 'restrict_violation';
  END IF;
END;
$$;

DROP VIEW person_settlement;
DROP VIEW person_prediction;
DROP VIEW person_account;

DROP TRIGGER user_account_kind_fixed ON user_account;
DROP FUNCTION refuse_kind_change();

ALTER TABLE user_account
  DROP CONSTRAINT user_account_robot_bare,
  DROP CONSTRAINT user_account_person_complete,
  DROP CONSTRAINT user_account_username_format,
  DROP CONSTRAINT user_account_kind_check;

ALTER TABLE user_account
  ALTER COLUMN accepted_rules_version SET NOT NULL,
  ALTER COLUMN accepted_rules_at SET NOT NULL,
  ALTER COLUMN country_id SET NOT NULL,
  ALTER COLUMN email SET NOT NULL,
  DROP COLUMN kind,
  ADD CONSTRAINT user_account_username_format CHECK (username ~ '^[a-z0-9_]{3,20}$');
