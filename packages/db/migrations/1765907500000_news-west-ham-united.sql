-- Up Migration
-- A headline that says "West Ham United" names West Ham (T-2524, qa-2026-12-31-01).
--
-- The catalogue calls the club "West Ham", and a Belgian club "Ham United": the
-- linker lets the longest name it knows win, and knew none that held both, so
-- every story of West Ham's full name was filed under the other club too. The
-- club is named through its API-Football id, as the aliases of T-1843 are;
-- where it is not in the catalogue nothing is written. Search finds the club
-- by the name as well. Links already stored are dropped by `relink-news`.
INSERT INTO entity_alias (entity_type, entity_id, alias, language, kind, source)
SELECT 'team', t.id, 'West Ham United', 'en', 'alias', 't2524'
  FROM provider_mapping m
  JOIN team t ON t.id = m.internal_id
 WHERE m.provider = 'api_football' AND m.entity_type = 'team' AND m.external_id = '48'
ON CONFLICT DO NOTHING;

-- Down Migration
DELETE FROM entity_alias WHERE source = 't2524' AND entity_type = 'team';
