-- Up Migration

-- ---------------------------------------------------------------------------
-- Query statistics (T-2181, ops-2026-12-12-01): the extension's view over the
-- counters Postgres keeps once `shared_preload_libraries` loads it
-- (deploy/docker-compose.prod.yml). Creating it needs no preload; reading it
-- without one raises, and nothing in the application reads it.
-- ---------------------------------------------------------------------------

CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

-- Down Migration

DROP EXTENSION IF EXISTS pg_stat_statements;
