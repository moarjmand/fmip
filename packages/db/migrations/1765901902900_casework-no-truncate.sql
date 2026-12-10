-- Up Migration

-- ---------------------------------------------------------------------------
-- The casework records refuse TRUNCATE (T-2069; the security engineer's
-- suggestion in the review of #1064, defence in depth: no code path
-- truncates any table).
--
-- `contributor_grant_event`, `moderation_decision`, `appeal_note`,
-- `sanction` and `appeal_answer` are who decided what about a member, and
-- why (rule 10). The immutable ones refuse UPDATE and DELETE row by row, but
-- a TRUNCATE fires no row trigger, and none of these is referenced by a table
-- T-2059 already guards, so one statement (an injected query, a bad
-- migration, a script) would empty them. Each now refuses it with
-- `refuse_change()`, which works per statement as well as per row, as in
-- `1765901902700_scoring-guards.sql`.
-- ---------------------------------------------------------------------------
SET LOCAL lock_timeout = '5s';

CREATE TRIGGER contributor_grant_event_no_truncate
  BEFORE TRUNCATE ON contributor_grant_event FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER moderation_decision_no_truncate
  BEFORE TRUNCATE ON moderation_decision FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER appeal_note_no_truncate
  BEFORE TRUNCATE ON appeal_note FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER sanction_no_truncate
  BEFORE TRUNCATE ON sanction FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER appeal_answer_no_truncate
  BEFORE TRUNCATE ON appeal_answer FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

-- Down Migration

SET LOCAL lock_timeout = '5s';
DROP TRIGGER appeal_answer_no_truncate ON appeal_answer;
DROP TRIGGER sanction_no_truncate ON sanction;
DROP TRIGGER appeal_note_no_truncate ON appeal_note;
DROP TRIGGER moderation_decision_no_truncate ON moderation_decision;
DROP TRIGGER contributor_grant_event_no_truncate ON contributor_grant_event;
