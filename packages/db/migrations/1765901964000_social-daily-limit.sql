-- Up Migration
-- T-2276 (D-567): how many social posts go out a day, chosen by a person.
--
-- `social_daily_limit`, one row a network as `social_automation` has one a
-- kind: the most posts a network's Europe/London day takes. A ceiling, never
-- a target. Two to five: the day has five slots (D-427, `social_post.slot`),
-- which stay the outer bound here and in the code. Every change names its
-- person and reason and is audited by the API (`social.daily_limit`, rule 10).
--
-- `social_day_match`, what a day's matches are ordered by (competition,
-- knockout, news stories, kick-off), written once a London day by the drafting
-- job, so a story published at noon does not reorder the day. A match that
-- joined the day after that is `late` and stands after the others. Pruned
-- after 90 days by its own writer.
--
-- `social_network_state`, whether the network could be posted to when the job
-- last had something to post, and since when: X was disconnected in Buffer
-- from 2026-12-18 and nothing said so.

SET LOCAL lock_timeout = '5s';

CREATE TABLE social_daily_limit (
  network          text PRIMARY KEY,
  daily_limit      smallint NOT NULL,
  changed_at       timestamptz,
  changed_by       uuid REFERENCES console_user (id) ON DELETE RESTRICT,
  changed_by_name  text,
  reason           text,
  CONSTRAINT social_daily_limit_network CHECK (network IN ('x', 'instagram')),
  CONSTRAINT social_daily_limit_range CHECK (daily_limit BETWEEN 2 AND 5),
  CONSTRAINT social_daily_limit_change_named CHECK (
    (changed_at IS NULL AND changed_by IS NULL AND changed_by_name IS NULL AND reason IS NULL)
    OR (changed_at IS NOT NULL AND changed_by IS NOT NULL AND changed_by_name IS NOT NULL
        AND reason IS NOT NULL AND btrim(reason) <> '')
  )
);

INSERT INTO social_daily_limit (network, daily_limit) VALUES ('x', 4), ('instagram', 2);

COMMENT ON TABLE social_daily_limit IS
  'The most posts a network''s Europe/London day takes, one row a network (T-2276, D-567). A ceiling, not a target; the verdict of a published forecast may exceed it, up to the five slots.';

CREATE TABLE social_day_match (
  fixture_id        uuid NOT NULL REFERENCES fixture (id) ON DELETE CASCADE,
  day               date NOT NULL,
  competition_rank  integer,
  knockout          boolean NOT NULL,
  stories           integer NOT NULL CHECK (stories >= 0),
  kick_off          timestamptz NOT NULL,
  late              boolean NOT NULL,
  frozen_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (fixture_id, day)
);

CREATE INDEX social_day_match_day_idx ON social_day_match (day);

COMMENT ON TABLE social_day_match IS
  'What a London day''s matches are ordered by for the social posts, frozen once a day (T-2276, D-567). late: joined after the day was frozen, so after the others. Pruned after 90 days by its own writer.';

CREATE TABLE social_network_state (
  network     text PRIMARY KEY CHECK (network IN ('x', 'instagram')),
  reason      text CHECK (reason IN ('not_set', 'unreadable', 'rejected', 'paused', 'channel_none',
                                     'channel_many', 'channel_paused', 'channel_unread')),
  since       timestamptz NOT NULL,
  checked_at  timestamptz NOT NULL CHECK (checked_at >= since)
);

COMMENT ON TABLE social_network_state IS
  'Whether a network could be posted to when the job last had something to post (T-2276, D-567): reason NULL is ready, since is when that was first seen. No row: never asked.';

-- Down Migration

DROP TABLE social_network_state;
DROP TABLE social_day_match;
DROP TABLE social_daily_limit;
