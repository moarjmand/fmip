-- Up Migration
-- T-2001 (D-476 amended): the women's WORDS evidence counts only in a
-- headline or in the first sentence of a summary, and a men's marker in the
-- same text cancels it. Names, address and categories are unchanged.
--
-- The production removal dry run of 2026-12-01 (runbook section 10, 360
-- links) showed the live rule of T-1996 refusing men's links on men's
-- stories whose summary named women's football far below the lead. Agência
-- Brasil's summaries are nearly the whole text (1,600 to 5,400 characters)
-- and end with "Notícias relacionadas: ... Copa Feminina ..."; its men's
-- Brasileirão, Libertadores and Copa do Brasil items carried the women's
-- word at character 470 or later, its women's items (Copinha F) in the first
-- sentence. A read-only query of the 59 words-only articles (82 plan rows):
--   * every one of the 25 men's articles has the word after its summary's
--     first sentence (Agência Brasil; "Steinar Pedersen On Dortmund ..." at
--     183 after a first sentence ending at 143; the Milan youth schedule;
--     Mitre's ball, whose first sentence is "The What Do You Call It?");
--   * every one of the 34 women's articles has it in a headline or in the
--     summary's first sentence ("... in the UEFA Women's Champions League
--     league phase.", "... the third round of the Women's FA Cup.", "Barcelona
--     beat Real Madrid 7-0 in Liga F on Sunday ...").
-- A fixed character cut would not do: Yahoo's men's summaries are 200
-- characters long and name the women's side within them.
--
-- And "Liga F" is read with its capital F: Yahoo cuts a summary at 200
-- characters, and "La Liga f..." is "La Liga football" cut short. The
-- Brazilian women's competitions' own short names ("Copinha F", "Paulista F",
-- "Paulistão F", "Brasileirão F", "Carioca F") are women's words.

-- D-476's words, "Liga F" with its capital, the Brazilian "... F" names.
CREATE OR REPLACE FUNCTION news_womens_words(input text) RETURNS boolean
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$
    SELECT COALESCE(
             public.unaccent('public.unaccent', input)
               ~* ('(^|[^[:alpha:]])(women|womens|lionesses|wnt|uswnt|nwsl|wsl|uwcl|frauen|girls'
                   || '|wfc|arkema|premiere ligue|matildas|femenino|femenina|feminino'
                   || '|feminina|femminile|feminine|frauenfussball)([^[:alpha:]]|$)')
             OR public.unaccent('public.unaccent', input)
                  ~* '(^|[^[:alpha:]])ladies(?![^[:alpha:]]*(s[^[:alpha:]]+)?(day|days|night|nights)([^[:alpha:]]|$))([^[:alpha:]]|$)'
             OR public.unaccent('public.unaccent', input)
                  ~ ('(^|[^[:alpha:]])([Ll]iga|LIGA|[Cc]opinha|COPINHA|[Pp]aulista|PAULISTA|[Pp]aulistao|PAULISTAO'
                     || '|[Bb]rasileirao|BRASILEIRAO|[Cc]arioca|CARIOCA) F([^[:alpha:]]|$)')
             OR input ~ '(^|[^[:alpha:]])WCL([^[:alpha:]]|$)',
           false)
  $$;

COMMENT ON FUNCTION news_womens_words(text) IS
  'Whether a headline, summary lead or category names women''s football: D-215''s words and the measured ones, "ladies" not before "day" or "night", "Liga F" and the Brazilian "Copinha F", "Paulista F", ... with their capital F (T-1996, T-2001, D-476).';

-- Whether a text names men's football: "men's", "masculino/a", "masculin(e)",
-- "Herren", "maschile". A mixed text ("in the men's and women's game", "time
-- masculino ... feminino") is no women's football by its words.
CREATE FUNCTION news_mens_words(input text) RETURNS boolean
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$
    SELECT COALESCE(
             public.unaccent('public.unaccent', input)
               ~* ('(^|[^[:alpha:]])(men[''’]?s|masculino|masculina|masculinos|masculinas|masculin|masculine'
                   || '|herren|maschile|maschili)([^[:alpha:]]|$)'),
           false)
  $$;

COMMENT ON FUNCTION news_mens_words(text) IS
  'Whether a text names men''s football ("men''s", "masculino", "Herren", "maschile"): it cancels the women''s words of the same text (T-2001, D-476).';

-- A summary's lead: its first sentence, ending at ".", "!", "?" or "…" (a
-- closing quote allowed) before a space or the end, at the 20th character or
-- later, and not after a number, a single letter or a short abbreviation
-- ("1. FC Köln", "U.S.", "St.", "vs.", "Mr.", "Dr.", "No."). Where no sentence
-- ends within 400 characters, the first 400, to the end of the word.
CREATE FUNCTION news_summary_lead(summary text) RETURNS text
  LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
  AS $$
DECLARE
  n int := 0;
  pos int;
  word text;
BEGIN
  IF summary IS NULL THEN
    RETURN NULL;
  END IF;
  LOOP
    n := n + 1;
    pos := regexp_instr(summary, '[.!?…]["”’'')]?([[:space:]]|$)', 1, n);
    EXIT WHEN pos = 0 OR pos > 400;
    CONTINUE WHEN pos < 20;
    word := substring(left(summary, pos - 1) from '([[:alnum:]]+)$');
    CONTINUE WHEN word IS NOT NULL
      AND (word ~ '^[0-9]+$' OR length(word) = 1
           OR lower(word) IN ('st', 'vs', 'mr', 'mrs', 'ms', 'dr', 'jr', 'sr', 'nr', 'no', 'fc', 'ac', 'sc'));
    RETURN left(summary, pos);
  END LOOP;
  -- (A regular expression counts to 255 at most, so the cut is left() and the
  -- rest of the word it falls in.)
  RETURN left(summary, 400) || COALESCE(substring(substr(summary, 401) from '^[^[:space:]]*'), '');
END
$$;

COMMENT ON FUNCTION news_summary_lead(text) IS
  'A summary''s first sentence (from the 20th character, not after a number, a letter or an abbreviation), else its first 400 characters: where the women''s words of a summary count (T-2001, D-476).';

-- T-1996's evidence with the words judged per text: a headline, or a
-- summary's lead, carries a women's word and no men's one; a lead's word
-- counts only where the headline carries no men's word either. Names (in a
-- headline, or a summary where she is the subject), the address and the
-- categories are as T-1996 left them.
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

COMMENT ON FUNCTION news_womens_evidence(uuid) IS
  'The women''s football evidence an article carries: words of a headline or a summary''s first sentence without a men''s word, its address path, a publisher''s category, a listed full name (T-1996, T-2001, D-476).';

-- Down Migration

-- T-1996's two functions as migration 1765901899600 left them; the two new
-- ones are dropped after, since nothing else calls them.
CREATE OR REPLACE FUNCTION news_womens_evidence(p_article uuid) RETURNS text[]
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

CREATE OR REPLACE FUNCTION news_womens_words(input text) RETURNS boolean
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

DROP FUNCTION news_summary_lead(text);
DROP FUNCTION news_mens_words(text);
