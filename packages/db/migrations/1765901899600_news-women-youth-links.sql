-- Up Migration
-- T-1996 (D-476): women's and youth football are not filed under men's senior
-- teams, competitions or matches.
--
-- The architect's paper of 2026-11-30 (finding arc-2026-11-30-02, option A,
-- chosen by the maintainer on 2026-12-01) measured production's 30 days to
-- 2026-11-29: about 126 of 14,565 filed items were women's football filed
-- under a men's team (55) or competition (71), 221 since the start; about 30
-- youth items were filed under a senior national team, match or competition.
-- D-215's `news_names_women` read only words, in the headline and summary,
-- and `news_named_entities` applied it to teams only.
--
-- This migration:
--   1. `news_womens_words`: D-215's words and the measured ones (ladies, but
--      not "Ladies Day"; WFC, "Liga F", Arkema, "Première Ligue", Matildas,
--      femenino/a, feminino/a, femminile, féminine, Frauenfußball), and "WCL"
--      in capitals.
--   2. `news_womens_address`: women's football in the article's address PATH
--      (never the host, never "woman", never "girls"); "women", "frauen" and
--      "ladies" only in a directory, before a football word or after a
--      catalogued team's name.
--   3. `news_womens_name`, a closed list of full names of women's players and
--      coaches. A marker only: never joined to `person`, never shown, never
--      files anything; it only keeps a story off the men's side.
--   4. `news_womens_evidence(article)`: every piece of evidence an article
--      carries (any version's words, the address, a publisher's category of
--      D-123, a listed name in a headline, or in a summary where she is the
--      subject); `news_womens_article` is its boolean.
--   5. `news_youth_kind` (a tight age-group label opening the headline, "U21 |
--      France 1-2 Italy"; a youth competition by name, "U17 World Cup",
--      "UEFA U21 Championship", "u18 Premier League", "Youth League", "FA
--      Youth Cup", "Premier League 2" as a name),
--      `news_youth_side` (a match one of whose sides is a catalogued team
--      right before an age group: "England Under-21s beat France", "win over
--      Dortmund u19s"; not "England U21 star"), and
--      `news_youth_evidence(article)` / `news_youth_article` over every
--      version's headline. "Youth" or "academy" alone is no marker.
--   6. `news_named_entities` (same signature): the women's judgement covers
--      competitions as it covers teams -- a men's team or competition never
--      from a women's article, a women's one only from one -- and a youth
--      article files no senior national team and no senior competition.
--      Clubs stay: a club's academy is the club's. The match step in
--      `PostgresNewsStore.linkEntities` refuses a match of a youth article.
--
-- Nothing stored is changed here: the links already stored that this rule
-- would not make are removed by `relink-news --drops`, previewed, struck by a
-- person and applied with the maintainer's yes, audited link by link (D-476
-- point 5). No backfill.

-- 1. Whether a text names women's football. Whole words, any case; "WCL" only
-- in capitals; "ladies" not before "day" or "night" (a racecourse's "Ladies
-- Day" is no women's football).
CREATE FUNCTION news_womens_words(input text) RETURNS boolean
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$
    SELECT COALESCE(
             public.unaccent('public.unaccent', input)
               ~* ('(^|[^[:alpha:]])(women|womens|lionesses|wnt|uswnt|nwsl|wsl|uwcl|frauen|girls'
                   || '|wfc|liga f|arkema|premiere ligue|matildas|femenino|femenina|feminino'
                   || '|feminina|femminile|feminine|frauenfussball)([^[:alpha:]]|$)')
             OR public.unaccent('public.unaccent', input)
                  ~* '(^|[^[:alpha:]])ladies(?![^[:alpha:]]*(s[^[:alpha:]]+)?(day|days|night|nights)([^[:alpha:]]|$))([^[:alpha:]]|$)'
             OR input ~ '(^|[^[:alpha:]])WCL([^[:alpha:]]|$)',
           false)
  $$;

COMMENT ON FUNCTION news_womens_words(text) IS
  'Whether a headline, summary or category names women''s football: D-215''s words and the measured ones, "ladies" not before "day" or "night" (T-1996, D-476).';

-- 2. The address path of an article, without the scheme, host, query and
-- fragment, lower case.
CREATE FUNCTION news_address_path(url text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$
    SELECT lower(regexp_replace(regexp_replace(url, '^[[:alpha:]][[:alnum:]+.-]*://[^/?#]*', ''),
                                '[?#].*$', ''))
  $$;

COMMENT ON FUNCTION news_address_path(text) IS
  'An article address''s path, lower case, without scheme, host, query or fragment (T-1996).';

-- Whether the path carries women's football. Never the host, never "woman": a
-- referee's story ("first woman to referee") is about a men's match.
--   * A word only women's football uses, anywhere in the path: "-wsl-results-",
--     "-womens-champions-league-", "futebol-feminino", "/womens-college-...".
--   * "women", "frauen", "ladies", "feminine", which other stories' slugs carry
--     too ("...-star-charged-two-women", "/frauen-quote-im-praesidium-..."),
--     only (a) in a directory of the path, every part but the page itself
--     ("/deutschland-bundesliga-frauen/", "/uefa-champions-league-der-frauen-
--     highlights-100/"), (b) right before a football word ("frauen-bundesliga",
--     "women-s-europa-cup", "womens-football"), or (c) right after the last
--     word of a catalogued team's name or alias ("arsenal-women",
--     "eintracht-frankfurt-frauen", "man-city-women", "wolfsburg-frauen").
CREATE FUNCTION news_womens_address(url text) RETURNS boolean
  LANGUAGE plpgsql STABLE PARALLEL SAFE
  AS $$
DECLARE
  path text := public.news_address_path(url);
  page text;
  directories text;
  ambiguous text := '(women|frauen|ladies|feminine)';
  football text := '(s[-_])?(football|soccer|fussball|futbol|super|league|liga|bundesliga|champions'
                   || '|europa|cup|pokal|world|euro|euros|national|team|side|squad|fa|wsl)';
  before text;
BEGIN
  IF path IS NULL THEN
    RETURN false;
  END IF;
  IF path ~ ('(^|[^a-z])(womens|lionesses|wnt|uswnt|nwsl|wsl|uwcl|wfc|liga[-_]f|premiere[-_]ligue'
             || '|arkema|matildas|femenino|femenina|feminino|feminina|femminile|frauenfussball)([^a-z]|$)') THEN
    RETURN true;
  END IF;
  page := regexp_replace(path, '^.*/', '');
  directories := left(path, length(path) - length(page));
  IF directories ~ ('(^|[^a-z])' || ambiguous || '([^a-z]|$)') THEN
    RETURN true;
  END IF;
  IF page ~ ('(^|[^a-z])' || ambiguous || '[-_]' || football || '([^a-z]|$)') THEN
    RETURN true;
  END IF;
  FOR before IN
    SELECT m[1] FROM regexp_matches(page, '([a-z0-9]+)[-_,]+' || ambiguous || '([^a-z]|$)', 'g') AS m
  LOOP
    CONTINUE WHEN length(before) < 3;
    IF EXISTS (SELECT 1 FROM public.team t
                WHERE public.search_key(t.name) LIKE '%' || before
                  AND public.news_text_key(t.name) ~ ('(^| )' || before || '$'))
       OR EXISTS (SELECT 1 FROM public.entity_alias a
                   WHERE a.entity_type = 'team' AND public.search_key(a.alias) LIKE '%' || before
                     AND public.news_text_key(a.alias) ~ ('(^| )' || before || '$')) THEN
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END
$$;

COMMENT ON FUNCTION news_womens_address(text) IS
  'Whether an article''s address path (never the host) carries women''s football: a word only it uses anywhere; "women", "frauen", "ladies" in a directory, before a football word, or after a catalogued team''s name (T-1996, D-476).';

-- 3. The closed list. Full names only: two words at least as written, so a
-- double-barrelled surname alone ("Beever-Jones") is refused too; one row per
-- name as publishers write it, with its role and source.
CREATE TABLE news_womens_name (
  name text PRIMARY KEY,
  key text GENERATED ALWAYS AS (news_text_key(name)) STORED,
  role text NOT NULL,
  source text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT news_womens_name_role CHECK (role IN ('player', 'coach')),
  CONSTRAINT news_womens_name_full CHECK (btrim(name) ~ '^[^[:space:]]+([[:space:]]+[^[:space:]]+)+$'),
  CONSTRAINT news_womens_name_source CHECK (btrim(source) <> ''),
  CONSTRAINT news_womens_name_key UNIQUE (key)
);

COMMENT ON TABLE news_womens_name IS
  'Full names of women''s football players and coaches (T-1996, D-476): a marker that keeps a story off men''s teams and competitions. Never a link, never shown, never joined to person; dropped when women''s football enters the catalogue (D-160). Changed by migration rows.';

INSERT INTO news_womens_name (name, role, source) VALUES
  -- Production's 30 days to 2026-11-29: the architect's measured list (no
  -- men's story among the items it marked).
  ('Khadija Shaw', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Bunny Shaw', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Mary Fowler', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Alessia Russo', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Lauren James', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Lauren Hemp', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Chloe Kelly', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Leah Williamson', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Beth Mead', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Ella Toone', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Millie Bright', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Lucy Bronze', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Mary Earps', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Hannah Hampton', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Georgia Stanway', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Keira Walsh', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Grace Clinton', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Aggie Beever-Jones', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Michelle Agyemang', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Alex Greenwood', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Vivianne Miedema', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Mariona Caldentey', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Stina Blackstenius', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Frida Maanum', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Kim Little', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Caitlin Foord', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Sam Kerr', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Mayra Ramírez', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Guro Reiten', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Erin Cuthbert', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Sjoeke Nüsken', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Olivia Smith', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Jill Roord', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Kerstin Casparij', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Rachel Daly', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Fran Kirby', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Ewa Pajor', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Aitana Bonmatí', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Alexia Putellas', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Salma Paralluelo', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Clàudia Pina', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Caroline Graham Hansen', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Kadidiatou Diani', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Ada Hegerberg', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Lea Schüller', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Giulia Gwinn', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Alexandra Popp', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Lena Oberdorf', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Trinity Rodman', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Sophia Smith', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Mallory Swanson', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Alyssa Thompson', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Naomi Girma', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Lindsey Heaps', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Barbra Banda', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Temwa Chawinga', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Racheal Kundananji', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Asisat Oshoala', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Hayley Raso', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Steph Catley', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Ellie Carpenter', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Katrina Gorry', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Kyra Cooney-Cross', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Clare Hunt', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Cortnie Vine', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Amanda Ilestedt', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Jade Rose', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Maika Hamano', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Aoba Fujino', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Yui Hasegawa', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Ruby Mace', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Jess Park', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Missy Bo Kearns', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Katie Zelem', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Jordan Nobbs', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Niamh Charles', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Lucy Parker', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Freya Godfrey', 'player', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Sarina Wiegman', 'coach', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Emma Hayes', 'coach', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Sonia Bompastor', 'coach', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Renée Slegers', 'coach', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Andrée Jeglertz', 'coach', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Gareth Taylor', 'coach', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Rehanne Skinner', 'coach', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Laura Harvey', 'coach', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Montse Tomé', 'coach', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Christian Wück', 'coach', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Joe Montemurro', 'coach', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Jonatan Giráldez', 'coach', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Gemma Grainger', 'coach', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Carla Ward', 'coach', 'architect 2026-11-30: production 2026-10-31..11-29'),
  ('Martin Ho', 'coach', 'architect 2026-11-30: production 2026-10-31..11-29'),
  -- The filed items only a pronoun marked, read one by one, and the other
  -- women's items of the same 30 days (the paper's q2 and q3).
  ('Eva Olid', 'coach', 'architect 2026-11-30: production pronoun-only items'),
  ('Rita Guarino', 'coach', 'architect 2026-11-30: production pronoun-only items'),
  ('Jo Potter', 'coach', 'architect 2026-11-30: production pronoun-only items'),
  ('Katie Reid', 'player', 'architect 2026-11-30: production pronoun-only items'),
  ('Misa Rodríguez', 'player', 'architect 2026-11-30: production pronoun-only items'),
  ('Lisa Baum', 'player', 'architect 2026-11-30: production pronoun-only items'),
  ('Caroline Weir', 'player', 'architect 2026-11-30: production pronoun-only items'),
  ('Mary McAteer', 'player', 'architect 2026-11-30: production pronoun-only items'),
  ('Dagný Brynjarsdóttir', 'player', 'architect 2026-11-30: production pronoun-only items'),
  ('Nia Hislop', 'player', 'architect 2026-11-30: production pronoun-only items'),
  ('Lena Lattwein', 'player', 'architect 2026-11-30: production 2026-11 headlines'),
  ('Marie-Antoinette Katoto', 'player', 'architect 2026-11-30: production 2026-11 headlines'),
  ('Vanessa DiBernardo', 'player', 'architect 2026-11-30: production 2026-11 headlines'),
  ('Lily Yohannes', 'player', 'architect 2026-11-30: production 2026-11 headlines');

-- 4. Every piece of women's evidence an article carries, for the linker and
-- for a person reading a removal plan: 'words', 'address <path>',
-- 'category <the publisher''s category>', 'name <full name>'.
--
-- A listed name counts where a headline writes it in full. In a summary only
-- where the person is the story's subject -- a headline writes her first name
-- or her surname ("Fowler helps Man City fly ...", "... says Ho") -- and no
-- headline or summary writes a catalogued person of the same surname by
-- another full name: a Chelsea story about Reece James whose summary names
-- his sister Lauren James is the men's.
CREATE FUNCTION news_womens_evidence(p_article uuid) RETURNS text[]
  LANGUAGE sql STABLE
  AS $$
    WITH version AS (
      SELECT v.headline, v.summary,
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
                      WHERE news_womens_words(v.headline) OR news_womens_words(v.summary))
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

COMMENT ON FUNCTION news_womens_evidence(uuid) IS
  'The women''s football evidence an article carries: words of any version, its address path, a publisher''s category, a listed full name (T-1996, D-476).';

CREATE FUNCTION news_womens_article(p_article uuid) RETURNS boolean
  LANGUAGE sql STABLE
  AS $$ SELECT cardinality(news_womens_evidence(p_article)) > 0 $$;

COMMENT ON FUNCTION news_womens_article(uuid) IS
  'Whether an article is women''s football by any evidence of news_womens_evidence (T-1996, D-476).';

-- 5. Youth. An age group as a youth side's label is written tight: "U21",
-- "U-21", "u21s", "Under-21s", "Sub-17" -- never "under 20" with a space,
-- which is a count ("under 20 seconds", "under 20 league games").
--   * 'age-group label': the headline opens with a tight age group, at most a
--     match's kind after it, then a separator: "U21 | France 1-2 Italy", "U21:
--     ...", "U21 Friendly | Italy 2-2 Belgium". Not "Under 20 seconds: the
--     fastest goals", not "U20 USA international an option for Roma".
--   * 'youth competition': a closed list of names. A tight age group right
--     before "World Cup", "Euro(s)", "European Championship", "Championship",
--     "EM"/"WM", "Asian Cup", "Africa Cup (of Nations)", "AFCON" or "Premier
--     League" ("U17 World Cup", "UEFA U21 Championship", "AFC U17 Asian Cup",
--     "u18 Premier League Cup", "U21-EM"), unless the word before it ranks or
--     counts ("best", "most", "than", ...) or the word after the name does
--     ("record", "games", "goals", "stars", ...): "the best under-21 Premier
--     League stars", "Under-23 Premier League record for Saka" are senior
--     stories. "Mundial Sub-17". "UEFA Youth League", "Youth League", "FA Youth
--     Cup", "Youth Cup", "PL2". "Premier League 2" only as the competition's
--     name: written with spaces, at the headline's end or before a match's
--     word -- not "Premier League: 2 things we learned", "Premier League 2
--     points clear".
--   Not "under-20 scoring record", "1 in u21 squad", "U21 star".
CREATE FUNCTION news_youth_kind(headline text) RETURNS text
  LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
  AS $$
DECLARE
  written text;
  t text;
  tight text := '(u-?|under-|sub-?)(1[3-9]|2[0-3])s?';
  label_kind text := '(friendly|friendlies|international|internationals|qualifier|qualifiers'
                     || '|highlights|report|preview|reaction)';
  names text := '(world cup|euros?|european championships?|championships?|em|wm|asian cup'
                || '|africa cup of nations|africa cup|afcon|premier league)';
  counting_before text := '(than|most|best|fewest|top|youngest|oldest|highest|lowest|worst|greatest|leading)';
  counting_after text := '(records?|games|matches|goals|appearances|apps|caps|minutes|seconds|years'
                         || '|stars?|players|starts|points|assists)';
  pl2_after text := '(zzend|clash|match|game|fixture|win|victory|defeat|draw|title|final|semi|opener'
                    || '|action|debut|round|tie|side|squad|leaders|table|season|campaign|play|playoff'
                    || '|playoffs|winners|champions|cup|report|highlights|preview)';
  m text[];
BEGIN
  IF headline IS NULL THEN
    RETURN NULL;
  END IF;
  written := public.unaccent('public.unaccent', headline);
  IF written ~* ('^[^[:alnum:]]*' || tight || '([[:space:]]+' || label_kind || ')?[[:space:]]*[|:–—]') THEN
    RETURN 'age-group label';
  END IF;
  -- The tight age groups become one word, so the folded text tells them from
  -- a count ("under 20").
  t := ' zzstart ' || COALESCE(public.news_text_key(
         regexp_replace(written, '(^|[^[:alnum:]])' || tight || '(?=[^[:alnum:]]|$)', '\1 zzage ', 'gi')),
         '') || ' zzend ';
  FOR m IN SELECT regexp_matches(t, ' (\S+) zzage ' || names || ' (\S+)', 'g') LOOP
    CONTINUE WHEN m[1] ~ ('^' || counting_before || '$') OR m[array_length(m, 1)] ~ ('^' || counting_after || '$');
    RETURN 'youth competition';
  END LOOP;
  IF t ~ ' mundial zzage '
     OR t ~ ' (youth league|youth cup|pl2) '
     OR (written ~* '(^|[^[:alnum:]])premier[[:space:]]+league[[:space:]]+2([^[:alnum:]]|$)'
         AND t ~ (' premier league 2 ' || pl2_after || ' ')) THEN
    RETURN 'youth competition';
  END IF;
  RETURN NULL;
END
$$;

COMMENT ON FUNCTION news_youth_kind(text) IS
  'Whether a headline is youth football by its own words: a tight age-group label opening it, or a youth competition by name (T-1996, D-476).';

-- Whether a headline names a match one of whose sides carries an age group:
-- a catalogued team (name or alias, club or national) right before a tight
-- age group ("U21", "Under-21s", as news_youth_kind reads it; never "under
-- 20"), possessive allowed, AND a match's word right after the age group
-- ("England Under-21s beat France", "Scotland U21s thump Ukraine", "Italy U21
-- starting XI against France", "England U21 2-1 France") or a match's word
-- right before the team ("win over Dortmund u19s"). A youth side alone is a
-- player's description, not a match: "Liverpool beat Manchester United as
-- England U21 star shines" is the senior match's. Reads the whole catalogue,
-- not only what the article links, so a side D-215 refuses (the youth side
-- itself) still counts.
CREATE FUNCTION news_youth_side(headline text) RETURNS boolean
  LANGUAGE plpgsql STABLE PARALLEL SAFE
  AS $$
DECLARE
  w text[];
  n int;
  i int;
  e int;
  s int;
  next_word int;
  candidate text;
  after text;
  match_after text := '^ (s )?(beat|beats|v|vs|versus|thump|thumps|thumped|thrash|thrashes|thrashed'
                      || '|edge|edges|edged|stun|stuns|stunned|down|downs|downed|hold|holds|held|draw|draws'
                      || '|drew|lose|loses|lost|fall|falls|fell|defeat|defeats|defeated|sink|sinks|sank'
                      || '|crush|crushes|crushed|rout|routs|routed|hammer|hammers|hammered|overcome|overcomes'
                      || '|overcame|see off|sees off|saw off|win|wins|won|victory|clash|starting xi'
                      || '|starting line up|starting lineup|line up|lineup|xi|player ratings|ratings'
                      || '|[0-9]{1,2} [0-9]{1,2}) ';
  match_before text[] := ARRAY['v', 'vs', 'versus', 'against', 'over', 'beat', 'beats', 'past',
                               'face', 'faces', 'facing', 'host', 'hosts', 'hosting', 'meet', 'meets'];
  tight text := '(u-?|under-|sub-?)(1[3-9]|2[0-3])s?';
BEGIN
  IF headline IS NULL OR headline !~* ('(^|[^[:alnum:]])' || tight || '([^[:alnum:]]|$)') THEN
    RETURN false;
  END IF;
  -- The tight age groups (news_youth_kind) as one word; "under 20" stays a count.
  w := public.news_folded_words(
         regexp_replace(public.unaccent('public.unaccent', headline),
                        '(^|[^[:alnum:]])' || tight || '(?=[^[:alnum:]]|$)', '\1 zzage ', 'gi'));
  n := cardinality(w);
  FOR i IN 2..n LOOP
    CONTINUE WHEN w[i] <> 'zzage';
    next_word := i + 1;
    e := i - 1;
    IF w[e] = 's' THEN
      e := e - 1;
    END IF;
    CONTINUE WHEN e < 1;
    after := ' ' || array_to_string(w[next_word:next_word + 2], ' ') || ' ';
    FOR s IN REVERSE e..greatest(1, e - 3) LOOP
      CONTINUE WHEN NOT (after ~ match_after OR COALESCE(w[s - 1], '') = ANY (match_before));
      candidate := array_to_string(w[s:e], ' ');
      IF EXISTS (SELECT 1 FROM public.team t
                  WHERE public.search_key(t.name) LIKE '%' || w[e] || '%'
                    AND public.news_text_key(t.name) = candidate)
         OR EXISTS (SELECT 1 FROM public.entity_alias a
                     WHERE a.entity_type = 'team'
                       AND public.search_key(a.alias) LIKE '%' || w[e] || '%'
                       AND public.news_text_key(a.alias) = candidate) THEN
        RETURN true;
      END IF;
    END LOOP;
  END LOOP;
  RETURN false;
END
$$;

COMMENT ON FUNCTION news_youth_side(text) IS
  'Whether a headline names a match one of whose sides is a catalogued team with an age group ("England Under-21s beat France", "win over Dortmund u19s") (T-1996, D-476).';

CREATE FUNCTION news_youth_evidence(p_article uuid) RETURNS text[]
  LANGUAGE sql STABLE
  AS $$
    SELECT COALESCE(array_agg(DISTINCT k ORDER BY k), '{}')
      FROM (SELECT news_youth_kind(v.headline) AS k
              FROM article_version v WHERE v.article_id = p_article
            UNION ALL
            SELECT 'side with an age group'
              FROM article_version v WHERE v.article_id = p_article AND news_youth_side(v.headline)) x
     WHERE k IS NOT NULL
  $$;

COMMENT ON FUNCTION news_youth_evidence(uuid) IS
  'The youth football evidence of an article''s headlines: an age-group label, a youth competition, a side with an age group (T-1996, D-476).';

CREATE FUNCTION news_youth_article(p_article uuid) RETURNS boolean
  LANGUAGE sql STABLE
  AS $$ SELECT cardinality(news_youth_evidence(p_article)) > 0 $$;

COMMENT ON FUNCTION news_youth_article(uuid) IS
  'Whether an article is youth football by news_youth_evidence: it files no senior national team, no senior competition and no match (T-1996, D-476).';

-- 6. D-217's function with the women's judgement on competitions as on teams,
-- and the youth judgement on senior national teams and senior competitions.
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

COMMENT ON FUNCTION news_named_entities(uuid, int, boolean) IS
  'The teams and competitions an article''s headlines write as names, by id (T-142, T-1396, D-211), teams by news_team_written (T-1400, D-215; T-1411, D-217); a men''s team or competition never from women''s football, a senior national team or senior competition never from youth football (T-1996, D-476). from_links: only re-check the entities already linked.';

-- Down Migration

-- D-217's function comes back as migration 1765864000000 left it. No stored
-- link was changed by the up migration, so none is restored.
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
      SELECT COALESCE(bool_or(news_names_women(v.headline) OR news_names_women(v.summary)), false) AS named
        FROM version v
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
             t.kind, t.gender, t.age_group
        FROM hit
        LEFT JOIN team t ON hit.entity_type = 'team' AND t.id = hit.entity_id
    )
    SELECT DISTINCT j.entity_type, j.entity_id
      FROM judged j, longer, moment, women, nations
     WHERE CASE
             WHEN j.team_id IS NULL THEN
               EXISTS (SELECT 1 FROM version h WHERE news_name_written(h.headline, j.label, longer.names))
             ELSE
               (j.gender = 'women') = women.named
               AND EXISTS (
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

COMMENT ON FUNCTION news_named_entities(uuid, int, boolean) IS
  'The teams and competitions an article''s headlines write as names, by id (T-142, T-1396, D-211), teams by news_team_written (T-1400, D-215; T-1411, D-217). from_links: only re-check the entities already linked.';

DROP FUNCTION news_youth_article(uuid);
DROP FUNCTION news_youth_evidence(uuid);
DROP FUNCTION news_youth_side(text);
DROP FUNCTION news_youth_kind(text);
DROP FUNCTION news_womens_article(uuid);
DROP FUNCTION news_womens_evidence(uuid);
DROP TABLE news_womens_name;
DROP FUNCTION news_womens_address(text);
DROP FUNCTION news_address_path(text);
DROP FUNCTION news_womens_words(text);
