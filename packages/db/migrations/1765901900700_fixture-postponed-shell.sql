-- Up Migration

-- ---------------------------------------------------------------------------
-- A postponed shell beside its replay (T-2012, aud-2026-12-02-04, D-482).
--
-- The provider sometimes issues a rescheduled match under a new fixture id
-- and leaves the first one `postponed` for good (Rangers v Aberdeen, Scottish
-- Premiership 2026/27 round 12: api_football 1556699 postponed on 31 October,
-- 1647339 played on 24 November). Both are stored, as the feed has them, and
-- the lists showed the same meeting twice: once postponed, once played.
--
-- `fixture_is_postponed_shell(id)` is true for a `postponed` fixture when the
-- same season holds another fixture of the same round with the same home
-- club and the same away club that is scheduled, live, finished or awarded:
-- that fixture is the meeting, and the postponed one is only its shell.
-- The sides must be the same way round (rev-2026-12-03-01): `leg` is empty
-- on every stored fixture, and a same-round pair with the sides swapped is
-- usually the two legs of a knockout tie (2,468 such pairs on production on
-- 2026-12-03), so a postponed second leg beside its played first leg is a
-- match of its own and stays listed. A
-- postponed fixture with no such twin (a match with no new date yet) is not a
-- shell and stays listed. Nothing is deleted or rewritten: the reads that list
-- matches leave a shell out (the competition's and the team's fixtures, the
-- bracket, the scores page), its own page still opens by id, and the data
-- audit's R8 does not count it (`.claude/skills/data-audit/invariants.sql`
-- holds the same condition inline, so it runs before this is deployed).
-- A round is required: without one nothing says the two are one meeting.
-- ---------------------------------------------------------------------------

CREATE FUNCTION fixture_is_postponed_shell(p_fixture uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1
      FROM fixture f
      JOIN fixture_participant fh ON fh.fixture_id = f.id AND fh.side = 'home'
      JOIN fixture_participant fa ON fa.fixture_id = f.id AND fa.side = 'away'
      JOIN fixture o ON o.season_id = f.season_id AND o.id <> f.id AND o.round = f.round
                    AND o.status IN ('scheduled', 'live', 'finished', 'awarded')
      JOIN fixture_participant oh ON oh.fixture_id = o.id AND oh.side = 'home'
      JOIN fixture_participant oa ON oa.fixture_id = o.id AND oa.side = 'away'
     WHERE f.id = p_fixture
       AND f.status = 'postponed'
       AND f.round IS NOT NULL
       AND oh.team_id = fh.team_id AND oa.team_id = fa.team_id)
$$;

COMMENT ON FUNCTION fixture_is_postponed_shell(uuid) IS
  'T-2012 (D-482): a postponed fixture whose meeting (same season and round, same home and same away club) is held under another fixture that is scheduled, live, finished or awarded. Lists leave it out; nothing deletes it.';

-- Down Migration

DROP FUNCTION fixture_is_postponed_shell(uuid);
