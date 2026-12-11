-- Up Migration
-- T-2100: T-2070 added the condition `http_5xx`, and the key check from
-- 1765700000000_watchdog-candidate-key.sql admits only `[a-z_]` before the
-- colon. The first tick that read the API's 5xx share raised a check
-- violation, and every tick since 2026-12-09 has thrown before recording
-- anything: no condition moved, no alert was raised or recovered. The prefix
-- now also admits digits; the suffix is unchanged. A spec
-- (watchdog/condition-key.spec.ts) checks every key the conditions write
-- against the newest form of this check, so the next new key cannot repeat it.

SET LOCAL lock_timeout = '5s';
ALTER TABLE watchdog_condition DROP CONSTRAINT watchdog_condition_key;
ALTER TABLE watchdog_condition
  ADD CONSTRAINT watchdog_condition_key CHECK (key ~ '^[a-z0-9_]+(:[a-z0-9_.@-]+)?$');

-- Down Migration

SET LOCAL lock_timeout = '5s';
DELETE FROM watchdog_condition WHERE key !~ '^[a-z_]+(:[a-z0-9_.@-]+)?$';
ALTER TABLE watchdog_condition DROP CONSTRAINT watchdog_condition_key;
ALTER TABLE watchdog_condition
  ADD CONSTRAINT watchdog_condition_key CHECK (key ~ '^[a-z_]+(:[a-z0-9_.@-]+)?$');
