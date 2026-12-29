-- Up Migration
-- T-2094: when a fixture's player statistics were last confirmed by an answer
-- that carried them, as `fixture_stat_check` says for the teams' (T-1782,
-- D-382). `fixture_player_stat.updated_at` alone moves only with a figure, so
-- at every half-time interval the player table would say "may be behind" while
-- the asks go on.
--
-- Its own table, not a column beside the teams' time: an answer can carry one
-- list without the other, and each time moves only with its own.
SET LOCAL lock_timeout = '5s';
CREATE TABLE fixture_player_stat_check (
  fixture_id uuid PRIMARY KEY REFERENCES fixture (id) ON DELETE CASCADE,
  checked_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE fixture_player_stat_check IS
  'The newest provider answer that carried this fixture''s player statistics (T-2094); the match page''s "Player table updated" time.';

-- Down Migration

DROP TABLE fixture_player_stat_check;
