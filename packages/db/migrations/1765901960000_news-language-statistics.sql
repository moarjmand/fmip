-- Up Migration

-- ---------------------------------------------------------------------------
-- What the planner believes about a news source's language (T-2261).
--
-- The news pages keep the sources a reader may see with `news_visible_to()`,
-- whose body Postgres reads in place: it compares
-- `lower(split_part(language, '-', 1))` with the reader's language. Postgres
-- keeps no statistics on an expression unless told to, so it assumed 2 of the
-- 399 sources match where 391 do, and chose to visit the articles source by
-- source. A change to that function's body needs a look at this object too. On a copy of production's news, the English front page's pick of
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
