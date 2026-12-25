-- Up Migration
-- T-2264 (D-561): a story is not filed under a club that is not playing when
-- the club's name is a word, a surname or a stadium, or belongs to a club that
-- is playing.
--
-- Read on production on 2026-12-25: 182 stories about Rangers of Glasgow were
-- also filed under another "Rangers", whose last match we hold is of 2023; 92
-- of Lille's under a second "Lille" (last match 2025-08-17), 84 of Valencia's
-- under a second "Valencia" (2022). 63 stories about Andy Burnham, a
-- politician, were filed under Burnham FC, which made them football news; 45
-- about the police under "Police" (2021); 48 under «هوادار» (Havadar), the
-- Persian word for a fan.
--
-- A club is idle at an article's time when we hold no match of it within 180
-- days on either side. Idleness alone does not refuse a link: Saipa, Rosenborg
-- and Havelse are idle here only because we do not carry their leagues, and
-- their stories are theirs. It refuses one when
--   1. another club written by the same name in the same article is not idle, or
--   2. the club is in `news_ambiguous_club`: its name is read as something else.
-- A club of either kind is linked again by itself once we carry its matches.

SET LOCAL lock_timeout = '5s';

CREATE TABLE news_ambiguous_club (
  team_id    uuid PRIMARY KEY,
  reads_as   text NOT NULL CHECK (btrim(reads_as) <> ''),
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE news_ambiguous_club IS
  'Clubs whose name a headline usually writes as something else (a word, a surname, a stadium): linked to a story only while we hold a match of theirs within 180 days of it (T-2264, D-561).';

-- Found by the provider's team id, never by name (rule 1); a database without
-- these clubs (a fresh one, CI) inserts nothing.
INSERT INTO news_ambiguous_club (team_id, reads_as)
SELECT pm.internal_id, v.reads_as
  FROM (VALUES
    ('8729', 'the surname of a British politician'), -- Burnham
    ('15541', 'the Persian word for a fan'), -- Havadar
    ('8560', 'the police'), -- Police
    ('2360', 'the second word of Bolton''s, Wolverhampton''s and Wycombe''s names'), -- Wanderers
    ('8991', 'the stadium'), -- Wembley
    ('16135', 'Newcastle United''s nickname'), -- Magpies
    ('9422', 'Crystal Palace''s nickname'), -- Eagles
    ('9908', 'the city'), -- Toledo
    ('24549', 'the German word for a mark'), -- Marke
    ('9534', 'a surname'), -- Torres
    ('4753', 'the word'), -- Ideal
    ('7177', 'the Indian state'), -- Odisha
    ('9421', 'the word'), -- Defenders
    ('4451', 'the word'), -- Eastern
    ('8958', 'the word'), -- Street
    ('6752', 'Heart of Midlothian''s stadium'), -- Tynecastle
    ('8784', 'a surname'), -- Fisher
    ('9849', 'a surname'), -- Cortes
    ('19835', 'a surname'), -- Sheringham
    ('4810', 'a surname'), -- Vieira
    ('9799', 'a surname'), -- Marino
    ('4207', 'the word'), -- Warriors
    ('15527', 'a surname') -- Rincón
  ) AS v(external_id, reads_as)
  JOIN provider_mapping pm
    ON pm.provider = 'api_football' AND pm.entity_type = 'team' AND pm.external_id = v.external_id
  JOIN team t ON t.id = pm.internal_id AND t.kind = 'club'
ON CONFLICT DO NOTHING;

CREATE FUNCTION news_club_idle(p_team uuid, p_at timestamptz) RETURNS boolean
  LANGUAGE sql STABLE
  AS $$
    SELECT NOT EXISTS (
      SELECT 1 FROM fixture_participant p JOIN fixture f ON f.id = p.fixture_id
       WHERE p.team_id = p_team
         AND f.kickoff_at BETWEEN p_at - interval '180 days' AND p_at + interval '180 days')
  $$;

COMMENT ON FUNCTION news_club_idle(uuid, timestamptz) IS
  'Whether we hold no match of a club within 180 days of an instant (T-2264, D-561).';

CREATE OR REPLACE FUNCTION news_named_entities(p_article uuid, p_minimum int, p_from_links boolean)
  RETURNS TABLE (entity_type text, entity_id uuid)
  LANGUAGE sql STABLE
  AS $$
    WITH version AS (
      SELECT v.headline, v.summary, ' ' || news_text_key(v.headline) || ' ' AS text
        FROM article_version v
       WHERE v.article_id = p_article
    ),
    moment AS (
      SELECT COALESCE((SELECT min(v.published_at) FROM article_version v WHERE v.article_id = p_article),
                      (SELECT a.fetched_at FROM article a WHERE a.id = p_article)) AS at
    ),
    women AS MATERIALIZED (
      SELECT news_womens_article(p_article) AS named
    ),
    youth AS MATERIALIZED (
      SELECT news_youth_article(p_article) AS aged
    ),
    named AS (
      SELECT 'team'::text AS entity_type, t.id AS entity_id, t.name AS label FROM team t
       WHERE NOT p_from_links
      UNION ALL
      SELECT 'competition', c.id, c.name FROM competition c
       WHERE NOT p_from_links
      UNION ALL
      SELECT a.entity_type, a.entity_id, a.alias FROM entity_alias a
       WHERE NOT p_from_links AND a.entity_type IN ('team', 'competition')
      UNION ALL
      SELECT e.entity_type, e.entity_id, COALESCE(t.name, c.name)
        FROM article_entity e
        LEFT JOIN team t ON e.entity_type = 'team' AND t.id = e.entity_id
        LEFT JOIN competition c ON e.entity_type = 'competition' AND c.id = e.entity_id
       WHERE p_from_links AND e.article_id = p_article AND e.entity_type IN ('team', 'competition')
      UNION ALL
      SELECT a.entity_type, a.entity_id, a.alias
        FROM article_entity e
        JOIN entity_alias a ON a.entity_type = e.entity_type AND a.entity_id = e.entity_id
       WHERE p_from_links AND e.article_id = p_article AND e.entity_type IN ('team', 'competition')
    ),
    keyed AS (
      SELECT n.entity_type, n.entity_id, n.label, news_text_key(n.label) AS key
        FROM named n
       WHERE n.label IS NOT NULL
    ),
    hit AS (
      SELECT DISTINCT k.entity_type, k.entity_id, k.label, k.key
        FROM keyed k
       WHERE length(k.key) >= p_minimum
         AND EXISTS (SELECT 1 FROM version h WHERE position(' ' || k.key || ' ' IN h.text) > 0)
    ),
    patterned AS (
      SELECT DISTINCT hit.key, '%' || replace(hit.key, ' ', '%') || '%' AS pattern FROM hit
    ),
    containing AS (
      SELECT x.label
        FROM patterned hit
        JOIN LATERAL (
          SELECT t.name AS label FROM team t WHERE search_key(t.name) LIKE hit.pattern
          UNION ALL
          SELECT c.name FROM competition c WHERE search_key(c.name) LIKE hit.pattern
          UNION ALL
          SELECT a.alias FROM entity_alias a
           WHERE a.entity_type IN ('team', 'competition') AND search_key(a.alias) LIKE hit.pattern
          UNION ALL
          SELECT v.name FROM venue v WHERE search_key(v.name) LIKE hit.pattern
          UNION ALL
          SELECT p.full_name FROM person p WHERE search_key(p.full_name) LIKE hit.pattern
          UNION ALL
          SELECT p.known_as FROM person p
           WHERE p.known_as IS NOT NULL AND search_key(p.known_as) LIKE hit.pattern
        ) x ON TRUE
    ),
    longer AS (
      SELECT COALESCE(array_agg(DISTINCT c.label), '{}') AS names
        FROM containing c
       WHERE EXISTS (SELECT 1 FROM version h
                      WHERE position(' ' || news_text_key(c.label) || ' ' IN h.text) > 0)
    ),
    nations AS (
      SELECT COALESCE(array_agg(DISTINCT hit.key), '{}') AS keys
        FROM hit JOIN team t ON hit.entity_type = 'team' AND t.id = hit.entity_id
       WHERE t.kind = 'national'
    ),
    judged AS (
      SELECT hit.entity_type, hit.entity_id, hit.label, hit.key, t.id AS team_id, t.name AS team_name,
             t.kind, COALESCE(t.gender, c.gender) AS gender, COALESCE(t.age_group, c.age_group) AS age_group
        FROM hit
        LEFT JOIN team t ON hit.entity_type = 'team' AND t.id = hit.entity_id
        LEFT JOIN competition c ON hit.entity_type = 'competition' AND c.id = hit.entity_id
    )
    SELECT DISTINCT j.entity_type, j.entity_id
      FROM judged j, longer, moment, women, youth, nations
     WHERE (j.gender = 'women') = women.named
       AND NOT (youth.aged AND j.age_group = 'senior' AND (j.team_id IS NULL OR j.kind = 'national'))
       -- T-2264 (D-561): a club with no match of ours around the article is not
       -- meant by a word or a surname it shares, nor by a name an active club has.
       AND NOT (j.kind = 'club' AND news_club_idle(j.team_id, moment.at)
                AND (EXISTS (SELECT 1 FROM news_ambiguous_club g WHERE g.team_id = j.team_id)
                     OR EXISTS (SELECT 1 FROM judged o
                                 WHERE o.kind = 'club' AND o.key = j.key AND o.team_id <> j.team_id
                                   AND o.gender = j.gender AND o.age_group = j.age_group
                                   AND NOT news_club_idle(o.team_id, moment.at))))
       AND CASE
             WHEN j.team_id IS NULL THEN
               EXISTS (SELECT 1 FROM version h WHERE news_name_written(h.headline, j.label, longer.names))
             ELSE
               EXISTS (
                 SELECT 1 FROM version h
                  WHERE news_team_written(
                          h.headline, h.summary, j.label, longer.names,
                          (SELECT COALESCE(array_agg(o.label), '{}')
                             FROM (SELECT t2.name AS label FROM team t2 WHERE t2.id = j.team_id
                                   UNION
                                   SELECT a2.alias FROM entity_alias a2
                                    WHERE a2.entity_type = 'team' AND a2.entity_id = j.team_id) o
                            WHERE j.key = news_text_key(j.team_name) AND news_text_key(o.label) <> j.key
                              AND position(' ' || j.key || ' ' IN ' ' || news_text_key(o.label) || ' ') > 0),
                          j.kind = 'national', j.age_group = 'senior', nations.keys,
                          j.kind = 'national' AND EXISTS (
                            SELECT 1 FROM fixture_participant p JOIN fixture f ON f.id = p.fixture_id
                             WHERE p.team_id = j.team_id
                               AND f.kickoff_at BETWEEN moment.at - interval '3 days'
                                                    AND moment.at + interval '3 days'),
                          CASE WHEN j.kind = 'national' THEN (
                            SELECT COALESCE(array_agg(DISTINCT news_text_key(o.label)), '{}')
                              FROM fixture_participant p
                              JOIN fixture f ON f.id = p.fixture_id
                              JOIN fixture_participant q ON q.fixture_id = f.id AND q.team_id <> p.team_id
                              JOIN team t3 ON t3.id = q.team_id AND t3.kind = 'national' AND t3.gender = j.gender
                              CROSS JOIN LATERAL (
                                SELECT t3.name AS label
                                UNION ALL
                                SELECT a3.alias FROM entity_alias a3
                                 WHERE a3.entity_type = 'team' AND a3.entity_id = t3.id
                              ) o
                             WHERE p.team_id = j.team_id
                               AND f.kickoff_at BETWEEN moment.at - interval '3 days'
                                                    AND moment.at + interval '3 days')
                          ELSE '{}'::text[] END))
           END
  $$;

-- The links already stored, by the same rule: the function itself judges each
-- (`from_links`, as D-211 and D-215 re-checked theirs), so a club written by a
-- longer name of its own keeps its link. Asked only of the links the new
-- condition can refuse, an idle club's that is listed or shares a name or an
-- alias with another club of the article: 615 on production, 19 ms each. A
-- match link goes with the side it stood on (D-211).
WITH label AS MATERIALIZED (
  SELECT t.id AS team_id, t.gender, t.age_group, news_text_key(t.name) AS key
    FROM team t WHERE t.kind = 'club'
  UNION
  SELECT t.id, t.gender, t.age_group, news_text_key(a.alias)
    FROM team t JOIN entity_alias a ON a.entity_type = 'team' AND a.entity_id = t.id
   WHERE t.kind = 'club'
), twin AS MATERIALIZED (
  SELECT DISTINCT a.team_id, b.team_id AS other_id
    FROM label a
    JOIN label b ON b.key = a.key AND b.team_id <> a.team_id
                AND b.gender = a.gender AND b.age_group = a.age_group
   WHERE a.key <> ''
), suspect AS MATERIALIZED (
  SELECT team_id FROM news_ambiguous_club UNION SELECT team_id FROM twin
), linked AS MATERIALIZED (
  SELECT e.article_id, e.entity_id AS team_id,
         COALESCE((SELECT min(v.published_at) FROM article_version v WHERE v.article_id = e.article_id),
                  a.fetched_at) AS at
    FROM article_entity e JOIN article a ON a.id = e.article_id
   WHERE e.entity_type = 'team' AND e.entity_id IN (SELECT team_id FROM suspect)
), candidate AS MATERIALIZED (
  SELECT l.article_id, l.team_id
    FROM linked l
   WHERE (l.team_id IN (SELECT team_id FROM news_ambiguous_club)
          OR EXISTS (SELECT 1 FROM twin w
                       JOIN linked o ON o.article_id = l.article_id AND o.team_id = w.other_id
                      WHERE w.team_id = l.team_id))
     AND news_club_idle(l.team_id, l.at)
), refused AS MATERIALIZED (
  SELECT c.article_id, c.team_id
    FROM candidate c
   WHERE NOT EXISTS (SELECT 1 FROM news_named_entities(c.article_id, 5, true) n
                      WHERE n.entity_type = 'team' AND n.entity_id = c.team_id)
), removed AS (
  DELETE FROM article_entity e
   USING refused r
   WHERE e.article_id = r.article_id AND e.entity_type = 'team' AND e.entity_id = r.team_id
  RETURNING e.article_id, e.entity_id
)
DELETE FROM article_entity e
 USING removed r JOIN fixture_participant p ON p.team_id = r.entity_id
 WHERE e.article_id = r.article_id AND e.entity_type = 'fixture' AND e.entity_id = p.fixture_id;

-- Last, because it holds writes to `team` until the commit.
ALTER TABLE news_ambiguous_club
  ADD CONSTRAINT news_ambiguous_club_team_id_fkey
  FOREIGN KEY (team_id) REFERENCES team (id) ON DELETE CASCADE;

-- Down Migration

-- The links removed above are not restored: they were wrong. The function
-- comes back as T-2197 left it.
CREATE OR REPLACE FUNCTION news_named_entities(p_article uuid, p_minimum int, p_from_links boolean)
  RETURNS TABLE (entity_type text, entity_id uuid)
  LANGUAGE sql STABLE
  AS $$
    WITH version AS (
      SELECT v.headline, v.summary, ' ' || news_text_key(v.headline) || ' ' AS text
        FROM article_version v
       WHERE v.article_id = p_article
    ),
    moment AS (
      SELECT COALESCE((SELECT min(v.published_at) FROM article_version v WHERE v.article_id = p_article),
                      (SELECT a.fetched_at FROM article a WHERE a.id = p_article)) AS at
    ),
    women AS MATERIALIZED (
      SELECT news_womens_article(p_article) AS named
    ),
    youth AS MATERIALIZED (
      SELECT news_youth_article(p_article) AS aged
    ),
    named AS (
      SELECT 'team'::text AS entity_type, t.id AS entity_id, t.name AS label FROM team t
       WHERE NOT p_from_links
      UNION ALL
      SELECT 'competition', c.id, c.name FROM competition c
       WHERE NOT p_from_links
      UNION ALL
      SELECT a.entity_type, a.entity_id, a.alias FROM entity_alias a
       WHERE NOT p_from_links AND a.entity_type IN ('team', 'competition')
      UNION ALL
      SELECT e.entity_type, e.entity_id, COALESCE(t.name, c.name)
        FROM article_entity e
        LEFT JOIN team t ON e.entity_type = 'team' AND t.id = e.entity_id
        LEFT JOIN competition c ON e.entity_type = 'competition' AND c.id = e.entity_id
       WHERE p_from_links AND e.article_id = p_article AND e.entity_type IN ('team', 'competition')
      UNION ALL
      SELECT a.entity_type, a.entity_id, a.alias
        FROM article_entity e
        JOIN entity_alias a ON a.entity_type = e.entity_type AND a.entity_id = e.entity_id
       WHERE p_from_links AND e.article_id = p_article AND e.entity_type IN ('team', 'competition')
    ),
    keyed AS (
      SELECT n.entity_type, n.entity_id, n.label, news_text_key(n.label) AS key
        FROM named n
       WHERE n.label IS NOT NULL
    ),
    hit AS (
      SELECT DISTINCT k.entity_type, k.entity_id, k.label, k.key
        FROM keyed k
       WHERE length(k.key) >= p_minimum
         AND EXISTS (SELECT 1 FROM version h WHERE position(' ' || k.key || ' ' IN h.text) > 0)
    ),
    patterned AS (
      SELECT DISTINCT hit.key, '%' || replace(hit.key, ' ', '%') || '%' AS pattern FROM hit
    ),
    containing AS (
      SELECT x.label
        FROM patterned hit
        JOIN LATERAL (
          SELECT t.name AS label FROM team t WHERE search_key(t.name) LIKE hit.pattern
          UNION ALL
          SELECT c.name FROM competition c WHERE search_key(c.name) LIKE hit.pattern
          UNION ALL
          SELECT a.alias FROM entity_alias a
           WHERE a.entity_type IN ('team', 'competition') AND search_key(a.alias) LIKE hit.pattern
          UNION ALL
          SELECT v.name FROM venue v WHERE search_key(v.name) LIKE hit.pattern
          UNION ALL
          SELECT p.full_name FROM person p WHERE search_key(p.full_name) LIKE hit.pattern
          UNION ALL
          SELECT p.known_as FROM person p
           WHERE p.known_as IS NOT NULL AND search_key(p.known_as) LIKE hit.pattern
        ) x ON TRUE
    ),
    longer AS (
      SELECT COALESCE(array_agg(DISTINCT c.label), '{}') AS names
        FROM containing c
       WHERE EXISTS (SELECT 1 FROM version h
                      WHERE position(' ' || news_text_key(c.label) || ' ' IN h.text) > 0)
    ),
    nations AS (
      SELECT COALESCE(array_agg(DISTINCT hit.key), '{}') AS keys
        FROM hit JOIN team t ON hit.entity_type = 'team' AND t.id = hit.entity_id
       WHERE t.kind = 'national'
    ),
    judged AS (
      SELECT hit.entity_type, hit.entity_id, hit.label, hit.key, t.id AS team_id, t.name AS team_name,
             t.kind, COALESCE(t.gender, c.gender) AS gender, COALESCE(t.age_group, c.age_group) AS age_group
        FROM hit
        LEFT JOIN team t ON hit.entity_type = 'team' AND t.id = hit.entity_id
        LEFT JOIN competition c ON hit.entity_type = 'competition' AND c.id = hit.entity_id
    )
    SELECT DISTINCT j.entity_type, j.entity_id
      FROM judged j, longer, moment, women, youth, nations
     WHERE (j.gender = 'women') = women.named
       AND NOT (youth.aged AND j.age_group = 'senior' AND (j.team_id IS NULL OR j.kind = 'national'))
       AND CASE
             WHEN j.team_id IS NULL THEN
               EXISTS (SELECT 1 FROM version h WHERE news_name_written(h.headline, j.label, longer.names))
             ELSE
               EXISTS (
                 SELECT 1 FROM version h
                  WHERE news_team_written(
                          h.headline, h.summary, j.label, longer.names,
                          (SELECT COALESCE(array_agg(o.label), '{}')
                             FROM (SELECT t2.name AS label FROM team t2 WHERE t2.id = j.team_id
                                   UNION
                                   SELECT a2.alias FROM entity_alias a2
                                    WHERE a2.entity_type = 'team' AND a2.entity_id = j.team_id) o
                            WHERE j.key = news_text_key(j.team_name) AND news_text_key(o.label) <> j.key
                              AND position(' ' || j.key || ' ' IN ' ' || news_text_key(o.label) || ' ') > 0),
                          j.kind = 'national', j.age_group = 'senior', nations.keys,
                          j.kind = 'national' AND EXISTS (
                            SELECT 1 FROM fixture_participant p JOIN fixture f ON f.id = p.fixture_id
                             WHERE p.team_id = j.team_id
                               AND f.kickoff_at BETWEEN moment.at - interval '3 days'
                                                    AND moment.at + interval '3 days'),
                          CASE WHEN j.kind = 'national' THEN (
                            SELECT COALESCE(array_agg(DISTINCT news_text_key(o.label)), '{}')
                              FROM fixture_participant p
                              JOIN fixture f ON f.id = p.fixture_id
                              JOIN fixture_participant q ON q.fixture_id = f.id AND q.team_id <> p.team_id
                              JOIN team t3 ON t3.id = q.team_id AND t3.kind = 'national' AND t3.gender = j.gender
                              CROSS JOIN LATERAL (
                                SELECT t3.name AS label
                                UNION ALL
                                SELECT a3.alias FROM entity_alias a3
                                 WHERE a3.entity_type = 'team' AND a3.entity_id = t3.id
                              ) o
                             WHERE p.team_id = j.team_id
                               AND f.kickoff_at BETWEEN moment.at - interval '3 days'
                                                    AND moment.at + interval '3 days')
                          ELSE '{}'::text[] END))
           END
  $$;

DROP FUNCTION news_club_idle(uuid, timestamptz);
DROP TABLE news_ambiguous_club;
