-- Run by deploy/app-role.sh as the API's role: it can do its work, and cannot
-- change the structure. Everything is rolled back; any failure stops the script.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '3s';
DO $$
DECLARE
  short text;
BEGIN
  SELECT string_agg(c.oid::regclass::text, ', ') INTO short
    FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
     AND c.relname NOT IN ('schema_migration', 'practice_edition', 'practice_column',
                           'practice_coming')
     AND NOT (has_table_privilege(c.oid, 'SELECT') AND has_table_privilege(c.oid, 'INSERT')
              AND has_table_privilege(c.oid, 'UPDATE') AND has_table_privilege(c.oid, 'DELETE'));
  IF short IS NOT NULL THEN
    RAISE EXCEPTION 'the role cannot write: %', short;
  END IF;

  SELECT string_agg(c.oid::regclass::text, ', ') INTO short
    FROM pg_class c
   WHERE (c.relnamespace = 'public'::regnamespace AND c.relkind = 'S'
          AND NOT has_sequence_privilege(c.oid, 'USAGE'))
      OR (c.relnamespace IN ('public'::regnamespace, 'training'::regnamespace)
          AND c.relkind IN ('r', 'p', 'v', 'm') AND NOT has_table_privilege(c.oid, 'SELECT'));
  IF short IS NOT NULL THEN
    RAISE EXCEPTION 'the role cannot read or number: %', short;
  END IF;

  IF (SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls
        FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'the role holds an administrator''s attribute';
  END IF;
  -- No other role's rights, those SET ROLE would bring included.
  IF EXISTS (SELECT 1 FROM pg_auth_members
              WHERE member = (SELECT oid FROM pg_roles WHERE rolname = current_user)) THEN
    RAISE EXCEPTION 'the role is a member of another role';
  END IF;
  -- The settings and functions that would go round the guards or read files.
  IF has_parameter_privilege('session_replication_role', 'SET')
     OR has_function_privilege('pg_read_file(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'the role may switch triggers off or read the server''s files';
  END IF;
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO short
    FROM pg_proc p
   WHERE p.prosecdef AND p.pronamespace IN ('public'::regnamespace, 'training'::regnamespace)
     AND has_function_privilege(p.oid, 'EXECUTE');
  IF short IS NOT NULL THEN
    RAISE EXCEPTION 'the role runs these with their owner''s rights: %', short;
  END IF;
  SELECT string_agg(c.oid::regclass::text, ', ') INTO short
    FROM pg_class c
   WHERE c.relnamespace IN ('public'::regnamespace, 'training'::regnamespace)
     AND c.relkind IN ('r', 'p')
     AND (pg_has_role(current_user, c.relowner, 'MEMBER') OR has_table_privilege(c.oid, 'TRUNCATE')
          OR has_table_privilege(c.oid, 'TRIGGER')
          OR (c.relnamespace = 'training'::regnamespace
              AND has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE')));
  IF short IS NOT NULL THEN
    RAISE EXCEPTION 'the role may change the structure of: %', short;
  END IF;
  IF has_schema_privilege('public', 'CREATE') OR has_schema_privilege('training', 'CREATE')
     OR has_database_privilege(current_database(), 'CREATE, TEMPORARY')
     OR has_table_privilege('schema_migration', 'INSERT, UPDATE, DELETE') THEN
    RAISE EXCEPTION 'the role may create here or write the migrations'' record';
  END IF;
  IF has_table_privilege('practice_edition', 'INSERT, UPDATE, DELETE')
     OR has_table_privilege('practice_column', 'INSERT, UPDATE, DELETE')
     OR has_table_privilege('practice_coming', 'INSERT, UPDATE, DELETE') THEN
    RAISE EXCEPTION 'the role may write what the practice command alone writes';
  END IF;

  -- And by trying it: the guard of an append-only table stays on. USER, not
  -- ALL: the foreign keys' triggers would refuse ALL to an owner too.
  BEGIN
    EXECUTE 'ALTER TABLE audit_log DISABLE TRIGGER USER';
    RAISE EXCEPTION 'the role took the guard off audit_log';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$$;
ROLLBACK;
SELECT 'ok: ' || current_user || ' reads and writes rows and cannot change the structure';
