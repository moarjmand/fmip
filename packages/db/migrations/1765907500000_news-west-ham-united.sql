-- Up Migration
-- A headline that says "West Ham United" names West Ham (T-2524, qa-2026-12-31-01).
--
-- The catalogue calls the club "West Ham", and a Belgian club "Ham United": the
-- linker lets the longest name it knows win, and knew none that held both, so
-- every story of West Ham's full name was filed under the other club too. The
-- clubs are named through their API-Football ids, as the aliases of T-1843 are;
-- where one is not in the catalogue nothing is written. Search finds West Ham
-- by the name as well.
INSERT INTO entity_alias (entity_type, entity_id, alias, language, kind, source)
SELECT 'team', t.id, 'West Ham United', 'en', 'alias', 't2524'
  FROM provider_mapping m
  JOIN team t ON t.id = m.internal_id
 WHERE m.provider = 'api_football' AND m.entity_type = 'team' AND m.external_id = '48'
ON CONFLICT DO NOTHING;

-- The links stored before, 37 on production on 2027-01-01, all of them wrong:
-- the Belgian club's, where the linker as it now stands no longer makes them
-- (as T-2264 did; `relink-news` only adds). None came with a match.
DELETE FROM article_entity e
 USING provider_mapping m
 WHERE m.provider = 'api_football' AND m.entity_type = 'team' AND m.external_id = '24152'
   AND e.entity_type = 'team' AND e.entity_id = m.internal_id
   AND NOT EXISTS (
     SELECT 1 FROM news_named_entities(e.article_id, 5, true) n
      WHERE n.entity_type = 'team' AND n.entity_id = e.entity_id);

-- Down Migration
-- The links removed above are not restored: they were wrong.
DELETE FROM entity_alias WHERE source = 't2524' AND entity_type = 'team';
