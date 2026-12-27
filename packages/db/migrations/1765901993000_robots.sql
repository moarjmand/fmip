-- Up Migration
-- The robots, their rules, and what each did with a match (T-2358, D-610).
--
-- A robot is an account (T-2350); here stands what an account does not say:
--
--   * `robot`: it is on the list, and whether it acts. It starts stopped, and
--     its account hidden (`suspended`): two switches, none of them on;
--   * `robot_rule`: its rule in words, one row a version. A pick names the
--     version that made it, so a rule is never changed under its record;
--   * `robot_facts`: what was known of a match when the robots looked, once a
--     match, the same for all of them;
--   * `robot_call`: what one robot did with one match: a pick, a pass with its
--     reason, or a miss, when nobody was awake in time. One row, for good.
--
-- The last three are append-only: a robot's pick can be worked out again from
-- its facts and its rule, and neither moves (rules 5 and 8).
--
-- New tables, and one unique key each on `user_account` and `user_prediction`,
-- tables of a few rows.
-- migration-check: allow big-table: user_prediction holds 10 rows on production (2026-12-27); the same key took 52 ms on 112 rows and 0.74 s on 100,000 on a busy PC, T-2358

SET LOCAL lock_timeout = '5s';

-- So that `robot` can say in its key that the account is a robot's, and a
-- call that the prediction is that robot's of that match.
ALTER TABLE user_account ADD CONSTRAINT user_account_id_kind_key UNIQUE (id, kind);
ALTER TABLE user_prediction
  ADD CONSTRAINT user_prediction_id_whose_key UNIQUE (id, user_id, fixture_id);

CREATE TABLE robot (
  user_id    uuid PRIMARY KEY,
  kind       text GENERATED ALWAYS AS ('robot') STORED,
  acting     boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT robot_account_fkey FOREIGN KEY (user_id, kind)
    REFERENCES user_account (id, kind) ON DELETE RESTRICT
);

COMMENT ON TABLE robot IS
  'The site''s robots (T-2358, D-610). acting: it may predict new matches; shown or hidden is the account''s own status.';

CREATE TRIGGER robot_set_updated_at
  BEFORE UPDATE ON robot FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE robot_rule (
  robot_id   uuid NOT NULL REFERENCES robot (user_id) ON DELETE RESTRICT,
  version    integer NOT NULL,
  rule_en    text NOT NULL,
  rule_fa    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (robot_id, version),
  CONSTRAINT robot_rule_version_check CHECK (version > 0),
  CONSTRAINT robot_rule_not_blank CHECK (btrim(rule_en) <> '' AND btrim(rule_fa) <> '')
);

COMMENT ON TABLE robot_rule IS
  'A robot''s rule in words, one row a version (T-2358, D-610). Immutable: a changed rule is a new version.';

CREATE TABLE robot_facts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fixture_id  uuid NOT NULL REFERENCES fixture (id) ON DELETE RESTRICT,
  -- Which facts are gathered, and what each is called: raised when that changes.
  shape       integer NOT NULL,
  facts       jsonb NOT NULL,
  gathered_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT robot_facts_once UNIQUE (fixture_id, shape),
  -- So that a call can say in its key which match its facts are of.
  CONSTRAINT robot_facts_whose UNIQUE (id, fixture_id),
  CONSTRAINT robot_facts_shape_check CHECK (shape > 0),
  CONSTRAINT robot_facts_object CHECK (jsonb_typeof(facts) = 'object')
);

COMMENT ON TABLE robot_facts IS
  'What was known of a match when the robots looked (T-2358, D-610): our own stored results and statistics, never a forecast, an analysis, a consensus or odds. Immutable.';

CREATE TABLE robot_call (
  robot_id      uuid NOT NULL REFERENCES robot (user_id) ON DELETE RESTRICT,
  fixture_id    uuid NOT NULL REFERENCES fixture (id) ON DELETE RESTRICT,
  rule_version  integer NOT NULL,
  outcome       text NOT NULL,
  -- Why it did not pick; a word of the code's list.
  reason        text,
  -- What it said of its pick, when it had something it had not said for a
  -- week: which sentence, and the sentence as it stood in both languages.
  sentence      text,
  said_en       text,
  said_fa       text,
  facts_id      uuid,
  prediction_id uuid UNIQUE,
  called_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (robot_id, fixture_id),
  FOREIGN KEY (robot_id, rule_version) REFERENCES robot_rule (robot_id, version) ON DELETE RESTRICT,
  -- The facts are this match's, and the prediction this robot's of this match.
  CONSTRAINT robot_call_facts_fkey FOREIGN KEY (facts_id, fixture_id)
    REFERENCES robot_facts (id, fixture_id) ON DELETE RESTRICT,
  CONSTRAINT robot_call_prediction_fkey FOREIGN KEY (prediction_id, robot_id, fixture_id)
    REFERENCES user_prediction (id, user_id, fixture_id) ON DELETE RESTRICT,
  CONSTRAINT robot_call_outcome_check CHECK (outcome IN ('picked', 'passed', 'missed')),
  CONSTRAINT robot_call_reason_format CHECK (reason ~ '^[a-z]+(_[a-z]+)*$'),
  CONSTRAINT robot_call_said_whole CHECK (
    num_nonnulls(sentence, said_en, said_fa) = 0
    OR (num_nonnulls(sentence, said_en, said_fa) = 3 AND outcome = 'picked')
  ),
  CONSTRAINT robot_call_whole CHECK (
    CASE outcome
      WHEN 'picked' THEN prediction_id IS NOT NULL AND facts_id IS NOT NULL AND reason IS NULL
      WHEN 'passed' THEN prediction_id IS NULL AND facts_id IS NOT NULL AND reason IS NOT NULL
      ELSE prediction_id IS NULL AND facts_id IS NULL AND reason IS NOT NULL
    END
  )
);

CREATE INDEX robot_call_fixture_idx ON robot_call (fixture_id);
CREATE INDEX robot_call_facts_idx ON robot_call (facts_id);

COMMENT ON TABLE robot_call IS
  'What one robot did with one match (T-2358, D-610): a pick, a pass with its reason, or a miss. One row, immutable.';

CREATE TRIGGER robot_rule_immutable
  BEFORE UPDATE OR DELETE ON robot_rule FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER robot_rule_no_truncate
  BEFORE TRUNCATE ON robot_rule FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER robot_facts_immutable
  BEFORE UPDATE OR DELETE ON robot_facts FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER robot_facts_no_truncate
  BEFORE TRUNCATE ON robot_facts FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER robot_call_immutable
  BEFORE UPDATE OR DELETE ON robot_call FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER robot_call_no_truncate
  BEFORE TRUNCATE ON robot_call FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

-- Down Migration

DROP TABLE robot_call;
DROP TABLE robot_facts;
DROP TABLE robot_rule;
DROP TABLE robot;
ALTER TABLE user_prediction DROP CONSTRAINT user_prediction_id_whose_key;
ALTER TABLE user_account DROP CONSTRAINT user_account_id_kind_key;
