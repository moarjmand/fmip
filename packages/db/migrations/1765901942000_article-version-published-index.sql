-- Up Migration

-- migration-check: allow big-table: article_version holds 66k rows on production; the same build inside a rolled-back transaction there finished within the query's measured run (well under a second), T-2183

-- ---------------------------------------------------------------------------
-- Reports published since an instant, readable from an index (T-2183,
-- finding ops-2026-12-12-01). The news list's story pick
-- (`news-read-store.ts`, `Query.publishedSince`) unions the articles fetched
-- since the window's start with those that have a version published since
-- it. With no index on `published_at` the second branch walked every article
-- of every visible source (37k) and probed each one's versions: 133 of the
-- query's 154 ms (EXPLAIN ANALYZE on production, 2026-12-17). The news list
-- was the largest consumer of database time in pg_stat_statements (about
-- 7,500 s in 21 h). With this index the planner starts from the few hundred
-- versions in the window: 34 ms for the same query.
--
-- article_version holds 66k rows; the plain build takes well under a second.
-- Built plainly, not CONCURRENTLY: node-pg-migrate runs every pending
-- migration in one transaction (docs/09-deploy.md section 6).
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

CREATE INDEX article_version_published_idx
  ON article_version (published_at, article_id);

-- Down Migration

SET LOCAL lock_timeout = '5s';

DROP INDEX article_version_published_idx;
