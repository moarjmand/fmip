-- The practice command's own database role (T-2506, D-665). Run by deploy/app-role.sh
-- as the owner; safe to run again, after a restore included (a restore drops grants).
-- It reads the past matches and adds rows to three tables of the practice page.
-- It has no password and cannot log in but while scripts/data-jobs/practice.sh runs.
-- Plain SQL, without psql's own commands: the model's test runs this file too.
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fmip_practice') THEN
    CREATE ROLE fmip_practice;
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO fmip_practice', current_database());
END
$$;

ALTER ROLE fmip_practice WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  CONNECTION LIMIT 2 PASSWORD NULL;
-- No setting of its own, a longer statement or another search path among them.
ALTER ROLE fmip_practice RESET ALL;

-- Whatever it was given before is taken back first: this file is the whole list.
REVOKE ALL ON ALL TABLES IN SCHEMA public, training FROM fmip_practice;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public, training FROM fmip_practice;

GRANT USAGE ON SCHEMA public, training TO fmip_practice;
GRANT SELECT ON fixture, fixture_participant, fixture_score, fixture_stat, fixture_player_stat,
  lineup, season, competition, transfer_listing, training.match, training.team_alias
  TO fmip_practice;
-- For the age of a line-up, and no more of a person.
GRANT SELECT (id, date_of_birth) ON person TO fmip_practice;
-- Which editions a running setting was made on.
GRANT SELECT (id, edition_id) ON practice_run TO fmip_practice;
GRANT SELECT (run_id, ended_at) ON practice_setting TO fmip_practice;
GRANT SELECT, INSERT ON practice_edition, practice_column, practice_coming TO fmip_practice;

-- Nothing above is kept if it may do more than that, by a grant to everybody included.
DO $$
DECLARE
  more text;
BEGIN
  SELECT string_agg(c.oid::regclass::text, ', ' ORDER BY c.oid::regclass::text) INTO more
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
     AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname !~ '^pg_(toast|temp)'
     AND (has_any_column_privilege('fmip_practice', c.oid, 'UPDATE, REFERENCES')
          OR has_table_privilege('fmip_practice', c.oid, 'DELETE, TRUNCATE, TRIGGER')
          OR (has_any_column_privilege('fmip_practice', c.oid, 'INSERT')
              AND c.oid NOT IN ('practice_edition'::regclass, 'practice_column'::regclass,
                                'practice_coming'::regclass)));
  IF more IS NOT NULL THEN
    RAISE EXCEPTION 'the practice role may change: %', more;
  END IF;
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO more
    FROM pg_proc p
   WHERE p.prosecdef AND p.pronamespace IN ('public'::regnamespace, 'training'::regnamespace)
     AND has_function_privilege('fmip_practice', p.oid, 'EXECUTE');
  IF more IS NOT NULL THEN
    RAISE EXCEPTION 'the practice role runs these with their owner''s rights: %', more;
  END IF;
  IF has_schema_privilege('fmip_practice', 'public', 'CREATE')
     OR has_schema_privilege('fmip_practice', 'training', 'CREATE')
     OR has_database_privilege('fmip_practice', current_database(), 'CREATE')
     OR EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member
                 WHERE r.rolname = 'fmip_practice') THEN
    RAISE EXCEPTION 'the practice role may create here, or holds another role''s rights';
  END IF;
END
$$;

COMMIT;
