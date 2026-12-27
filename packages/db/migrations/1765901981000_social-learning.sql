-- Up Migration
-- T-2333 (D-602): what the team learns from its social posts, written down by
-- the console's own people. Nothing here changes what is posted.
--
-- `social_post_mark`, one person's word on a published post: good or weak, and
-- what made it so. One a person a post; it may be changed or taken back.
--
-- `social_experiment`, one change tried on a network from a day to a day, with
-- what is expected of it written before it starts. What was planned is never
-- changed after (a trigger holds it): only its end and its conclusion are
-- added, once. One under way a network, so two changes are never read as one.
--
-- `social_follower_count`, a network's followers as a person read them off its
-- own page on a day. Typed, because no source we have gives them (D-600).
--
-- Every change is audited by the API with who, when, why and the value before
-- (`social_learning.mark`, `social_learning.unmark`, `social_learning.experiment_start`,
-- `social_learning.experiment_end`, `social_learning.followers`; rule 10).

SET LOCAL lock_timeout = '5s';

CREATE TABLE social_post_mark (
  post_id      uuid NOT NULL REFERENCES social_post (id) ON DELETE RESTRICT,
  person       uuid NOT NULL REFERENCES console_user (id) ON DELETE RESTRICT,
  person_name  text NOT NULL CHECK (btrim(person_name) <> ''),
  verdict      text NOT NULL CHECK (verdict IN ('good', 'weak')),
  about        text NOT NULL CHECK (about IN ('match', 'angle', 'caption', 'readability',
                                              'clip_pace', 'timing', 'wrong_fact')),
  note         text CHECK (btrim(note) <> '' AND char_length(note) <= 500),
  marked_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, person)
);

COMMENT ON TABLE social_post_mark IS
  'One console person''s word on a published social post and what made it so (T-2333, D-602). Changeable; each change is in console_audit.';

CREATE TABLE social_experiment (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  network          text NOT NULL CHECK (network IN ('x', 'instagram')),
  title            text NOT NULL CHECK (btrim(title) <> '' AND char_length(title) <= 120),
  change           text NOT NULL CHECK (btrim(change) <> '' AND char_length(change) <= 1000),
  expected         text NOT NULL CHECK (btrim(expected) <> '' AND char_length(expected) <= 1000),
  -- London days, both included.
  from_day         date NOT NULL,
  until_day        date NOT NULL,
  started_by       uuid NOT NULL REFERENCES console_user (id) ON DELETE RESTRICT,
  started_by_name  text NOT NULL CHECK (btrim(started_by_name) <> ''),
  created_at       timestamptz NOT NULL DEFAULT now(),
  ended_at         timestamptz,
  ended_by         uuid REFERENCES console_user (id) ON DELETE RESTRICT,
  ended_by_name    text,
  conclusion       text CHECK (btrim(conclusion) <> '' AND char_length(conclusion) <= 1000),
  CONSTRAINT social_experiment_days CHECK (until_day - from_day BETWEEN 6 AND 55),
  CONSTRAINT social_experiment_end_named CHECK (
    num_nonnulls(ended_at, ended_by, ended_by_name, conclusion) IN (0, 4)
  )
);

CREATE UNIQUE INDEX social_experiment_one_open ON social_experiment (network) WHERE ended_at IS NULL;

CREATE FUNCTION social_experiment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'social_experiment is a record: end it, never delete it';
  END IF;
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'this experiment has ended: nothing of it changes';
  END IF;
  IF (NEW.id, NEW.network, NEW.title, NEW.change, NEW.expected, NEW.from_day, NEW.until_day,
      NEW.started_by, NEW.started_by_name, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.network, OLD.title, OLD.change, OLD.expected, OLD.from_day, OLD.until_day,
      OLD.started_by, OLD.started_by_name, OLD.created_at) THEN
    RAISE EXCEPTION 'what an experiment set out to try is never changed';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER social_experiment_guard
  BEFORE UPDATE OR DELETE ON social_experiment
  FOR EACH ROW EXECUTE FUNCTION social_experiment_guard();
CREATE TRIGGER social_experiment_no_truncate
  BEFORE TRUNCATE ON social_experiment
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

COMMENT ON TABLE social_experiment IS
  'One change tried on a network between two London days, and what was expected, written before it (T-2333, D-602). Its plan never changes; its end is added once. One open a network.';

CREATE TABLE social_follower_count (
  network     text NOT NULL CHECK (network IN ('x', 'instagram')),
  day         date NOT NULL,
  followers   integer NOT NULL CHECK (followers >= 0),
  typed_by    uuid NOT NULL REFERENCES console_user (id) ON DELETE RESTRICT,
  typed_by_name text NOT NULL CHECK (btrim(typed_by_name) <> ''),
  typed_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (network, day)
);

COMMENT ON TABLE social_follower_count IS
  'A network''s followers as a console person read them off its page on a London day (T-2333, D-602). An aggregate count, never who. A correction is in console_audit.';

-- What one console person may write here in a clock hour, counted from their
-- own `console_audit` rows.
INSERT INTO rate_limit (action, per_hour) VALUES ('console_social_learning', 60)
ON CONFLICT (action) DO NOTHING;

-- Down Migration

DELETE FROM rate_limit WHERE action = 'console_social_learning';
DROP TABLE social_follower_count;
DROP TABLE social_experiment;
DROP FUNCTION social_experiment_guard();
DROP TABLE social_post_mark;
