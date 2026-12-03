-- Up Migration

-- ---------------------------------------------------------------------------
-- A line-up place the feed names but nobody has identified yet (T-2015,
-- D-485, aud-2026-12-03-07).
--
-- `lineup` holds a person (rule 1), so a player the resolver cannot place
-- was skipped and the side showed ten starters with no word why. This keeps
-- the place: the provider's name for him, his role, shirt and position,
-- under the provider's id, and no person -- it is never a profile, a link or
-- a key. Each line-up answer rewrites the side's rows as it rewrites
-- `lineup` (the feed is the whole side, T-539): a player resolved since is
-- written to `lineup` and his row here goes. The match centre lists these
-- places beside the side, unlinked and marked "not yet identified".
--
-- A new table, written from the next line-up answer on: no backfill.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

CREATE TABLE lineup_unidentified (
  participant_id uuid NOT NULL REFERENCES fixture_participant (id) ON DELETE CASCADE,
  provider       text NOT NULL,
  external_id    text NOT NULL,
  name           text NOT NULL,
  role           text NOT NULL,
  shirt_number   smallint,
  position       text,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (participant_id, provider, external_id),
  CONSTRAINT lineup_unidentified_role_check CHECK (role IN ('starter', 'bench')),
  CONSTRAINT lineup_unidentified_shirt_range
    CHECK (shirt_number IS NULL OR shirt_number BETWEEN 1 AND 99),
  CONSTRAINT lineup_unidentified_position_check
    CHECK (position IS NULL OR position IN ('goalkeeper', 'defender', 'midfielder', 'forward')),
  CONSTRAINT lineup_unidentified_name_not_blank CHECK (btrim(name) <> '')
);

COMMENT ON TABLE lineup_unidentified IS
  'T-2015 (D-485): line-up places the feed names whose player is not yet identified; the provider''s name only, never a person.';

-- A match whose two line-ups were filed under each other's team is turned
-- round by `align_lineup_sides` (T-1628, D-294; migration 1765897000000).
-- Its places not yet identified are the same lists' and go with them. The
-- function is otherwise unchanged; the moved places count in `lineup_rows`.
CREATE OR REPLACE FUNCTION align_lineup_sides(fixtures uuid[])
  RETURNS TABLE (turned integer, lineup_rows integer, stat_rows integer, substitutions integer)
  LANGUAGE plpgsql AS $$
DECLARE
  swapped uuid[];
  restat uuid[];
  moved lineup[];
  unplaced lineup_unidentified[];
  unplaced_rows integer;
