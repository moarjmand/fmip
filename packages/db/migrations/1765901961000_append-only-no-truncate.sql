-- Up Migration

-- ---------------------------------------------------------------------------
-- Every table whose rows refuse DELETE refuses TRUNCATE too (T-2262).
--
-- T-2059 and T-2069 gave the forecasts, the settlements and the casework this
-- guard; the databases' review of 2026-12-24 read the catalogue and found
-- 32 more tables that refuse a DELETE row by row and would still be emptied
-- by one TRUNCATE, which fires no row trigger: the founder's analysis, the
-- rating thresholds, the power index, the report versions, the merges, the
-- social posts, the console's audit and the rest. No code path truncates any
-- table. `append-only-guards.spec.ts` now asks the catalogue for the rule
-- itself, so a table added later is not forgotten.
--
-- Catalogue changes only; each trigger's lock lasts until the commit.
-- ---------------------------------------------------------------------------
SET LOCAL lock_timeout = '5s';

CREATE TRIGGER article_correction_no_truncate
  BEFORE TRUNCATE ON article_correction FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER article_version_no_truncate
  BEFORE TRUNCATE ON article_version FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER audience_no_truncate
  BEFORE TRUNCATE ON audience FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER campaign_no_truncate
  BEFORE TRUNCATE ON campaign FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER campaign_dispatch_no_truncate
  BEFORE TRUNCATE ON campaign_dispatch FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER campaign_dispatch_result_no_truncate
  BEFORE TRUNCATE ON campaign_dispatch_result FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER community_analysis_review_no_truncate
  BEFORE TRUNCATE ON community_analysis_review FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER community_analysis_submission_no_truncate
  BEFORE TRUNCATE ON community_analysis_submission FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER community_analysis_version_no_truncate
  BEFORE TRUNCATE ON community_analysis_version FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER console_audit_no_truncate
  BEFORE TRUNCATE ON console_audit FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER console_canvas_event_no_truncate
  BEFORE TRUNCATE ON console_canvas_event FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER console_checklist_event_no_truncate
  BEFORE TRUNCATE ON console_checklist_event FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER console_checklist_note_no_truncate
  BEFORE TRUNCATE ON console_checklist_note FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER console_request_event_no_truncate
  BEFORE TRUNCATE ON console_request_event FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER contributor_grant_no_truncate
  BEFORE TRUNCATE ON contributor_grant FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER founder_analysis_version_no_truncate
  BEFORE TRUNCATE ON founder_analysis_version FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER match_summary_no_truncate
  BEFORE TRUNCATE ON match_summary FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER member_briefing_no_truncate
  BEFORE TRUNCATE ON member_briefing FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER message_no_truncate
  BEFORE TRUNCATE ON message FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER moderation_suggestion_no_truncate
  BEFORE TRUNCATE ON moderation_suggestion FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER panel_post_no_truncate
  BEFORE TRUNCATE ON panel_post FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER person_merge_no_truncate
  BEFORE TRUNCATE ON person_merge FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER person_merge_moved_no_truncate
  BEFORE TRUNCATE ON person_merge_moved FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER power_index_no_truncate
  BEFORE TRUNCATE ON power_index FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER rating_threshold_version_no_truncate
  BEFORE TRUNCATE ON rating_threshold_version FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER social_automation_no_truncate
  BEFORE TRUNCATE ON social_automation FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER social_post_no_truncate
  BEFORE TRUNCATE ON social_post FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER social_video_no_truncate
  BEFORE TRUNCATE ON social_video FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER team_merge_no_truncate
  BEFORE TRUNCATE ON team_merge FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER team_merge_moved_no_truncate
  BEFORE TRUNCATE ON team_merge_moved FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER translation_check_override_no_truncate
  BEFORE TRUNCATE ON translation_check_override FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER watchdog_event_no_truncate
  BEFORE TRUNCATE ON watchdog_event FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

