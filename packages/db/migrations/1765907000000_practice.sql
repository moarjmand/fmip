-- Up Migration
-- The practice page of the forecast model (T-2499, D-662): a person sets how
-- much of each kind of data's learned effect is used, tries it on past
-- matches, and may freeze a setting that coming matches then judge.
--
-- Everything here is apart from the site's own forecasts. Nothing outside the
-- module `practice` reads these tables, and nothing in them is served without
-- a console session. No row is a member's.
--
--   * `practice_edition` and `practice_column`: one fixed version of the
--     table of past matches, and the sums a run fits its kinds of data from;
--   * `practice_run`: one press of the button, numbered without a gap, since
--     the bar a gain must clear rises with the count;
--   * `practice_setting`: a run somebody froze, in one of five places;
--   * `practice_coming`: the same numbers for a match to come;
--   * `practice_forecast`: what a frozen setting said of it, before kick-off;
--   * `practice_verdict`: the one judgement of a frozen setting.
--
-- All are append-only but for the one end of a setting. Every time is the
-- database's own clock, whatever the writer sends.

-- New tables; the keys to `fixture` and `console_user` take a short lock there.
SET LOCAL lock_timeout = '5s';

CREATE TABLE practice_edition (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number          integer NOT NULL UNIQUE CHECK (number > 0),
  -- The version of the code that made it.
  recipe          text NOT NULL CHECK (recipe ~ '^practice-table@[0-9]+\.[0-9]+\.[0-9]+$'),
  -- What a match may know: matches that kicked off before 21:00 UTC on the eve
  -- of its own UTC day. "After the line-ups" would be a second value.
  cutoff          text NOT NULL DEFAULT 'day_before' CHECK (cutoff IN ('day_before')),
  -- [{key, version, numbers, covered}]: the kinds of data, how many numbers each
  -- is made of, and the share of matches with one.
  families        jsonb NOT NULL CHECK (jsonb_typeof(families) = 'array' AND jsonb_array_length(families) BETWEEN 1 AND 40
                                                 AND octet_length(families::text) <= 8192),
  -- What the numbers in the columns `competition` and `period` stand for.
  competitions    uuid[] NOT NULL CHECK (cardinality(competitions) BETWEEN 1 AND 255),
  periods         text[] NOT NULL CHECK (cardinality(periods) BETWEEN 1 AND 255 AND octet_length(periods::text) <= 8192),
  -- For each half-year, and then for coming matches: the last day learned from,
  -- and what turns a match's own numbers into the ones stored here.
  fit             jsonb NOT NULL CHECK (jsonb_typeof(fit) = 'object' AND octet_length(fit::text) <= 1048576),
  -- For each of the same: the weights of strength alone, and the first and second
  -- derivatives of the loss there over all numbers, as 8-byte floats. A run solves
  -- the weights of just the kinds of data that are on from these.
  sums            bytea NOT NULL CHECK (octet_length(sums) <= 4194304),
  first_day       date NOT NULL,
  last_day        date NOT NULL,
  -- The last day the fit for coming matches learned from.
  learned_to      date NOT NULL,
  matches         integer NOT NULL CHECK (matches BETWEEN 1 AND 200000),
  records_sha256  text NOT NULL CHECK (records_sha256 ~ '^[0-9a-f]{64}$'),
  content_sha256  text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  built_at        timestamptz NOT NULL DEFAULT now(),
  -- The transaction that made it, and the only one that adds a column to it.
  built_in        xid8 NOT NULL DEFAULT pg_current_xact_id(),
  built_by        text NOT NULL CHECK (btrim(built_by) <> '' AND char_length(built_by) <= 60),
  reason          text NOT NULL CHECK (btrim(reason) <> '' AND char_length(reason) <= 300),
  CONSTRAINT practice_edition_days CHECK (first_day <= last_day AND last_day <= learned_to)
);

