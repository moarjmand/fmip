-- Up Migration

-- T-2439 (rev-2026-12-01-03, extending D-476): a summary's first sentence also
-- ends after a score ("... won 2-1.") and after a year ("... in 2025."). It ran
-- on into the next one there, whose women's mention then counted for a men's
-- story and took its links away. Only an ordinal, a number of one or two
-- digits that is no score's second side, is passed over. Read when an item is
-- filed; nothing stored is changed.
CREATE OR REPLACE FUNCTION news_summary_lead(summary text) RETURNS text
  LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
  AS $$
DECLARE
  n int := 0;
  pos int;
  word text;
  before text;
BEGIN
  IF summary IS NULL THEN
    RETURN NULL;
  END IF;
  LOOP
    n := n + 1;
    pos := regexp_instr(summary, '[.!?…]["”’'')]?([[:space:]]|$)', 1, n);
    EXIT WHEN pos = 0 OR pos > 400;
    CONTINUE WHEN pos < 20;
    before := left(summary, pos - 1);
    word := substring(before from '([[:alnum:]]+)$');
    -- An ordinal ("1. FC Köln", "8. Spieltag") is a number of one or two digits
    -- that is no score's second side ("won 2-1.", "3:1.", "venció 2 a 1.").
    CONTINUE WHEN word IS NOT NULL
      AND ((word ~ '^[0-9]{1,2}$'
            AND before !~* '[0-9][[:space:]]?([-–—:]|[[:space:]][ax][[:space:]])[[:space:]]?[0-9]{1,2}$')
           OR word ~ '^[[:alpha:]]$'
           OR lower(word) IN ('st', 'vs', 'mr', 'mrs', 'ms', 'dr', 'jr', 'sr', 'nr', 'no', 'fc', 'ac', 'sc',
                              'ca', 'bzw', 'usw', 'inkl', 'sra', 'aprox'));
    RETURN left(summary, pos);
  END LOOP;
  -- (A regular expression counts to 255 at most, so the cut is left() and the
  -- rest of the word it falls in.)
  RETURN left(summary, 400) || COALESCE(substring(substr(summary, 401) from '^[^[:space:]]*'), '');
END
$$;

COMMENT ON FUNCTION news_summary_lead(text) IS
  'A summary''s first sentence (from the 20th character, not after an ordinal, a letter or an abbreviation), else its first 400 characters: where the women''s words of a summary count (T-2001, D-476).';

-- Down Migration

CREATE OR REPLACE FUNCTION news_summary_lead(summary text) RETURNS text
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
