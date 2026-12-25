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
     AND c.relname <> 'schema_migration'
     AND NOT (has_table_privilege(c.oid, 'SELECT') AND has_table_privilege(c.oid, 'INSERT')
              AND has_table_privilege(c.oid, 'UPDATE') AND has_table_privilege(c.oid, 'DELETE'));
  IF short IS NOT NULL THEN
    RAISE EXCEPTION 'the role cannot write: %', short;
  END IF;

  IF (SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls
        FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'the role holds an administrator''s attribute';
  END IF;
  SELECT string_agg(c.oid::regclass::text, ', ') INTO short
    FROM pg_class c
   WHERE c.relnamespace IN ('public'::regnamespace, 'training'::regnamespace)
     AND c.relkind IN ('r', 'p')
     AND (pg_has_role(current_user, c.relowner, 'USAGE') OR has_table_privilege(c.oid, 'TRUNCATE')
          OR has_table_privilege(c.oid, 'TRIGGER'));
  IF short IS NOT NULL THEN
    RAISE EXCEPTION 'the role may change the structure of: %', short;
  END IF;
  IF has_schema_privilege('public', 'CREATE') OR has_table_privilege('schema_migration', 'INSERT') THEN
    RAISE EXCEPTION 'the role may create in public or write the migrations'' record';
  END IF;

  -- And by trying it: the guard of an append-only table stays on.
  BEGIN
    EXECUTE 'ALTER TABLE audit_log DISABLE TRIGGER ALL';
    RAISE EXCEPTION 'the role took the guard off audit_log';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$$;
ROLLBACK;
SELECT 'ok: ' || current_user || ' reads and writes rows and cannot change the structure';
