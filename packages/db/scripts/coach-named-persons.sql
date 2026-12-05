-- The candidate list for `catalog.mjs --rename-persons` (T-2020, D-487;
-- aud-2026-12-04-01..03). READ ONLY: run it with the data auditor's runner,
-- which opens a `default_transaction_read_only` session on production,
--
--     bash .claude/skills/data-audit/run.sh packages/db/scripts/coach-named-persons.sql
--
-- and keep the output as the file to review (E:/FMIP/data-audit/runs/...).
-- It prints a file `--rename-persons --file` reads as it is: one
-- `person_id,new_name,short,expect_from,from_provider` line per candidate,
-- each after a `#` line with what a reviewer needs to judge it (line-ups, the
-- coach twin, where the name came from). Lines starting `#` are never read, so:
--   * a candidate the reviewer rejects is commented out with `#`;
--   * only the strict candidates are live: the stored surname is the coach's
--     AND the name is the player profile's (name or bio answer). A `shared
--     word` match, or a name from the transfer list only, is printed as
--     `#OPT-IN <line>`: delete `#OPT-IN ` after checking it to apply it
--     (review of #1025);
--   * persons with no name of the provider's own are printed only as `#
--     NO PROVIDER NAME` lines at the end: never guessed (rule 3), and never
--     applied unless a person writes their line by hand (then with
--     from_provider `no`).
--
-- Who is a candidate: a person with a bare api_football player number whose
-- number also maps, as `coach:<n>`, to ANOTHER person (the real coach), whose
-- stored name shares a word with that coach's name, and whose provider name
-- (below) has a surname not among the stored name's words. `match` says
-- which: `surname` when the stored surname is the coach's (N3's rule),
-- `shared word` for the looser spelling cases ("Piero Gasperini Gian").
--
-- The provider's own name for the number, first found wins:
--   1. `person_name_fetch.profile_name`: the full name the player profile of
--      that number gave, when the names job asked and did not write it;
--   2. the name in the latest `person_bio_fetch` answer ("the profile is of
--      "L. Balerdi", not ..."): the profile's short form;
--   3. the latest `transfer_listing.person_name` of the person.
-- When (1) is used and (2) gives the profile's short form, it is the `short`
-- column (a transfer listing's name may be a full name, so it never is).
-- Words are read as the rename verb reads them: folded, split on spaces,
-- dots, hyphens and apostrophes.

\pset format unaligned
\pset tuples_only on
\pset footer off

WITH plain AS (
  SELECT pm.internal_id AS pid, pm.external_id AS ext, p.full_name, p.known_as,
         (SELECT count(*) FROM lineup l WHERE l.person_id = p.id) AS lineups
    FROM provider_mapping pm JOIN person p ON p.id = pm.internal_id
   WHERE pm.entity_type = 'person' AND pm.provider = 'api_football'
     AND pm.external_id NOT LIKE 'coach:%'
     AND person_merged_into(p.id) IS NULL),
twin AS (
  SELECT pl.*, cp.id AS coach_id, cp.full_name AS coach_name,
         array_remove(regexp_split_to_array(search_key(pl.full_name), '[\s.''-]+'), '') AS pw,
         array_remove(regexp_split_to_array(search_key(cp.full_name), '[\s.''-]+'), '') AS cw
    FROM plain pl
    JOIN provider_mapping c ON c.entity_type = 'person' AND c.provider = 'api_football'
                           AND c.external_id = 'coach:' || pl.ext
    JOIN person cp ON cp.id = c.internal_id AND cp.id <> pl.pid),
named AS (
  SELECT t.*,
         (SELECT f.profile_name FROM person_name_fetch f
           WHERE f.person_id = t.pid AND f.provider = 'api_football'
             AND f.outcome IS DISTINCT FROM 'written' AND f.profile_name IS NOT NULL) AS profile_full,
         (SELECT substring(b.detail FROM 'profile is of "([^"]+)"') FROM person_bio_fetch b
           WHERE b.person_id = t.pid AND b.provider = 'api_football' AND b.outcome = 'name_differs') AS bio_name,
         (SELECT tl.person_name FROM transfer_listing tl
           WHERE t.pid IN (tl.person_id, tl.subject_person_id)
           ORDER BY tl.fetched_at DESC, tl.transfer_date DESC, tl.id DESC LIMIT 1) AS transfer_name
    FROM twin t
   -- The stored surname is the coach's, or the names share a word of four
   -- letters or more (not "de", "van", "dos").
   WHERE t.pw[array_length(t.pw, 1)] = t.cw[array_length(t.cw, 1)]
      OR EXISTS (SELECT 1 FROM unnest(t.pw) x WHERE length(x) > 3 AND x = ANY (t.cw))),
picked AS (
  SELECT n.*,
         coalesce(n.profile_full, n.bio_name, n.transfer_name) AS provider_name,
         CASE WHEN n.profile_full IS NOT NULL THEN 'name profile'
              WHEN n.bio_name IS NOT NULL THEN 'bio profile'
              WHEN n.transfer_name IS NOT NULL THEN 'transfer list' END AS source,
         CASE WHEN n.profile_full IS NOT NULL THEN n.bio_name END AS short,
         CASE WHEN n.pw[array_length(n.pw, 1)] = n.cw[array_length(n.cw, 1)]
              THEN 'surname' ELSE 'shared word' END AS match
    FROM named n),
candidates AS (
  SELECT p.* FROM picked p,
         LATERAL (SELECT array_remove(regexp_split_to_array(search_key(p.provider_name), '[\s.''-]+'), '')
                    AS nw) n
   WHERE p.provider_name IS NOT NULL
     -- The provider's surname is not already among the stored name's words:
     -- "Alejandro Grimaldo" for "Álex Grimaldo" is one man, not a candidate.
     AND NOT (n.nw[array_length(n.nw, 1)] = ANY (p.pw))),
-- A cell as CSV writes it: quoted when it holds a comma or a quote.
lines AS (
  SELECT 0 AS section, 0::bigint AS lineups, ''::text AS name, 0 AS part,
         '# T-2020 candidates, generated ' || to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') ||
         ' UTC. Review every line; comment out (#) any you reject.' AS line
  UNION ALL
  SELECT 0, 0, '', 1, 'person_id,new_name,short,expect_from,from_provider'
  UNION ALL
  SELECT 1, c.lineups, c.full_name, 0,
         format('# %s line-ups; api_football %s; coach twin %s "%s"; match %s; from the %s%s%s',
                c.lineups, c.ext, c.coach_id, c.coach_name, c.match, c.source,
                CASE WHEN c.bio_name IS NOT NULL AND c.source <> 'bio profile'
                     THEN '; bio says "' || c.bio_name || '"' ELSE '' END,
                CASE WHEN c.transfer_name IS NOT NULL AND c.source <> 'transfer list'
                     THEN '; transfers say "' || c.transfer_name || '"' ELSE '' END)
    FROM candidates c
  UNION ALL
  SELECT 1, c.lineups, c.full_name, 1,
         CASE WHEN c.match = 'surname' AND c.source IN ('name profile', 'bio profile') THEN ''
              ELSE '#OPT-IN ' END ||
         concat_ws(',', c.pid::text,
           CASE WHEN c.provider_name ~ '[,"]' THEN '"' || replace(c.provider_name, '"', '""') || '"' ELSE c.provider_name END,
           CASE WHEN c.short ~ '[,"]' THEN '"' || replace(c.short, '"', '""') || '"' ELSE coalesce(c.short, '') END,
           CASE WHEN c.full_name ~ '[,"]' THEN '"' || replace(c.full_name, '"', '""') || '"' ELSE c.full_name END,
           'yes')
    FROM candidates c
  UNION ALL
  SELECT 2, 0, '', 0, '#' UNION ALL
  SELECT 2, 0, '', 1, '# NO PROVIDER NAME: a coach twin and a shared word, but no profile, bio answer or transfer '
                      || 'line names the player. Never guessed (rule 3); ask the names job again or write by hand.'
  UNION ALL
  SELECT 3, p.lineups, p.full_name, 0,
         format('# NO PROVIDER NAME %s "%s" (%s line-ups; api_football %s; coach twin %s "%s")',
                p.pid, p.full_name, p.lineups, p.ext, p.coach_id, p.coach_name)
    FROM picked p WHERE p.provider_name IS NULL)
SELECT line FROM lines ORDER BY section, lineups DESC, name, part;

-- The other half of the risk (T-2020 point 4): a person queued under a bare
-- number before coaches had their own ids may carry a coach's name.
-- `--adopt-people` now holds such a row back; this counts them.
SELECT '# queued under a bare number before D-230, held back by --adopt-people: ' || count(*)
  FROM unresolved_entity u
 WHERE u.provider = 'api_football' AND u.entity_type = 'person' AND u.status = 'pending'
   AND u.external_id NOT LIKE 'coach:%'
   AND u.last_seen_at < (SELECT run_on FROM schema_migration WHERE name = '1765882000000_coaches');
