-- Up Migration
-- T-2502 (D-662): runs on the console's practice page of the forecast model, an
-- hour a person. Each is the arithmetic of every past match, on a server with
-- two processors. Counted from the person's own `practice.run` rows of
-- `console_audit`, in the run's transaction.

INSERT INTO rate_limit (action, per_hour) VALUES
  ('console_practice_run', 60)
ON CONFLICT (action) DO NOTHING;

-- Down Migration

DELETE FROM rate_limit WHERE action = 'console_practice_run';