BEGIN
  turned := 0;
  lineup_rows := 0;
  stat_rows := 0;
  substitutions := 0;

  -- 1. Line-ups that name the other side's players.
  WITH asked AS (
    SELECT DISTINCT a.id FROM unnest(fixtures) AS a(id)
  ), side AS (
    SELECT fp.id AS pid, fp.fixture_id, fp.team_id, o.id AS oid, o.team_id AS oteam
      FROM fixture_participant fp
      JOIN asked ON asked.id = fp.fixture_id
      JOIN fixture_participant o ON o.fixture_id = fp.fixture_id AND o.id <> fp.id
  ), listed AS (
    SELECT s.pid, s.fixture_id, s.team_id, s.oid, s.oteam, l.person_id
      FROM side s
      JOIN lineup l ON l.participant_id = s.pid
  ), history AS (
    SELECT l.person_id, p.team_id, count(*)::integer AS n
      FROM lineup l
      JOIN fixture_participant p ON p.id = l.participant_id
     WHERE l.person_id IN (SELECT person_id FROM listed)
       AND p.team_id IN (SELECT team_id FROM side)
     GROUP BY l.person_id, p.team_id
  ), vote AS (
    SELECT x.pid, x.fixture_id,
           CASE
             -- His other matches: this one names him once for the side
             -- listing him, and for the other only if both lists do.
             WHEN COALESCE(ht.n, 0) - (b.person_id IS NOT NULL)::integer > COALESCE(hm.n, 0) - 1
               THEN 'opp'
             WHEN COALESCE(hm.n, 0) - 1 > COALESCE(ht.n, 0) - (b.person_id IS NOT NULL)::integer
               THEN 'own'
             WHEN t.kind = 'national' AND ot.kind = 'national'
                  AND pe.nationality_id = ot.country_id
                  AND pe.nationality_id IS DISTINCT FROM t.country_id
               THEN 'opp'
             WHEN t.kind = 'national' AND ot.kind = 'national'
                  AND pe.nationality_id = t.country_id
                  AND pe.nationality_id IS DISTINCT FROM ot.country_id
               THEN 'own'
             WHEN mo.person_id IS NOT NULL AND ms.person_id IS NULL THEN 'opp'
             WHEN ms.person_id IS NOT NULL AND mo.person_id IS NULL THEN 'own'
           END AS vote
      FROM listed x
      JOIN person pe ON pe.id = x.person_id
      JOIN team t ON t.id = x.team_id
      JOIN team ot ON ot.id = x.oteam
      LEFT JOIN history hm ON hm.person_id = x.person_id AND hm.team_id = x.team_id
      LEFT JOIN history ht ON ht.person_id = x.person_id AND ht.team_id = x.oteam
      LEFT JOIN lineup b ON b.participant_id = x.oid AND b.person_id = x.person_id
      LEFT JOIN fixture_player_stat ms
        ON ms.participant_id = x.pid AND ms.person_id = x.person_id AND ms.metric = 'minutes'
      LEFT JOIN fixture_player_stat mo
        ON mo.participant_id = x.oid AND mo.person_id = x.person_id AND mo.metric = 'minutes'
  ), tally AS (
    SELECT fixture_id, pid,
           count(*) FILTER (WHERE vote = 'opp') AS opp,
           count(*) FILTER (WHERE vote = 'own') AS own
      FROM vote
     GROUP BY fixture_id, pid
  )
  SELECT array_agg(q.fixture_id) INTO swapped
    FROM (SELECT fixture_id FROM tally
           GROUP BY fixture_id
          HAVING bool_and(opp >= 2 AND own * 4 < opp)) q;

  IF swapped IS NOT NULL THEN
    turned := cardinality(swapped);
    -- Both lists leave and come back exchanged: moved one row at a time, a
    -- shirt number would meet its twin on the other side.
    SELECT array_agg(l) INTO moved
      FROM lineup l
      JOIN fixture_participant fp ON fp.id = l.participant_id
     WHERE fp.fixture_id = ANY(swapped);
    DELETE FROM lineup l
     USING fixture_participant fp
     WHERE fp.id = l.participant_id AND fp.fixture_id = ANY(swapped);
    INSERT INTO lineup (id, participant_id, person_id, role, shirt_number, position, is_captain,
                        grid_row, grid_col, created_at, updated_at)
    SELECT m.id, o.id, m.person_id, m.role, m.shirt_number, m.position, false,
           NULL, NULL, m.created_at, now()
      FROM unnest(moved) AS m
      JOIN fixture_participant s ON s.id = m.participant_id
      JOIN fixture_participant o ON o.fixture_id = s.fixture_id AND o.id <> s.id;
    GET DIAGNOSTICS lineup_rows = ROW_COUNT;
    -- The places not yet identified go with their line-up (T-2015, D-485):
    -- they were the same list's. Taken out and put back like the rows above,
    -- so one id listed on both sides cannot meet its twin; counted with them.
    SELECT array_agg(u) INTO unplaced
      FROM lineup_unidentified u
      JOIN fixture_participant fp ON fp.id = u.participant_id
     WHERE fp.fixture_id = ANY(swapped);
    IF unplaced IS NOT NULL THEN
      DELETE FROM lineup_unidentified u
       USING fixture_participant fp
       WHERE fp.id = u.participant_id AND fp.fixture_id = ANY(swapped);
      INSERT INTO lineup_unidentified (participant_id, provider, external_id, name, role,
                                       shirt_number, position, updated_at)
      SELECT o.id, m.provider, m.external_id, m.name, m.role, m.shirt_number, m.position, now()
        FROM unnest(unplaced) AS m
        JOIN fixture_participant s ON s.id = m.participant_id
        JOIN fixture_participant o ON o.fixture_id = s.fixture_id AND o.id <> s.id;
      GET DIAGNOSTICS unplaced_rows = ROW_COUNT;
      lineup_rows := lineup_rows + unplaced_rows;
    END IF;
  END IF;

  -- 2. Per-player statistics filed under the other side.
  WITH asked AS (
    SELECT DISTINCT a.id FROM unnest(fixtures) AS a(id)
  ), side AS (
    SELECT fp.id AS pid, fp.fixture_id, o.id AS oid
      FROM fixture_participant fp
      JOIN asked ON asked.id = fp.fixture_id
      JOIN fixture_participant o ON o.fixture_id = fp.fixture_id AND o.id <> fp.id
  ), played AS (
    SELECT s.fixture_id, s.pid,
           (mine.person_id IS NOT NULL) AS own,
           (theirs.person_id IS NOT NULL AND mine.person_id IS NULL) AS opp
      FROM side s
      JOIN fixture_player_stat m ON m.participant_id = s.pid AND m.metric = 'minutes'
      LEFT JOIN lineup mine ON mine.participant_id = s.pid AND mine.person_id = m.person_id
      LEFT JOIN lineup theirs ON theirs.participant_id = s.oid AND theirs.person_id = m.person_id
  )
  SELECT array_agg(q.fixture_id) INTO restat
    FROM (SELECT fixture_id
            FROM (SELECT fixture_id, pid,
                         count(*) FILTER (WHERE opp) AS opp,
                         count(*) FILTER (WHERE own) AS own
                    FROM played
                   GROUP BY fixture_id, pid) per_side
           GROUP BY fixture_id
          HAVING bool_and(opp >= 2 AND own * 4 < opp)) q;

  IF restat IS NOT NULL THEN
    UPDATE fixture_player_stat m
       SET participant_id = o.id
      FROM fixture_participant s, fixture_participant o
     WHERE s.id = m.participant_id
       AND s.fixture_id = ANY(restat)
       AND o.fixture_id = s.fixture_id AND o.id <> s.id
       AND EXISTS (SELECT 1 FROM lineup l WHERE l.participant_id = o.id AND l.person_id = m.person_id)
       AND NOT EXISTS (SELECT 1 FROM lineup l WHERE l.participant_id = s.id AND l.person_id = m.person_id)
       AND NOT EXISTS (SELECT 1 FROM fixture_player_stat c
                        WHERE c.participant_id = o.id AND c.person_id = m.person_id
                          AND c.metric = m.metric);
    GET DIAGNOSTICS stat_rows = ROW_COUNT;
  END IF;

  -- 3. A substitution goes with the line-up of the player going off.
  UPDATE incident i
     SET participant_id = o.id
    FROM fixture_participant o
   WHERE i.kind = 'substitution'
     AND i.fixture_id IN (SELECT unnest(fixtures))
     AND o.fixture_id = i.fixture_id AND o.id <> i.participant_id
     AND EXISTS (SELECT 1 FROM lineup l WHERE l.participant_id = o.id AND l.person_id = i.person_id)
     AND NOT EXISTS (SELECT 1 FROM lineup l
                      WHERE l.participant_id = i.participant_id AND l.person_id = i.person_id);
  GET DIAGNOSTICS substitutions = ROW_COUNT;

  RETURN NEXT;
