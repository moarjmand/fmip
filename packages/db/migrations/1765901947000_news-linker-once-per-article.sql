-- Up Migration
-- The news linker's two slow reads, rewritten without changing what they answer
-- (T-2197, finding ops-2026-12-12-01).
--
-- Found on 2026-12-23: a publisher's ticker page (one address, a new headline
-- most days, 65 stored versions) held one of the three job connections and a
-- whole processor for 18 to 19 minutes each time it changed. Every live,
-- line-up and post-match run that failed "timeout exceeded when trying to
-- connect" on 2026-12-22 and -23 fell inside one of those five windows.
--
--   * `news_womens_evidence` looked for another person with a listed woman's
--     surname by reading every person for every version of the article, since
--     the name went through a VALUES list the trigram indexes cannot serve.
--     The full name and the known name are now two reads, each on its own
--     index (`person_full_name_trgm_idx`, `person_known_as_trgm_idx`).
--   * `news_named_entities` asked `news_womens_article` and
--     `news_youth_article` again for every team and competition the headlines
--     name (17 for that page). They are about the article, not the team, so
--     each is asked once (MATERIALIZED).
--
-- The rules of D-211, D-215, D-217 and D-476 are as they were: the same
-- evidence and the same entities. Functions only, no table is touched.

CREATE OR REPLACE FUNCTION news_womens_evidence(p_article uuid) RETURNS text[]
  LANGUAGE sql STABLE
  AS $$
    WITH version AS (
      SELECT v.headline, v.summary, news_summary_lead(v.summary) AS lead,
             ' ' || COALESCE(news_text_key(v.headline), '') || ' ' AS h,
             ' ' || COALESCE(news_text_key(v.summary), '') || ' ' AS s
        FROM article_version v
       WHERE v.article_id = p_article
    ),
    listed AS MATERIALIZED (
      SELECT n.name, n.key, split_part(n.key, ' ', 1) AS first_name,
             regexp_replace(n.key, '^.* ', '') AS surname
        FROM news_womens_name n
       WHERE EXISTS (SELECT 1 FROM version v
                      WHERE position(' ' || n.key || ' ' IN v.h) > 0
                         OR position(' ' || n.key || ' ' IN v.s) > 0)
    ),
    named AS (
      SELECT l.name FROM listed l
       WHERE EXISTS (SELECT 1 FROM version v WHERE position(' ' || l.key || ' ' IN v.h) > 0)
          OR (EXISTS (SELECT 1 FROM version v
                       WHERE position(' ' || l.first_name || ' ' IN v.h) > 0
                          OR position(' ' || l.surname || ' ' IN v.h) > 0)
              AND NOT EXISTS (
                SELECT 1 FROM person p
                 WHERE search_key(p.full_name) LIKE '%' || l.surname || '%'
                   AND news_text_key(p.full_name) <> l.key
                   AND news_text_key(p.full_name) ~ (' ' || l.surname || '$')
                   AND EXISTS (SELECT 1 FROM version v
                                WHERE position(' ' || news_text_key(p.full_name) || ' ' IN v.h) > 0
                                   OR position(' ' || news_text_key(p.full_name) || ' ' IN v.s) > 0))
              AND NOT EXISTS (
                SELECT 1 FROM person p
                 WHERE search_key(p.known_as) LIKE '%' || l.surname || '%'
                   AND news_text_key(p.known_as) <> l.key
                   AND news_text_key(p.known_as) ~ (' ' || l.surname || '$')
                   AND EXISTS (SELECT 1 FROM version v
                                WHERE position(' ' || news_text_key(p.known_as) || ' ' IN v.h) > 0
                                   OR position(' ' || news_text_key(p.known_as) || ' ' IN v.s) > 0)))
    ),
    evidence AS (
      SELECT 1 AS o, 'words' AS e
       WHERE EXISTS (SELECT 1 FROM version v
                      WHERE (news_womens_words(v.headline) AND NOT news_mens_words(v.headline))
                         OR (news_womens_words(v.lead) AND NOT news_mens_words(v.lead)
                             AND NOT news_mens_words(v.headline)))
      UNION ALL
      SELECT 2, 'address ' || left(news_address_path(a.url), 160)
        FROM article a
       WHERE a.id = p_article AND news_womens_address(a.url)
      UNION ALL
      (SELECT 3, 'category ' || c.category
         FROM article_category c
        WHERE c.article_id = p_article AND news_womens_words(c.category)
        ORDER BY c.position, c.category
        LIMIT 1)
      UNION ALL
      SELECT 4, 'name ' || named.name FROM named
    )
    SELECT COALESCE(array_agg(e ORDER BY o, e), '{}') FROM evidence
  $$;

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

