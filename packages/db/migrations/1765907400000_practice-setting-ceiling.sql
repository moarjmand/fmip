-- Up Migration
-- T-2508 (D-662): settings frozen on the console's practice page, an hour a
-- person. There are five places, so more than a few an hour is a mistake.
-- Counted from the person's own `practice.setting_frozen` rows of
-- `console_audit`, in the freeze's transaction; stopping one has no ceiling.

INSERT INTO rate_limit (action, per_hour) VALUES
  ('console_practice_setting', 10)
ON CONFLICT (action) DO NOTHING;

-- Down Migration

DELETE FROM rate_limit WHERE action = 'console_practice_setting';
