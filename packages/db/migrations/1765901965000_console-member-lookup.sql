-- Up Migration
-- The agents console's page of the site's members (T-2288, D-575).
--
-- One ceiling and no table: looking a member up by a whole e-mail address says
-- whether that address has an account, so a console account may ask ten times in
-- a clock hour. The API counts the person's own `console_audit` rows of the
-- hour, as the other console ceilings count theirs; the audit row says that a
-- lookup happened and whom it found, never the address typed.

SET LOCAL lock_timeout = '5s';

INSERT INTO rate_limit (action, per_hour) VALUES ('console_member_lookup', 10)
ON CONFLICT (action) DO NOTHING;

-- Down Migration

DELETE FROM rate_limit WHERE action = 'console_member_lookup';
