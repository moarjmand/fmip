-- Up Migration
-- The clean runs of the social posts, counted again (T-2495, D-660).
--
-- Until now a post the network answered late ended its kind's run, although it
-- had gone out: seven posts from 14 to 31 December 2026, each found in Buffer's
-- list five minutes later. The rule is now that such a post counts as what it
-- turned out to be, so the counts it cost are given back, worked out from
-- `console_audit` alone: a kind's published, unedited posts since its last
-- edit, rejection, refusal by the network, edited post that went out, or post
-- nobody settled within an hour of its claim. A count is only ever raised here,
-- never a level: making a kind automatic stays the owner's own act (D-427).
--
-- Each count that changes leaves its audit row, with what it was before.

SET LOCAL lock_timeout = '5s';

-- First, on its own: every act that moves a run holds its kind's row, so what
-- the next statement reads is complete.
SELECT 1 FROM social_automation ORDER BY kind FOR UPDATE;

WITH act AS (
  SELECT p.kind, a.created_at,
         CASE
           WHEN a.action IN ('social.edit', 'social.reject') THEN 'ends'
           WHEN a.next ->> 'state' = 'refused'
                AND (a.action = 'social.settle' OR a.reason = 'the network refused it') THEN 'ends'
           WHEN a.next ->> 'state' = 'published' THEN
             CASE WHEN p.edited_from IS NULL THEN 'counts' ELSE 'ends' END
         END AS effect
    FROM console_audit a
    JOIN social_post p ON p.id::text = a.target_id
   WHERE a.target_type = 'social_post'
     AND a.action IN ('social.finish', 'social.settle', 'social.edit', 'social.reject')
  UNION ALL
  -- Unanswered an hour after its claim is an error, whatever it turned out to be later.
  SELECT p.kind, p.claimed_at + interval '1 hour', 'ends'
    FROM console_audit a
    JOIN social_post p ON p.id::text = a.target_id
   WHERE a.target_type = 'social_post' AND a.action = 'social.finish'
     AND a.next ->> 'state' = 'unknown' AND p.claimed_at < now() - interval '1 hour'
     AND NOT EXISTS (SELECT 1 FROM console_audit s
                      WHERE s.target_type = 'social_post' AND s.target_id = a.target_id
                        AND s.action = 'social.settle' AND s.created_at > a.created_at
                        AND s.created_at <= p.claimed_at + interval '1 hour')
), run AS (
  SELECT c.kind, count(*)::int AS clean
    FROM act c
   WHERE c.effect = 'counts'
     AND NOT EXISTS (SELECT 1 FROM act e
                      WHERE e.kind = c.kind AND e.effect = 'ends' AND e.created_at >= c.created_at)
   GROUP BY c.kind
), before AS (
  SELECT kind, clean_run FROM social_automation
), raised AS (
  UPDATE social_automation s
     SET clean_run = r.clean
    FROM run r JOIN before b ON b.kind = r.kind
   WHERE s.kind = r.kind AND r.clean > b.clean_run
  RETURNING s.kind, b.clean_run AS was, s.clean_run AS now
)
INSERT INTO console_audit (actor_name, action, target_type, target_id, reason, previous, next)
SELECT 'automation', 'social.recount', 'social_automation', kind,
       'posts answered late had gone out, so they count as clean (D-660)',
       jsonb_build_object('clean_run', was), jsonb_build_object('clean_run', now)
  FROM raised;

-- Down Migration

-- Nothing is taken back: the counts are the data's own, and what each was
-- before stands in its `social.recount` row.
SELECT 1;
