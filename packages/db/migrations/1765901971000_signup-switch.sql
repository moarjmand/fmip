-- Up Migration

-- ---------------------------------------------------------------------------
-- Sign-ups closed from the agents console (T-2308, D-592).
--
-- `signup_switch` holds one row at most: how the console last left sign-ups,
-- by whom, when and why. No row is "open". Sign-ups are closed when this says
-- so or when the server does (`SIGNUPS_CLOSED=on`, D-459), and the row never
-- opens what the server closed.
--
-- Read at every sign-up, with no copy in memory: a row that cannot be read is
-- a sign-up refused, not one let through. Every change writes an `audit_log`
-- row (actor, time, reason, previous value; rule 10) in the writer's
-- transaction. A new table, empty: no backfill.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

CREATE TABLE signup_switch (
  only_row    boolean PRIMARY KEY DEFAULT true,
  closed      boolean NOT NULL,
  reason      text NOT NULL,
  changed_by  uuid NOT NULL REFERENCES user_account (id) ON DELETE RESTRICT,
  changed_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT signup_switch_one_row CHECK (only_row),
  CONSTRAINT signup_switch_reason_not_blank CHECK (btrim(reason) <> '')
);

COMMENT ON TABLE signup_switch IS
  'T-2308 (D-592): sign-ups as the agents console last left them; no row = open, and SIGNUPS_CLOSED on the server closes them whatever this says. History is in audit_log.';

-- Down Migration

DROP TABLE signup_switch;