END
$$;

-- Down Migration

-- The function as migration 1765897000000 defined it, then the table.
CREATE OR REPLACE FUNCTION align_lineup_sides(fixtures uuid[])
  RETURNS TABLE (turned integer, lineup_rows integer, stat_rows integer, substitutions integer)
  LANGUAGE plpgsql AS $$
DECLARE
  swapped uuid[];
  restat uuid[];
  moved lineup[];
BEGIN
  turned := 0;
  lineup_rows := 0;
  stat_rows := 0;
  substitutions := 0;

  -- 1. Line-ups that name the other side's players.
  WITH asked AS (
    SELECT DISTINCT a.id FROM unnest(fixtures) AS a(id)
  ), side AS (
    SELECT fp.id AS pid, fp.fixture_id, fp.team_id, o.id AS oid, o.team_id AS oteam
      FROM fixture_participant fp
      JOIN asked ON asked.id = fp.fixture_id
      JOIN fixture_participant o ON o.fixture_id = fp.fixture_id AND o.id <> fp.id
  ), listed AS (
    SELECT s.pid, s.fixture_id, s.team_id, s.oid, s.oteam, l.person_id
      FROM side s
      JOIN lineup l ON l.participant_id = s.pid
  ), history AS (
    SELECT l.person_id, p.team_id, count(*)::integer AS n
      FROM lineup l
      JOIN fixture_participant p ON p.id = l.participant_id
     WHERE l.person_id IN (SELECT person_id FROM listed)
       AND p.team_id IN (SELECT team_id FROM side)
     GROUP BY l.person_id, p.team_id
  ), vote AS (
    SELECT x.pid, x.fixture_id,
           CASE
             -- His other matches: this one names him once for the side
             -- listing him, and for the other only if both lists do.
             WHEN COALESCE(ht.n, 0) - (b.person_id IS NOT NULL)::integer > COALESCE(hm.n, 0) - 1
               THEN 'opp'
             WHEN COALESCE(hm.n, 0) - 1 > COALESCE(ht.n, 0) - (b.person_id IS NOT NULL)::integer
               THEN 'own'
             WHEN t.kind = 'national' AND ot.kind = 'national'
                  AND pe.nationality_id = ot.country_id
                  AND pe.nationality_id IS DISTINCT FROM t.country_id
               THEN 'opp'
             WHEN t.kind = 'national' AND ot.kind = 'national'
                  AND pe.nationality_id = t.country_id
                  AND pe.nationality_id IS DISTINCT FROM ot.country_id
               THEN 'own'
             WHEN mo.person_id IS NOT NULL AND ms.person_id IS NULL THEN 'opp'
             WHEN ms.person_id IS NOT NULL AND mo.person_id IS NULL THEN 'own'
           END AS vote
      FROM listed x
      JOIN person pe ON pe.id = x.person_id
      JOIN team t ON t.id = x.team_id
      JOIN team ot ON ot.id = x.oteam
      LEFT JOIN history hm ON hm.person_id = x.person_id AND hm.team_id = x.team_id
      LEFT JOIN history ht ON ht.person_id = x.person_id AND ht.team_id = x.oteam
      LEFT JOIN lineup b ON b.participant_id = x.oid AND b.person_id = x.person_id
      LEFT JOIN fixture_player_stat ms
        ON ms.participant_id = x.pid AND ms.person_id = x.person_id AND ms.metric = 'minutes'
      LEFT JOIN fixture_player_stat mo
        ON mo.participant_id = x.oid AND mo.person_id = x.person_id AND mo.metric = 'minutes'
  ), tally AS (
    SELECT fixture_id, pid,
           count(*) FILTER (WHERE vote = 'opp') AS opp,
           count(*) FILTER (WHERE vote = 'own') AS own
      FROM vote
     GROUP BY fixture_id, pid
  )
  SELECT array_agg(q.fixture_id) INTO swapped
    FROM (SELECT fixture_id FROM tally
           GROUP BY fixture_id
          HAVING bool_and(opp >= 2 AND own * 4 < opp)) q;

  IF swapped IS NOT NULL THEN
    turned := cardinality(swapped);
    -- Both lists leave and come back exchanged: moved one row at a time, a
    -- shirt number would meet its twin on the other side.
    SELECT array_agg(l) INTO moved
      FROM lineup l
      JOIN fixture_participant fp ON fp.id = l.participant_id
     WHERE fp.fixture_id = ANY(swapped);
    DELETE FROM lineup l
     USING fixture_participant fp
     WHERE fp.id = l.participant_id AND fp.fixture_id = ANY(swapped);
    INSERT INTO lineup (id, participant_id, person_id, role, shirt_number, position, is_captain,
                        grid_row, grid_col, created_at, updated_at)
    SELECT m.id, o.id, m.person_id, m.role, m.shirt_number, m.position, false,
           NULL, NULL, m.created_at, now()
      FROM unnest(moved) AS m
      JOIN fixture_participant s ON s.id = m.participant_id
      JOIN fixture_participant o ON o.fixture_id = s.fixture_id AND o.id <> s.id;
    GET DIAGNOSTICS lineup_rows = ROW_COUNT;
  END IF;

  -- 2. Per-player statistics filed under the other side.
  WITH asked AS (
    SELECT DISTINCT a.id FROM unnest(fixtures) AS a(id)
  ), side AS (
    SELECT fp.id AS pid, fp.fixture_id, o.id AS oid
      FROM fixture_participant fp
      JOIN asked ON asked.id = fp.fixture_id
      JOIN fixture_participant o ON o.fixture_id = fp.fixture_id AND o.id <> fp.id
  ), played AS (
    SELECT s.fixture_id, s.pid,
           (mine.person_id IS NOT NULL) AS own,
           (theirs.person_id IS NOT NULL AND mine.person_id IS NULL) AS opp
      FROM side s
      JOIN fixture_player_stat m ON m.participant_id = s.pid AND m.metric = 'minutes'
      LEFT JOIN lineup mine ON mine.participant_id = s.pid AND mine.person_id = m.person_id
      LEFT JOIN lineup theirs ON theirs.participant_id = s.oid AND theirs.person_id = m.person_id
  )
  SELECT array_agg(q.fixture_id) INTO restat
    FROM (SELECT fixture_id
            FROM (SELECT fixture_id, pid,
                         count(*) FILTER (WHERE opp) AS opp,
                         count(*) FILTER (WHERE own) AS own
                    FROM played
                   GROUP BY fixture_id, pid) per_side
           GROUP BY fixture_id
          HAVING bool_and(opp >= 2 AND own * 4 < opp)) q;

  IF restat IS NOT NULL THEN
    UPDATE fixture_player_stat m
       SET participant_id = o.id
      FROM fixture_participant s, fixture_participant o
     WHERE s.id = m.participant_id
       AND s.fixture_id = ANY(restat)
       AND o.fixture_id = s.fixture_id AND o.id <> s.id
       AND EXISTS (SELECT 1 FROM lineup l WHERE l.participant_id = o.id AND l.person_id = m.person_id)
       AND NOT EXISTS (SELECT 1 FROM lineup l WHERE l.participant_id = s.id AND l.person_id = m.person_id)
       AND NOT EXISTS (SELECT 1 FROM fixture_player_stat c
                        WHERE c.participant_id = o.id AND c.person_id = m.person_id
                          AND c.metric = m.metric);
    GET DIAGNOSTICS stat_rows = ROW_COUNT;
  END IF;

  -- 3. A substitution goes with the line-up of the player going off.
  UPDATE incident i
     SET participant_id = o.id
    FROM fixture_participant o
   WHERE i.kind = 'substitution'
     AND i.fixture_id IN (SELECT unnest(fixtures))
     AND o.fixture_id = i.fixture_id AND o.id <> i.participant_id
     AND EXISTS (SELECT 1 FROM lineup l WHERE l.participant_id = o.id AND l.person_id = i.person_id)
     AND NOT EXISTS (SELECT 1 FROM lineup l
                      WHERE l.participant_id = i.participant_id AND l.person_id = i.person_id);
  GET DIAGNOSTICS substitutions = ROW_COUNT;

  RETURN NEXT;
END
$$;

DROP TABLE lineup_unidentified;
