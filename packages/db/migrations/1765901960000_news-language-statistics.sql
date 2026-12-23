-- Up Migration

-- ---------------------------------------------------------------------------
-- What the planner believes about a news source's language (T-2261).
--
-- The news pages keep the sources of a reader's languages with
-- `lower(split_part(language, '-', 1)) = ANY (...)`. Postgres keeps no
-- statistics on an expression unless told to, so it assumed 2 of the 399
-- sources match where 391 do, and chose to visit the articles source by
-- source. On a copy of production's news, the English front page's pick of
-- seven days read 210,239 buffers before and 4,567 after; no query changed.
--
-- One small table (399 rows): both statements are immediate.
-- ---------------------------------------------------------------------------
SET LOCAL lock_timeout = '5s';

CREATE STATISTICS news_source_primary_language_stat
  ON (lower(split_part(language, '-', 1))) FROM news_source;
ANALYZE news_source;

-- Down Migration

SET LOCAL lock_timeout = '5s';
DROP STATISTICS news_source_primary_language_stat;
