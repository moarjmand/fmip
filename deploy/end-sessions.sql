-- End members' open sessions at once (T-1998): the first step of
-- docs/19-launch-runbook.md §12, a security incident. It WRITES: the
-- maintainer runs it on the server (the runbook has the command), never an agent.
--
--   :'by'      the username of an active administrator: the audit row's actor (rule 10)
--   :'member'  one member's username, or * for every member (administrators too)
--   :'reason'  why, one line: the audit row's reason
--
-- One statement, so all or nothing. Every session not yet revoked or expired
-- gets revoked_at = now(), which every request checks (findSessionUser in the
-- identity store): the next request is signed out, and an open chat socket
-- closes at its next check, within 30 seconds. One audit_log row,
-- `session.revoked`, records who, when, why and how many were open (target
-- `session`/`all`, or `user`/<id> for one member, which then shows on that
-- member's admin page). An actor who is not an active administrator, or a
-- member not found, changes nothing and writes nothing.
--
-- Prints one line:  ENDED <n> session(s) of <m> member(s); audit_log <id>
--               or  NOTHING CHANGED: <why>; no session was ended, nothing was written.
-- apps/api/src/deploy-safety.spec.ts runs it on the migrated schema.
WITH actor AS (
  SELECT u.id
    FROM user_account u
   WHERE u.username = :'by'
     AND u.status = 'active'
     AND EXISTS (SELECT 1 FROM user_role r WHERE r.user_id = u.id AND r.role = 'admin')
),
target AS (
  SELECT u.id FROM user_account u WHERE :'member' <> '*' AND u.username = :'member'
),
ended AS (
  UPDATE session s
     SET revoked_at = now()
   WHERE s.revoked_at IS NULL
     AND s.expires_at > now()
     AND EXISTS (SELECT 1 FROM actor)
     AND (:'member' = '*' OR s.user_id IN (SELECT t.id FROM target t))
  RETURNING s.user_id
),
logged AS (
  INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
  SELECT a.id,
         'session.revoked',
         CASE WHEN :'member' = '*' THEN 'session' ELSE 'user' END,
         CASE WHEN :'member' = '*' THEN 'all' ELSE (SELECT t.id::text FROM target t) END,
         :'reason',
         jsonb_build_object('open_sessions', (SELECT count(*) FROM ended),
                            'members', (SELECT count(DISTINCT e.user_id) FROM ended e)),
         jsonb_build_object('open_sessions', 0)
    FROM actor a
   WHERE :'member' = '*' OR EXISTS (SELECT 1 FROM target)
  RETURNING id, previous
)
SELECT 'ENDED ' || (l.previous->>'open_sessions') || ' session(s) of '
       || (l.previous->>'members') || ' member(s); audit_log ' || l.id
  FROM logged l
UNION ALL
SELECT 'NOTHING CHANGED: '
       || CASE WHEN NOT EXISTS (SELECT 1 FROM actor)
               THEN :'by' || ' is not an active administrator'
               ELSE 'no member is named ' || :'member' END
       || '; no session was ended, nothing was written.'
 WHERE NOT EXISTS (SELECT 1 FROM logged);
