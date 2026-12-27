-- Up Migration
-- T-2331 (D-600): how our social posts were received, read once or twice a day
-- from the service that sends them, and kept.
--
-- `social_insight_switch`, one row: reading is off until a console person turns
-- it on, with a reason (the change is audited by the API, rule 10).
--
-- `social_post_reading`, one row for each time the provider took a post's
-- counts from its network. A row is never changed: a post's count on its
-- seventh day must read the same next month. A column is NULL when the network
-- does not offer that count for the post, never zero (rule 3); a 0 is the
-- provider's 0, which may also mean "not reported". Rows may be deleted: a
-- person deletes everything read in one action, and rows older than 25 months
-- are pruned by their own writer.
--
-- `social_post_reading_check`, what the last run found of a post, so "no
-- counts yet" and "the provider does not list it" are told apart from "never
-- asked".
--
-- `social_insight_run`, one row a run: when, what came of it as a closed word,
-- and what it cost in requests. Written before anything is asked, with the most
-- it may cost, and settled after: a run that never came back is counted at its
-- most, so the day's ceiling holds whatever happens to it. Pruned after 90 days
-- by its own writer.

SET LOCAL lock_timeout = '5s';

CREATE TABLE social_insight_switch (
  id               boolean PRIMARY KEY DEFAULT true CHECK (id),
  reading_on       boolean NOT NULL DEFAULT false,
  changed_at       timestamptz,
  changed_by       uuid REFERENCES console_user (id) ON DELETE RESTRICT,
  changed_by_name  text,
  reason           text,
  -- On is a person's doing, always.
  CONSTRAINT social_insight_switch_change_named CHECK (
    (NOT reading_on AND changed_at IS NULL AND changed_by IS NULL AND changed_by_name IS NULL
     AND reason IS NULL)
    OR (changed_at IS NOT NULL AND changed_by IS NOT NULL AND changed_by_name IS NOT NULL
        AND reason IS NOT NULL AND btrim(reason) <> '')
  )
);

INSERT INTO social_insight_switch (id) VALUES (true);

COMMENT ON TABLE social_insight_switch IS
  'Whether the social posts'' counts are read from the provider (T-2331, D-600). One row; off until a console person turns it on.';

CREATE TABLE social_post_reading (
  post_id         uuid NOT NULL REFERENCES social_post (id) ON DELETE RESTRICT,
  source          text NOT NULL CHECK (source IN ('buffer')),
  as_of           timestamptz NOT NULL,
  read_at         timestamptz NOT NULL,
  reach           bigint CHECK (reach >= 0),
  impressions     bigint CHECK (impressions >= 0),
  views           bigint CHECK (views >= 0),
  likes           bigint CHECK (likes >= 0),
  comments        bigint CHECK (comments >= 0),
  shares          bigint CHECK (shares >= 0),
  reposts         bigint CHECK (reposts >= 0),
  saves           bigint CHECK (saves >= 0),
  clicks          bigint CHECK (clicks >= 0),
  follows         bigint CHECK (follows >= 0),
  watch_avg_ms    bigint CHECK (watch_avg_ms >= 0),
  watch_total_ms  bigint CHECK (watch_total_ms >= 0),
  PRIMARY KEY (post_id, source, as_of),
  -- The provider's clock may run a little ahead of ours, never a day.
  CONSTRAINT social_post_reading_not_ahead CHECK (as_of <= read_at + interval '15 minutes')
);

CREATE INDEX social_post_reading_as_of_idx ON social_post_reading (as_of);

CREATE TRIGGER social_post_reading_fixed
  BEFORE UPDATE ON social_post_reading FOR EACH ROW EXECUTE FUNCTION refuse_change();

COMMENT ON TABLE social_post_reading IS
  'A post''s counts as the provider took them from the network at as_of (T-2331, D-600). NULL: the network does not offer that count for the post. Aggregate counts only. Never changed; deleted by a person''s action or after 25 months.';

CREATE TABLE social_post_reading_check (
  post_id     uuid NOT NULL REFERENCES social_post (id) ON DELETE RESTRICT,
  source      text NOT NULL CHECK (source IN ('buffer')),
  checked_at  timestamptz NOT NULL,
  found       text NOT NULL CHECK (found IN ('read', 'none_yet', 'undated', 'not_listed')),
  PRIMARY KEY (post_id, source)
);

COMMENT ON TABLE social_post_reading_check IS
  'What the last successful run found of a post (T-2331, D-600): its counts, none yet, counts with no usable time, or not in the provider''s list. No row: never asked.';

CREATE TABLE social_insight_run (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source        text NOT NULL CHECK (source IN ('buffer')),
  at            timestamptz NOT NULL,
  finished_at   timestamptz CHECK (finished_at >= at),
  refusal       text CHECK (refusal IN ('not_set', 'unreadable', 'rejected', 'no_permission',
                                        'paused', 'unreachable', 'refused', 'unexpected')),
  http_status   smallint CHECK (http_status BETWEEN 100 AND 599),
  requests      smallint NOT NULL CHECK (requests >= 0),
  posts_asked   integer NOT NULL CHECK (posts_asked >= 0),
  posts_read    integer NOT NULL CHECK (posts_read BETWEEN 0 AND posts_asked),
  readings_new  integer NOT NULL CHECK (readings_new BETWEEN 0 AND posts_read),
  dropped       integer NOT NULL CHECK (dropped >= 0),
  CONSTRAINT social_insight_run_refused_reads_nothing CHECK (
    refusal IS NULL OR (posts_read = 0 AND readings_new = 0 AND dropped = 0)
  ),
  CONSTRAINT social_insight_run_unfinished_says_nothing CHECK (
    finished_at IS NOT NULL
    OR (refusal IS NULL AND http_status IS NULL AND posts_read = 0 AND readings_new = 0
        AND dropped = 0)
  )
);

CREATE INDEX social_insight_run_at_idx ON social_insight_run (at DESC);

COMMENT ON TABLE social_insight_run IS
  'One run of the social posts'' readings (T-2331, D-600): finished_at NULL: under way, never came back, or reading was turned off meanwhile; requests is then the most it may have cost. Finished with refusal NULL is a good read; otherwise one closed word and the HTTP status, never the provider''s text. Pruned after 90 days by its own writer.';

-- Down Migration

DROP TABLE social_insight_run;
DROP TABLE social_post_reading_check;
DROP TABLE social_post_reading;
DROP TABLE social_insight_switch;
