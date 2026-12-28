-- The match guard of deploy/rollout.sh (T-1998, the launch weeks of D-459).
--
-- One line per match a rollout must not start under: at least one person has a
-- prediction on it (the site's robots have one on nearly every match, and would
-- refuse nearly every rollout: D-610), and it is live, or it kicks off within the next 30
-- minutes, or it kicked off less than four hours ago and the feed has not
-- marked it ended (still scheduled, live or suspended: a status can trail the
-- pitch by a few minutes, and a match still live four hours after kick-off is
-- a data fault, not a match). No line: nothing to wait for.
--
--   <kick-off, UTC>|<status>|<home> v <away>|<members with a prediction>|<fixture id>
--
-- One SELECT, nothing written. rollout.sh sends it through the compose
-- postgres service in a read-only session with a 10-second statement timeout
-- (and 30 seconds for the whole call); apps/api/src/deploy-safety.spec.ts runs
-- it on the migrated schema.
--
-- It runs BEFORE the migration, so on the schema the live release left, and
-- reads only columns there since the first migrations: fixture(id, kickoff_at,
-- status), fixture_participant(fixture_id, side, team_id), team(id, name),
-- user_prediction(fixture_id, user_id), user_account(id). A release that renames
-- one of them must keep this query working on both schemas, or every rollout of
-- it is refused. The kind of an account (T-2350) is read through `to_jsonb`, so
-- a schema without the column answers "person" for everybody.
WITH near AS (
  SELECT f.id, f.kickoff_at, f.status
    FROM fixture f
   WHERE f.kickoff_at > now() - interval '4 hours'
     AND f.kickoff_at <= now() + interval '30 minutes'
     AND f.status IN ('scheduled', 'live', 'suspended')
)
SELECT to_char(n.kickoff_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC',
       n.status,
       coalesce(home.name, '?') || ' v ' || coalesce(away.name, '?'),
       picks.members,
       n.id
  FROM near n
  JOIN LATERAL (
         SELECT count(*) AS members
           FROM user_prediction p
           JOIN user_account u ON u.id = p.user_id
          WHERE p.fixture_id = n.id AND coalesce(to_jsonb(u) ->> 'kind', 'person') = 'person'
       ) picks ON picks.members > 0
  LEFT JOIN fixture_participant hp ON hp.fixture_id = n.id AND hp.side = 'home'
  LEFT JOIN team home ON home.id = hp.team_id
  LEFT JOIN fixture_participant ap ON ap.fixture_id = n.id AND ap.side = 'away'
  LEFT JOIN team away ON away.id = ap.team_id
 ORDER BY n.kickoff_at, n.id;
