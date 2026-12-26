-- Up Migration
-- What the agents console does to a site member (T-2289, D-575).
--
-- `member_id` is the site account of the same person. An action on a member is
-- that account's (`audit_log` names a site account, D-046), so a console
-- account without one only reads. It is set on the server's command line with
-- a reason (`link-member`), never by a route. RESTRICT: a site account is
-- never removed, deletion leaves its row (D-094), and one site account stands
-- behind one console account.
--
-- Two ceilings for a console account, in a clock hour, counted from its own
-- `console_audit` rows: whole addresses shown, and changes to members.

SET LOCAL lock_timeout = '5s';

ALTER TABLE console_user
  ADD COLUMN member_id uuid REFERENCES user_account (id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX console_user_one_member ON console_user (member_id)
  WHERE member_id IS NOT NULL;

INSERT INTO rate_limit (action, per_hour) VALUES
  ('console_member_reveal', 5),
  ('console_member_change', 20)
ON CONFLICT (action) DO NOTHING;

-- Down Migration

DELETE FROM rate_limit WHERE action IN ('console_member_reveal', 'console_member_change');

DROP INDEX console_user_one_member;

ALTER TABLE console_user DROP COLUMN member_id;