-- Eight records whose rows may go one by one (a member's erasure, a cascade)
-- and that nothing kept from being emptied at once.
CREATE TRIGGER campaign_send_no_truncate
  BEFORE TRUNCATE ON campaign_send FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER contributor_flag_no_truncate
  BEFORE TRUNCATE ON contributor_flag FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER group_rules_version_no_truncate
  BEFORE TRUNCATE ON group_rules_version FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER match_alert_no_truncate
  BEFORE TRUNCATE ON match_alert FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER platform_rules_acceptance_no_truncate
  BEFORE TRUNCATE ON platform_rules_acceptance FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER platform_rules_version_no_truncate
  BEFORE TRUNCATE ON platform_rules_version FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER retired_username_no_truncate
  BEFORE TRUNCATE ON retired_username FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER story_label_no_truncate
  BEFORE TRUNCATE ON story_label FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

-- The text a member accepted is never rewritten (T-931 published it as
-- insert-only, and nothing held it to that); a new version is a new row.
CREATE TRIGGER platform_rules_version_immutable
  BEFORE UPDATE ON platform_rules_version FOR EACH ROW EXECUTE FUNCTION refuse_change();

-- Down Migration

SET LOCAL lock_timeout = '5s';
DROP TRIGGER platform_rules_version_immutable ON platform_rules_version;
DROP TRIGGER story_label_no_truncate ON story_label;
DROP TRIGGER retired_username_no_truncate ON retired_username;
DROP TRIGGER platform_rules_version_no_truncate ON platform_rules_version;
DROP TRIGGER platform_rules_acceptance_no_truncate ON platform_rules_acceptance;
DROP TRIGGER match_alert_no_truncate ON match_alert;
DROP TRIGGER group_rules_version_no_truncate ON group_rules_version;
DROP TRIGGER contributor_flag_no_truncate ON contributor_flag;
DROP TRIGGER campaign_send_no_truncate ON campaign_send;
DROP TRIGGER watchdog_event_no_truncate ON watchdog_event;
DROP TRIGGER translation_check_override_no_truncate ON translation_check_override;
DROP TRIGGER team_merge_moved_no_truncate ON team_merge_moved;
DROP TRIGGER team_merge_no_truncate ON team_merge;
DROP TRIGGER social_video_no_truncate ON social_video;
DROP TRIGGER social_post_no_truncate ON social_post;
DROP TRIGGER social_automation_no_truncate ON social_automation;
DROP TRIGGER rating_threshold_version_no_truncate ON rating_threshold_version;
DROP TRIGGER power_index_no_truncate ON power_index;
DROP TRIGGER person_merge_moved_no_truncate ON person_merge_moved;
DROP TRIGGER person_merge_no_truncate ON person_merge;
DROP TRIGGER panel_post_no_truncate ON panel_post;
DROP TRIGGER moderation_suggestion_no_truncate ON moderation_suggestion;
DROP TRIGGER message_no_truncate ON message;
DROP TRIGGER member_briefing_no_truncate ON member_briefing;
DROP TRIGGER match_summary_no_truncate ON match_summary;
DROP TRIGGER founder_analysis_version_no_truncate ON founder_analysis_version;
DROP TRIGGER contributor_grant_no_truncate ON contributor_grant;
DROP TRIGGER console_request_event_no_truncate ON console_request_event;
DROP TRIGGER console_checklist_note_no_truncate ON console_checklist_note;
DROP TRIGGER console_checklist_event_no_truncate ON console_checklist_event;
DROP TRIGGER console_canvas_event_no_truncate ON console_canvas_event;
DROP TRIGGER console_audit_no_truncate ON console_audit;
DROP TRIGGER community_analysis_version_no_truncate ON community_analysis_version;
DROP TRIGGER community_analysis_submission_no_truncate ON community_analysis_submission;
DROP TRIGGER community_analysis_review_no_truncate ON community_analysis_review;
DROP TRIGGER campaign_dispatch_result_no_truncate ON campaign_dispatch_result;
DROP TRIGGER campaign_dispatch_no_truncate ON campaign_dispatch;
DROP TRIGGER campaign_no_truncate ON campaign;
DROP TRIGGER audience_no_truncate ON audience;
DROP TRIGGER article_version_no_truncate ON article_version;
DROP TRIGGER article_correction_no_truncate ON article_correction;