-- Down Migration

CREATE OR REPLACE FUNCTION news_womens_evidence(p_article uuid) RETURNS text[]
  LANGUAGE sql STABLE
  AS $$
    WITH version AS (
      SELECT v.headline, v.summary, news_summary_lead(v.summary) AS lead,
             ' ' || COALESCE(news_text_key(v.headline), '') || ' ' AS h,
             ' ' || COALESCE(news_text_key(v.summary), '') || ' ' AS s
        FROM article_version v
       WHERE v.article_id = p_article
    ),
    listed AS (
      SELECT n.name, n.key, split_part(n.key, ' ', 1) AS first_name,
             regexp_replace(n.key, '^.* ', '') AS surname
        FROM news_womens_name n
       WHERE EXISTS (SELECT 1 FROM version v
                      WHERE position(' ' || n.key || ' ' IN v.h) > 0
                         OR position(' ' || n.key || ' ' IN v.s) > 0)
    ),
    named AS (
      SELECT l.name FROM listed l
       WHERE EXISTS (SELECT 1 FROM version v WHERE position(' ' || l.key || ' ' IN v.h) > 0)
          OR (EXISTS (SELECT 1 FROM version v
                       WHERE position(' ' || l.first_name || ' ' IN v.h) > 0
                          OR position(' ' || l.surname || ' ' IN v.h) > 0)
              AND NOT EXISTS (
                SELECT 1
                  FROM person p
                  CROSS JOIN LATERAL (VALUES (p.full_name), (p.known_as)) AS k(written)
                  CROSS JOIN version v
                 WHERE k.written IS NOT NULL
                   AND search_key(k.written) LIKE '%' || l.surname || '%'
                   AND news_text_key(k.written) <> l.key
                   AND news_text_key(k.written) ~ (' ' || l.surname || '$')
                   AND (position(' ' || news_text_key(k.written) || ' ' IN v.h) > 0
                        OR position(' ' || news_text_key(k.written) || ' ' IN v.s) > 0)))
    ),
    evidence AS (
      SELECT 1 AS o, 'words' AS e
       WHERE EXISTS (SELECT 1 FROM version v
                      WHERE (news_womens_words(v.headline) AND NOT news_mens_words(v.headline))
                         OR (news_womens_words(v.lead) AND NOT news_mens_words(v.lead)
                             AND NOT news_mens_words(v.headline)))
      UNION ALL
      SELECT 2, 'address ' || left(news_address_path(a.url), 160)
        FROM article a
       WHERE a.id = p_article AND news_womens_address(a.url)
      UNION ALL
      (SELECT 3, 'category ' || c.category
         FROM article_category c
        WHERE c.article_id = p_article AND news_womens_words(c.category)
        ORDER BY c.position, c.category
        LIMIT 1)
      UNION ALL
      SELECT 4, 'name ' || named.name FROM named
    )
    SELECT COALESCE(array_agg(e ORDER BY o, e), '{}') FROM evidence
  $$;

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
    women AS (
      SELECT news_womens_article(p_article) AS named
    ),
    youth AS (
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