-- One column of an edition: a value a match, in the edition's order.
CREATE TABLE practice_column (
  edition_id  uuid NOT NULL REFERENCES practice_edition (id) ON DELETE RESTRICT,
  name        text NOT NULL CHECK (char_length(name) <= 60),
  -- Bytes a value: 1 a small number, 4 a 32-bit one, 16 a match's id.
  width       smallint NOT NULL CHECK (width IN (1, 4, 16)),
  bytes       bytea NOT NULL,
  PRIMARY KEY (edition_id, name)
);
-- Packing saves about 8% and is paid at every reading.
ALTER TABLE practice_column ALTER COLUMN bytes SET STORAGE EXTERNAL;
ALTER TABLE practice_edition ALTER COLUMN sums SET STORAGE EXTERNAL;

CREATE TABLE practice_run (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- One count, for both people and every edition, league and period.
  number           integer NOT NULL UNIQUE CHECK (number > 0),
  edition_id       uuid NOT NULL REFERENCES practice_edition (id) ON DELETE RESTRICT,
  -- {dials: {kind: 0..150}, competitions: [uuid] or null, periods: [text] or null}
  -- A kind at 0 is not in the fit at all.
  question         jsonb NOT NULL CHECK (
                     jsonb_typeof(question) = 'object' AND question ? 'dials'
                     AND jsonb_typeof(question -> 'dials') = 'object' AND octet_length(question::text) <= 16384),
  question_sha256  text NOT NULL CHECK (question_sha256 ~ '^[0-9a-f]{64}$'),
  -- The version of the arithmetic and of the interval.
  method           text NOT NULL CHECK (method ~ '^practice-run@[0-9]+$'),
  matches          integer NOT NULL CHECK (matches > 0),
  weeks            integer NOT NULL CHECK (weeks > 0),
  -- Points (0.001 of log loss) better than strength alone, and their standard error.
  gain             double precision NOT NULL,
  spread           double precision NOT NULL,
  -- How many standard errors a gain had to clear at this number.
  bar              double precision NOT NULL,
  answer           text NOT NULL CHECK (answer IN ('better', 'worse', 'no_difference', 'too_few')),
  result           jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object' AND octet_length(result::text) <= 65536),
  note             text CHECK (btrim(note) <> '' AND char_length(note) <= 200),
  run_by           uuid NOT NULL REFERENCES console_user (id) ON DELETE RESTRICT,
  run_at           timestamptz NOT NULL DEFAULT now(),
  -- The same question asked again is the same run.
  CONSTRAINT practice_run_question_once UNIQUE (edition_id, method, question_sha256),
  CONSTRAINT practice_run_numbers CHECK (
    gain NOT IN ('NaN', 'Infinity', '-Infinity')
    AND spread >= 0 AND spread < 'Infinity' AND bar >= 0 AND bar < 'Infinity'),
  -- The answer is what its own numbers say, and nothing else. A method that
  -- judges by another rule brings that rule here in its own migration.
  CONSTRAINT practice_run_answer CHECK (method = 'practice-run@1' AND answer = CASE
    WHEN matches < 2500 OR weeks < 40 THEN 'too_few'
    WHEN gain - bar * spread > 0 AND gain >= 1 THEN 'better'
    WHEN gain + bar * spread < 0 AND gain <= -1 THEN 'worse' ELSE 'no_difference' END)
);

