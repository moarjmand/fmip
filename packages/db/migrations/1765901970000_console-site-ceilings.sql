-- Up Migration
-- What the agents console changes of the site's settings (T-2304, D-590).
--
-- Two ceilings for a console account, in a clock hour, counted from its own
-- `console_audit` rows: matches put on the home page with a note readers see,
-- and every other change. Pausing the chat or the panels has none: the way to
-- stop something is never refused.

SET LOCAL lock_timeout = '5s';

INSERT INTO rate_limit (action, per_hour) VALUES
  ('console_site_publish', 5),
  ('console_site_change', 20)
ON CONFLICT (action) DO NOTHING;

-- Down Migration

DELETE FROM rate_limit WHERE action IN ('console_site_publish', 'console_site_change');
