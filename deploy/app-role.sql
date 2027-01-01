-- The API's own database role (T-2270, D-563). Run by deploy/app-role.sh as the
-- owner; safe to run again, after a restore included (a restore drops grants).
-- The password is read from the environment, so no command line or file holds it.
\set ON_ERROR_STOP on
\getenv app_role APP_DB_USER
\getenv app_password APP_DB_PASSWORD

-- The statement that sets the password is kept out of the query statistics.
SET pg_stat_statements.track = 'none';
SET log_statement = 'none';
SET log_min_duration_statement = -1;
SET log_min_error_statement = 'panic';

BEGIN;

SELECT format('CREATE ROLE %I', :'app_role')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_role')
\gexec

ALTER ROLE :"app_role" WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  PASSWORD :'app_password';

SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), :'app_role')
\gexec

-- A temporary table could stand before one of ours of the same name (T-2462).
SELECT format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', current_database())
\gexec

-- Rows, not structure: no CREATE, TRUNCATE, TRIGGER or ownership, so the
-- append-only guards (T-2262) cannot be taken off from here.
GRANT USAGE ON SCHEMA public, training TO :"app_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"app_role";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"app_role";
GRANT SELECT ON ALL TABLES IN SCHEMA training TO :"app_role";

-- The record of what was migrated is the migrations' own.
REVOKE INSERT, UPDATE, DELETE ON schema_migration FROM :"app_role";

-- The practice page's table and its matches to come are written by the model's own
-- command, as a role of its own (T-2506, practice-role.sql), and only read from here.
REVOKE INSERT, UPDATE, DELETE ON practice_edition, practice_column, practice_coming
  FROM :"app_role";

-- What a later migration creates (it runs as this owner) is granted by itself.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app_role";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO :"app_role";
ALTER DEFAULT PRIVILEGES IN SCHEMA training GRANT SELECT ON TABLES TO :"app_role";

COMMIT;