-- A frozen run. Its dials and its edition are the run's, and are not copied.
CREATE TABLE practice_setting (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id          uuid NOT NULL REFERENCES practice_run (id) ON DELETE RESTRICT,
  place           smallint NOT NULL CHECK (place BETWEEN 1 AND 5),
  name            text NOT NULL CHECK (btrim(name) <> '' AND char_length(name) <= 60),
  reason          text NOT NULL CHECK (btrim(reason) <> '' AND char_length(reason) <= 300),
  -- Both are fixed here: a test is never made longer, nor its verdict easier.
  matches_needed  integer NOT NULL CHECK (matches_needed BETWEEN 1000 AND 10000),
  level           double precision NOT NULL CHECK (level > 0 AND level <= 0.05),
  frozen_by       uuid NOT NULL REFERENCES console_user (id) ON DELETE RESTRICT,
  frozen_at       timestamptz NOT NULL DEFAULT now(),
  -- By its verdict (nobody's name) or by a person who stopped it.
  ended_at        timestamptz,
  ended_by        uuid REFERENCES console_user (id) ON DELETE RESTRICT,
  ended_why       text CHECK (btrim(ended_why) <> '' AND char_length(ended_why) <= 300),
  CONSTRAINT practice_setting_end CHECK (
    (ended_at IS NULL) = (ended_why IS NULL) AND (ended_at IS NOT NULL OR ended_by IS NULL))
);
CREATE UNIQUE INDEX practice_setting_place_idx ON practice_setting (place) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX practice_setting_run_idx ON practice_setting (run_id) WHERE ended_at IS NULL;

-- A match to come as an edition's last fit sees it.
CREATE TABLE practice_coming (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id   uuid NOT NULL REFERENCES practice_edition (id) ON DELETE RESTRICT,
  fixture_id   uuid NOT NULL REFERENCES fixture (id) ON DELETE RESTRICT,
  -- This, the kick-off and the two sides are the match's own at that moment,
  -- whatever the writer sends. The day is the UTC one of the kick-off: a match
  -- moved to another day gets a row of that day, and this one counts nowhere.
  match_day    date NOT NULL,
  kickoff_at   timestamptz NOT NULL,
  -- Who was at home then, so that a match turned round later is not judged as
  -- if in a mirror. Not a key: a club may be merged into another one later.
  home_team_id uuid NOT NULL,
  away_team_id uuid NOT NULL,
  -- The league's usual rates, as log-odds against the draw.
  base_home    double precision NOT NULL CHECK (abs(base_home) < 100),
  base_away    double precision NOT NULL CHECK (abs(base_away) < 100),
  -- In the edition's order, null where nothing is known.
  numbers      jsonb NOT NULL CHECK (
                 jsonb_typeof(numbers) = 'array' AND octet_length(numbers::text) <= 8192
                 AND NOT jsonb_path_exists(numbers,
                   'strict $[*] ? (!(@.type() == "null" || (@.type() == "number" && @.abs() < 1000)))')),
  made_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT practice_coming_once UNIQUE (edition_id, fixture_id, match_day)
);
CREATE INDEX practice_coming_fixture_idx ON practice_coming (fixture_id);

-- What a frozen setting said of a match, written before it began.
CREATE TABLE practice_forecast (
  setting_id  uuid NOT NULL REFERENCES practice_setting (id) ON DELETE RESTRICT,
  coming_id   uuid NOT NULL REFERENCES practice_coming (id) ON DELETE RESTRICT,
  p_home      double precision NOT NULL CHECK (p_home > 0 AND p_home < 1),
  p_draw      double precision NOT NULL CHECK (p_draw > 0 AND p_draw < 1),
  p_away      double precision NOT NULL CHECK (p_away > 0 AND p_away < 1),
  made_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (setting_id, coming_id),
  CONSTRAINT practice_forecast_whole CHECK (abs(p_home + p_draw + p_away - 1) < 0.000001)
);
CREATE INDEX practice_forecast_coming_idx ON practice_forecast (coming_id);

-- The one judgement of a frozen setting.
CREATE TABLE practice_verdict (
  setting_id   uuid PRIMARY KEY REFERENCES practice_setting (id) ON DELETE RESTRICT,
  -- The first whole UTC day by which enough matches had a result.
  through_day  date NOT NULL,
  matches      integer NOT NULL CHECK (matches > 0),
  gain         double precision NOT NULL,
  low          double precision NOT NULL,
  high         double precision NOT NULL,
  answer       text NOT NULL CHECK (answer IN ('better', 'worse', 'no_difference')),
  method       text NOT NULL CHECK (method ~ '^practice-verdict@[0-9]+$'),
  result       jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object' AND octet_length(result::text) <= 65536),
  -- [[coming_id, outcome]]: what it counted, so that it can be worked out
  -- again after a result is corrected.
  evidence     jsonb NOT NULL,
  made_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT practice_verdict_range CHECK (
    low > '-Infinity' AND low <= gain AND gain <= high AND high < 'Infinity'),
  CONSTRAINT practice_verdict_evidence CHECK (
    jsonb_typeof(evidence) = 'array' AND jsonb_array_length(evidence) = matches
    AND octet_length(evidence::text) <= 1048576),
  CONSTRAINT practice_verdict_answer CHECK (answer = CASE
    WHEN low > 0 THEN 'better' WHEN high < 0 THEN 'worse' ELSE 'no_difference' END)
);

-- Every function below looks our own tables up first: a role that may make a
-- temporary table could else lay one of the same name over ours.

-- ---------------------------------------------------------------------------
-- An edition is whole when it is committed, and closed after that.
-- ---------------------------------------------------------------------------
CREATE FUNCTION practice_edition_stamp() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.built_at := clock_timestamp();
  NEW.built_in := pg_current_xact_id();
  RETURN NEW;
END;
$$;
CREATE TRIGGER practice_edition_stamp
  BEFORE INSERT ON practice_edition FOR EACH ROW EXECUTE FUNCTION practice_edition_stamp();

-- How many numbers the kinds of data are made of; null when one does not say,
-- or is there twice.
CREATE FUNCTION practice_numbers(families jsonb) RETURNS integer
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN bool_and(coalesce(
           f ->> 'key' ~ '^[a-z][a-z0-9_]{0,30}$' AND f ->> 'version' ~ '^[1-9][0-9]{0,3}$'
           AND f ->> 'numbers' ~ '^[1-9]$', false)) AND count(DISTINCT f ->> 'key') = count(*)
         THEN sum((f ->> 'numbers')::integer)::integer END
    FROM jsonb_array_elements(families) f
$$;

-- The columns an edition has: those it must, and the lines it may lack.
CREATE FUNCTION practice_column_names(families jsonb) RETURNS TABLE (name text, width integer, needed boolean)
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  VALUES ('fixture', 16, true), ('day', 4, true),
         ('competition', 1, true), ('period', 1, true), ('outcome', 1, true)
  UNION ALL
  SELECT line || side, 4, line = 'base'
    FROM unnest(ARRAY['base', 'price', 'site']) line, unnest(ARRAY['_home', '_away']) side
  UNION ALL
  SELECT 'number:' || (f ->> 'key') || ':' || n, 4, true
    FROM jsonb_array_elements(families) f, generate_series(1, (f ->> 'numbers')::integer) n
$$;

CREATE FUNCTION practice_column_fits() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  rows_of integer;
  maker   xid8;
  known   boolean;
BEGIN
  SELECT e.matches, e.built_in,
         (NEW.name, NEW.width) IN (SELECT n.name, n.width FROM practice_column_names(e.families) n)
    INTO rows_of, maker, known
    FROM practice_edition e WHERE e.id = NEW.edition_id;
  -- Not by a time: a transaction opened before the edition's own could outlast it.
  IF maker IS DISTINCT FROM pg_current_xact_id() THEN
    RAISE EXCEPTION 'edition % is closed: a column of it is written with it, or in a new edition', NEW.edition_id
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF known IS NOT TRUE THEN
    RAISE EXCEPTION 'an edition of these families has no column % of % bytes', NEW.name, NEW.width
      USING ERRCODE = 'check_violation', CONSTRAINT = 'practice_column_known';
  END IF;
  IF octet_length(NEW.bytes) <> rows_of * NEW.width THEN
    RAISE EXCEPTION 'column % has % bytes, not % of % each', NEW.name, octet_length(NEW.bytes), rows_of, NEW.width
      USING ERRCODE = 'check_violation', CONSTRAINT = 'practice_column_length';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER practice_column_fits
  BEFORE INSERT ON practice_column FOR EACH ROW EXECUTE FUNCTION practice_column_fits();

CREATE FUNCTION practice_edition_whole() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  missing text;
  -- Two sides, each with a weight for every number and a constant.
  weights integer := 2 * (practice_numbers(NEW.families) + 1);
BEGIN
  IF weights IS NULL THEN
    missing := 'the key, version or numbers of a family';
  ELSIF octet_length(NEW.sums) <> (cardinality(NEW.periods) + 1) * weights * (weights + 2) * 8 THEN
    missing := 'the sums of every half-year and of the coming matches';
  ELSE
    SELECT string_agg(wanted.name, ', ' ORDER BY wanted.name) INTO missing
      FROM practice_column_names(NEW.families) wanted
     WHERE wanted.needed
       AND NOT EXISTS (SELECT 1 FROM practice_column c WHERE c.edition_id = NEW.id AND c.name = wanted.name);
  END IF;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'edition % is not whole, it lacks: %', NEW.number, missing
      USING ERRCODE = 'check_violation', CONSTRAINT = 'practice_edition_whole';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER practice_edition_whole
  AFTER INSERT ON practice_edition DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION practice_edition_whole();

-- ---------------------------------------------------------------------------
-- A run takes the next number, so none can be left out of the count.
-- ---------------------------------------------------------------------------
CREATE FUNCTION practice_run_next() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  next_number integer;
BEGIN
  SELECT coalesce(max(r.number), 0) + 1 INTO next_number FROM practice_run r;
  IF NEW.number <> next_number THEN
    RAISE EXCEPTION 'run % is not the next one, which is %', NEW.number, next_number
      USING ERRCODE = 'check_violation', CONSTRAINT = 'practice_run_next';
  END IF;
  NEW.run_at := clock_timestamp();
  RETURN NEW;
END;
$$;
CREATE TRIGGER practice_run_next
  BEFORE INSERT ON practice_run FOR EACH ROW EXECUTE FUNCTION practice_run_next();

-- ---------------------------------------------------------------------------
-- A setting starts running, ends once, and never changes otherwise.
-- ---------------------------------------------------------------------------
CREATE FUNCTION practice_setting_starts() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'a setting is frozen before it ends'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'practice_setting_starts';
  END IF;
  NEW.frozen_at := clock_timestamp();
  RETURN NEW;
END;
$$;
CREATE TRIGGER practice_setting_starts
  BEFORE INSERT ON practice_setting FOR EACH ROW EXECUTE FUNCTION practice_setting_starts();

CREATE FUNCTION practice_setting_ends_once() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  -- As it was, with the end it is given: compared as a row, so that no number
  -- is rounded on the way as it would be in a document.
  ended practice_setting := OLD;
BEGIN
  ended.ended_at := NEW.ended_at;
  ended.ended_by := NEW.ended_by;
  ended.ended_why := NEW.ended_why;
  IF OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL OR NEW IS DISTINCT FROM ended THEN
    RAISE EXCEPTION 'a frozen setting changes only by its one end'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.ended_by IS NULL
     AND NOT EXISTS (SELECT 1 FROM practice_verdict v WHERE v.setting_id = NEW.id) THEN
    RAISE EXCEPTION 'a setting without a verdict is stopped by a person'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'practice_setting_ended_by';
  END IF;
  NEW.ended_at := clock_timestamp();
  RETURN NEW;
END;
$$;
CREATE TRIGGER practice_setting_ends_once
  BEFORE UPDATE ON practice_setting FOR EACH ROW EXECUTE FUNCTION practice_setting_ends_once();

-- ---------------------------------------------------------------------------
-- Nothing about a match is written once it has begun. The clock is read at the
-- row, not at the start of the transaction, so a long one cannot slip through.
-- ---------------------------------------------------------------------------
-- The kick-off it was held to is given back, so that nobody reads another one.
CREATE FUNCTION refuse_practice_after_kickoff(match uuid) RETURNS timestamptz
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  f_kickoff    timestamptz;
  f_first_live timestamptz;
  f_status     text;
BEGIN
  SELECT f.kickoff_at, f.first_live_at, f.status INTO f_kickoff, f_first_live, f_status
    FROM fixture f WHERE f.id = match;
  IF f_kickoff IS NULL OR clock_timestamp() >= f_kickoff
     OR prediction_lock_reached(f_kickoff, f_first_live, f_status) THEN
    RAISE EXCEPTION 'the match has begun (kick-off %, status %)', f_kickoff, f_status
      USING ERRCODE = 'PL001', HINT = 'kick-off has passed by the database clock, or the match has been in play';
  END IF;
  RETURN f_kickoff;
END;
$$;

CREATE FUNCTION practice_coming_before_kickoff() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.kickoff_at := refuse_practice_after_kickoff(NEW.fixture_id);
  NEW.made_at := clock_timestamp();
  NEW.match_day := (NEW.kickoff_at AT TIME ZONE 'UTC')::date;
  NEW.home_team_id := (SELECT p.team_id FROM fixture_participant p
                        WHERE p.fixture_id = NEW.fixture_id AND p.side = 'home');
  NEW.away_team_id := (SELECT p.team_id FROM fixture_participant p
                        WHERE p.fixture_id = NEW.fixture_id AND p.side = 'away');
  IF NEW.made_at < (NEW.match_day::timestamp AT TIME ZONE 'UTC') - interval '3 hours' THEN
    RAISE EXCEPTION 'the eve of % is not over: a row reads every match before 21:00 UTC of it', NEW.match_day
      USING ERRCODE = 'check_violation', CONSTRAINT = 'practice_coming_eve';
  END IF;
  IF jsonb_array_length(NEW.numbers) IS DISTINCT FROM
     (SELECT practice_numbers(e.families) FROM practice_edition e WHERE e.id = NEW.edition_id) THEN
    RAISE EXCEPTION 'a row has as many numbers as its edition'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'practice_coming_numbers';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER practice_coming_before_kickoff
  BEFORE INSERT ON practice_coming FOR EACH ROW EXECUTE FUNCTION practice_coming_before_kickoff();

CREATE FUNCTION practice_forecast_before_kickoff() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  match uuid;
BEGIN
  SELECT c.fixture_id INTO match
    FROM practice_coming c
    JOIN practice_setting s ON s.id = NEW.setting_id AND s.ended_at IS NULL
    JOIN practice_run r ON r.id = s.run_id AND r.edition_id = c.edition_id
   WHERE c.id = NEW.coming_id;
  IF match IS NULL THEN
    RAISE EXCEPTION 'the setting has ended, or the row is of another edition'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'practice_forecast_own';
  END IF;
  PERFORM refuse_practice_after_kickoff(match);
  NEW.made_at := clock_timestamp();
  RETURN NEW;
END;
$$;
CREATE TRIGGER practice_forecast_before_kickoff
  BEFORE INSERT ON practice_forecast FOR EACH ROW EXECUTE FUNCTION practice_forecast_before_kickoff();

-- Without nested loops: where the planner takes these tables for empty, a
-- thousand matches would be compared each with each, for ten seconds and more.
CREATE FUNCTION practice_verdict_of_running() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp SET enable_nestloop = off AS $$
DECLARE
  needed  integer;
  counted integer;
BEGIN
  SELECT s.matches_needed INTO needed
    FROM practice_setting s WHERE s.id = NEW.setting_id AND s.ended_at IS NULL FOR UPDATE;
  IF needed IS NULL OR NEW.matches < needed THEN
    RAISE EXCEPTION 'a verdict is on a running setting, after all its % matches', needed
      USING ERRCODE = 'check_violation', CONSTRAINT = 'practice_verdict_due';
  END IF;
  -- One forecast of its own a match, made before the match was in play by
  -- everything known of it now; and the match played to its end, on that day and
  -- the same way round.
  SELECT count(DISTINCT c.fixture_id) INTO counted
    FROM jsonb_array_elements(NEW.evidence) one
    JOIN practice_forecast p ON p.setting_id = NEW.setting_id AND p.coming_id = (one ->> 0)::uuid
    JOIN practice_coming c ON c.id = p.coming_id
    JOIN fixture f ON f.id = c.fixture_id
    LEFT JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
    LEFT JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
   WHERE f.status = 'finished' AND one ->> 1 IN ('0', '1', '2')
     AND c.match_day = (f.kickoff_at AT TIME ZONE 'UTC')::date
     AND h.team_id IS DISTINCT FROM c.away_team_id AND a.team_id IS DISTINCT FROM c.home_team_id
     AND p.made_at < least(f.kickoff_at, coalesce(f.first_live_at, f.kickoff_at));
  IF counted <> NEW.matches THEN
    RAISE EXCEPTION 'a verdict counts % matches, and % of them have a forecast made in time', NEW.matches, counted
      USING ERRCODE = 'check_violation', CONSTRAINT = 'practice_verdict_evidence_own';
  END IF;
  NEW.made_at := clock_timestamp();
  RETURN NEW;
END;
$$;
CREATE TRIGGER practice_verdict_of_running
  BEFORE INSERT ON practice_verdict FOR EACH ROW EXECUTE FUNCTION practice_verdict_of_running();

-- A judged setting has ended: its place is free, and it says nothing more.
CREATE FUNCTION practice_verdict_ends() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE practice_setting SET ended_at = now(), ended_why = 'verdict' WHERE id = NEW.setting_id;
  RETURN NULL;
END;
$$;
CREATE TRIGGER practice_verdict_ends
  AFTER INSERT ON practice_verdict FOR EACH ROW EXECUTE FUNCTION practice_verdict_ends();

-- Two ceilings for a console account, in a clock hour: a run is the arithmetic
-- of every past match and raises everybody's bar; a setting is frozen for weeks.
INSERT INTO rate_limit (action, per_hour) VALUES
  ('console_practice_run', 60),
  ('console_practice_setting', 10)
ON CONFLICT (action) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Append-only.
-- ---------------------------------------------------------------------------
CREATE TRIGGER practice_edition_immutable
  BEFORE UPDATE OR DELETE ON practice_edition FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER practice_edition_no_truncate
  BEFORE TRUNCATE ON practice_edition FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER practice_column_immutable
  BEFORE UPDATE OR DELETE ON practice_column FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER practice_column_no_truncate
  BEFORE TRUNCATE ON practice_column FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER practice_run_immutable
  BEFORE UPDATE OR DELETE ON practice_run FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER practice_run_no_truncate
  BEFORE TRUNCATE ON practice_run FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER practice_setting_kept
  BEFORE DELETE ON practice_setting FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER practice_setting_no_truncate
  BEFORE TRUNCATE ON practice_setting FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER practice_coming_immutable
  BEFORE UPDATE OR DELETE ON practice_coming FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER practice_coming_no_truncate
  BEFORE TRUNCATE ON practice_coming FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER practice_forecast_immutable
  BEFORE UPDATE OR DELETE ON practice_forecast FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER practice_forecast_no_truncate
  BEFORE TRUNCATE ON practice_forecast FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER practice_verdict_immutable
  BEFORE UPDATE OR DELETE ON practice_verdict FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER practice_verdict_no_truncate
  BEFORE TRUNCATE ON practice_verdict FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

COMMENT ON TABLE practice_edition IS
  'One fixed version of the forecast practice table and its fits (T-2499, D-662). Apart from the site''s model; never changed.';
COMMENT ON TABLE practice_column IS
  'A column of a practice edition: one value a match, packed as little-endian bytes. A missing value is NaN.';
COMMENT ON TABLE practice_run IS
  'One counted try on past matches, numbered without a gap (D-662 point 3).';
COMMENT ON TABLE practice_setting IS
  'A frozen run that coming matches judge, in one of five shared places (D-662 point 4).';
COMMENT ON TABLE practice_coming IS
  'A match to come as a practice edition sees it, from matches before 21:00 UTC on its eve, written before kick-off.';
COMMENT ON TABLE practice_forecast IS
  'A frozen setting''s forecast of a match, written before kick-off and never changed. Not the site''s forecast.';
COMMENT ON TABLE practice_verdict IS
  'The one judgement of a frozen setting, with the matches it counted.';

-- Down Migration

SET LOCAL lock_timeout = '5s';

DELETE FROM rate_limit WHERE action IN ('console_practice_run', 'console_practice_setting');
DROP TABLE practice_verdict;
DROP TABLE practice_forecast;
DROP TABLE practice_coming;
DROP TABLE practice_setting;
DROP TABLE practice_run;
DROP TABLE practice_column;
DROP TABLE practice_edition;
DROP FUNCTION practice_verdict_ends();
DROP FUNCTION practice_verdict_of_running();
DROP FUNCTION practice_forecast_before_kickoff();
DROP FUNCTION practice_coming_before_kickoff();
DROP FUNCTION refuse_practice_after_kickoff(uuid);
DROP FUNCTION practice_setting_ends_once();
DROP FUNCTION practice_setting_starts();
DROP FUNCTION practice_run_next();
DROP FUNCTION practice_edition_whole();
DROP FUNCTION practice_column_fits();
DROP FUNCTION practice_column_names(jsonb);
DROP FUNCTION practice_numbers(jsonb);
DROP FUNCTION practice_edition_stamp();
