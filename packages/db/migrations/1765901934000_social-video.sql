-- Up Migration

-- ---------------------------------------------------------------------------
-- Short videos for the social posts (T-1934, D-454; resumed by D-521's
-- addition of 2026-12-13). Nothing here renders or publishes: the port, the
-- API's path, the hosting and the publisher come in T-1933, T-1938, T-1942
-- and T-1941. No existing row is updated: `social_post.subject` is a column
-- default, and D-427's migration is not touched.
--
-- `social_video` is one clip: a format (the Remotion composition), a subject
-- (a fixture, or an ISO week for the weekly model check), an aspect, and what
-- it is drawn from, frozen at insert -- the facts, the props, the script, the
-- origin, the director's generation, the template's version. A trigger lets
-- only the render's outcome and the file's deletion time change afterwards;
-- a row is never deleted, so a clip can be rendered again from it.
--
-- The database, not the code, keeps:
--   * the props as an allow-list (rev-2026-11-20-03): every key at every depth
--     is one the format's props type names, and no string reads as an address
--     (D-454 point 5: no crest, logo, photo or address of one);
--   * one prediction product a clip (rule 6): the preview and the weekly check
--     name the statistical model, the result names none;
--   * one live clip per (subject, format, aspect, language), and one render at
--     a time (D-454 point 3);
--   * that a video kind's post carries a rendered clip of its own format and
--     subject, and a card kind's none; that a clip the language model directed
--     makes its post `llm`, which automation never approves (D-427 point 12);
--   * that a fixture has, per network, either the clip's post or the card it
--     stands in for, never both live (T-1938).
--
-- Each video kind is its own `social_automation` row starting at `approval`
-- (the cards' ladder: 14 clean posts in a row, then the owner raises it).
-- ---------------------------------------------------------------------------

-- `social_post`, `social_automation` and `fixture` are read by the jobs: wait at
-- most five seconds for a lock rather than queue every query behind it (D-472).
SET LOCAL lock_timeout = '5s';

-- A value against a shape: `true` is a leaf (a string, number, boolean or
-- null, never an address), an object names its allowed keys, a one-item list
-- is a list of that item. A bag or a list may be null.
CREATE FUNCTION social_video_shape_ok(value jsonb, shape jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  k text;
  v jsonb;
BEGIN
  IF jsonb_typeof(shape) = 'boolean' THEN
    IF jsonb_typeof(value) IN ('object', 'array') THEN
      RETURN false;
    END IF;
    RETURN NOT (jsonb_typeof(value) = 'string'
                AND (value #>> '{}') ~* '^\s*(https?:|//|data:|file:)|(https?|file)://');
  END IF;
  IF jsonb_typeof(value) = 'null' THEN
    RETURN true;
  END IF;
  IF jsonb_typeof(shape) = 'array' THEN
    IF jsonb_typeof(value) <> 'array' THEN
      RETURN false;
    END IF;
    FOR v IN SELECT e FROM jsonb_array_elements(value) AS t(e) LOOP
      IF NOT social_video_shape_ok(v, shape -> 0) THEN
        RETURN false;
      END IF;
    END LOOP;
    RETURN true;
  END IF;
  IF jsonb_typeof(value) <> 'object' THEN
    RETURN false;
  END IF;
  FOR k, v IN SELECT e.key, e.value FROM jsonb_each(value) AS e LOOP
    IF NOT shape ? k OR NOT social_video_shape_ok(v, shape -> k) THEN
      RETURN false;
    END IF;
  END LOOP;
  RETURN true;
END;
$$;

-- The props a format may carry, key by key (`SOCIAL_VIDEO_PROPS_SHAPES` in
-- `packages/contracts/src/social-video.ts` is the same list; the schema spec
-- holds the two together). A format's props change by a new migration that
-- replaces this function, as its template's version does.
CREATE FUNCTION social_video_props_ok(video_format text, props jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  named jsonb := '{"en": true, "fa": true}';
  team jsonb := '{"name": {"en": true, "fa": true}, "code": true, "colour": true}';
  pair jsonb := '{"home": true, "away": true}';
  base jsonb;
  shape jsonb;
BEGIN
  IF jsonb_typeof(props) IS DISTINCT FROM 'object' OR props ->> 'format' IS DISTINCT FROM video_format THEN
    RETURN false;
  END IF;
  base := jsonb_build_object(
    'format', true, 'locale', true, 'fixture_id', true,
    'competition', jsonb_build_object('name', named, 'round', named),
    'home', team, 'away', team, 'kickoff_at', true
  );
  IF video_format = 'matchday-preview' THEN
    shape := base || jsonb_build_object(
      'as_of', true,
      'prediction', jsonb_build_object(
        'product', true,
        'model', '{"name": true, "version": true, "computed_at": true}'::jsonb,
        'percent', '{"home": true, "draw": true, "away": true}'::jsonb
      )
    );
    IF props #>> '{prediction,product}' IS DISTINCT FROM 'statistical_model' THEN
      RETURN false;
    END IF;
  ELSIF video_format = 'full-time-result' THEN
    shape := base || jsonb_build_object(
      'score', pair, 'after_extra_time', true, 'penalties', pair, 'half_time', pair,
      'goals', jsonb_build_array(jsonb_build_object(
        'side', true, 'player', named, 'minute', true, 'added', true, 'kind', true
      ))
    );
  ELSIF video_format = 'weekly-model-check' THEN
    shape := jsonb_build_object(
      'format', true, 'locale', true,
      'week', '{"key": true, "from": true, "to": true}'::jsonb,
      'record', jsonb_build_object(
        'product', true,
        'model', '{"name": true, "versions": [true]}'::jsonb,
        'matches', true, 'hits', true, 'misses', true, 'brier', true
      )
    );
    IF props #>> '{record,product}' IS DISTINCT FROM 'statistical_model' THEN
      RETURN false;
    END IF;
  ELSE
    RETURN false;
  END IF;
  IF props ->> 'locale' IS NULL OR props ->> 'locale' NOT IN ('en', 'fa') THEN
    RETURN false;
  END IF;
  -- A team's colour is text, never a picture: absent, null or `#rrggbb` in lower case (T-2140).
  IF NOT coalesce(
       jsonb_typeof(props #> '{home,colour}') = 'null'
       OR (jsonb_typeof(props #> '{home,colour}') = 'string' AND props #>> '{home,colour}' ~ '^#[0-9a-f]{6}$'),
       true)
     OR NOT coalesce(
       jsonb_typeof(props #> '{away,colour}') = 'null'
       OR (jsonb_typeof(props #> '{away,colour}') = 'string' AND props #>> '{away,colour}' ~ '^#[0-9a-f]{6}$'),
       true) THEN
    RETURN false;
  END IF;
  RETURN social_video_shape_ok(props, shape);
END;
$$;

CREATE TABLE social_video (
  -- Random (version 4): the public address of the file is this id and nothing else (T-1942).
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  format             text NOT NULL,
  subject            text NOT NULL,
  fixture_id         uuid REFERENCES fixture (id) ON DELETE RESTRICT,
  -- The ISO week of a `week` subject (`2026-W50`, Monday first, UTC, as `/model/accuracy` buckets).
  subject_key        text,
  aspect             text NOT NULL,
  origin             text NOT NULL DEFAULT 'template',
  template_version   text NOT NULL,
  facts              jsonb NOT NULL,
  props              jsonb NOT NULL,
  script             jsonb NOT NULL,
  generation         jsonb,
  state              text NOT NULL DEFAULT 'queued',
  sha256             text,
  bytes              bigint,
  duration_ms        integer,
  renderer_versions  jsonb,
  error              text,
  started_at         timestamptz,
  finished_at        timestamptz,
  file_deleted_at    timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT social_video_format CHECK (format IN ('matchday-preview', 'full-time-result', 'weekly-model-check')),
  CONSTRAINT social_video_aspect CHECK (aspect IN ('9:16', '4:5')),
  CONSTRAINT social_video_origin CHECK (origin IN ('template', 'llm')),
  CONSTRAINT social_video_state CHECK (state IN ('queued', 'rendering', 'rendered', 'failed', 'discarded')),
  -- A fixture subject names its fixture; a week names its ISO week and no fixture.
  CONSTRAINT social_video_subject CHECK (
    (subject = 'fixture' AND fixture_id IS NOT NULL AND subject_key IS NULL)
    OR (subject = 'week' AND fixture_id IS NULL
        AND subject_key ~ '^[0-9]{4}-W(0[1-9]|[1-4][0-9]|5[0-3])$')
  ),
  CONSTRAINT social_video_format_subject CHECK (
    (format = 'weekly-model-check') = (subject = 'week')
  ),
  CONSTRAINT social_video_template_version CHECK (
    template_version ~ '^[a-z-]+@[1-9][0-9]*$' AND split_part(template_version, '@', 1) = format
  ),
  CONSTRAINT social_video_facts_object CHECK (jsonb_typeof(facts) = 'object'),
  CONSTRAINT social_video_script_object CHECK (jsonb_typeof(script) = 'object'),
  -- No address in the facts either: a clip is type, numbers and bars (D-454 point 5).
  CONSTRAINT social_video_facts_no_address CHECK (facts::text !~* '"\s*(https?:|data:|file:|//)'),
  -- The allow-list, and the props are of this row's own subject.
  CONSTRAINT social_video_props_allowed CHECK (social_video_props_ok(format, props)),
  CONSTRAINT social_video_props_subject CHECK (
    CASE subject
      WHEN 'fixture' THEN props ->> 'fixture_id' IS NOT DISTINCT FROM fixture_id::text
      ELSE props #>> '{week,key}' IS NOT DISTINCT FROM subject_key
    END
  ),
  -- A directed clip keeps what the language model was asked and answered (D-454 point 8).
  CONSTRAINT social_video_generation CHECK (
    (origin = 'llm' AND generation IS NOT NULL AND jsonb_typeof(generation) = 'object')
    OR (origin = 'template' AND generation IS NULL)
  ),
  -- The outcome is written by a finished render and kept when the clip is discarded.
  CONSTRAINT social_video_outcome CHECK (
    (state IN ('rendered', 'discarded') AND sha256 IS NOT NULL AND bytes IS NOT NULL
      AND duration_ms IS NOT NULL AND renderer_versions IS NOT NULL)
    OR (state <> 'rendered' AND sha256 IS NULL AND bytes IS NULL
      AND duration_ms IS NULL AND renderer_versions IS NULL)
  ),
  CONSTRAINT social_video_outcome_values CHECK (
    sha256 IS NULL
    OR (sha256 ~ '^[0-9a-f]{64}$' AND bytes > 0 AND duration_ms > 0
        AND jsonb_typeof(renderer_versions) = 'object'
        AND coalesce(jsonb_typeof(renderer_versions -> 'remotion') = 'string', false)
        AND coalesce(jsonb_typeof(renderer_versions -> 'browser') = 'string', false)
        AND coalesce(jsonb_typeof(renderer_versions -> 'template') = 'string', false))
  ),
  CONSTRAINT social_video_error CHECK (
    (state = 'failed' AND error IS NOT NULL AND btrim(error) <> '')
    OR (state <> 'failed' AND error IS NULL)
  ),
  CONSTRAINT social_video_times CHECK (
    (state <> 'queued' OR started_at IS NULL)
    AND (state NOT IN ('rendering', 'rendered') OR started_at IS NOT NULL)
    AND (state NOT IN ('queued', 'rendering') OR finished_at IS NULL)
    AND (state NOT IN ('rendered', 'failed') OR finished_at IS NOT NULL)
  ),
  -- Only a file that was written can be deleted.
  CONSTRAINT social_video_file_deleted CHECK (file_deleted_at IS NULL OR sha256 IS NOT NULL)
);

-- One live clip per subject, format, aspect and language; a failed or discarded one makes room.
CREATE UNIQUE INDEX social_video_one_live_fixture
  ON social_video (fixture_id, format, aspect, (props ->> 'locale'))
  WHERE fixture_id IS NOT NULL AND state NOT IN ('failed', 'discarded');
CREATE UNIQUE INDEX social_video_one_live_week
  ON social_video (subject_key, format, aspect, (props ->> 'locale'))
  WHERE subject_key IS NOT NULL AND state NOT IN ('failed', 'discarded');
-- One render at a time (D-454 point 3): two rows are never `rendering` together.
CREATE UNIQUE INDEX social_video_one_rendering ON social_video ((true)) WHERE state = 'rendering';
CREATE INDEX social_video_waiting ON social_video (created_at) WHERE state IN ('queued', 'rendering');
-- The sweep of T-1942: files still on disk.
CREATE INDEX social_video_files ON social_video (finished_at)
  WHERE sha256 IS NOT NULL AND file_deleted_at IS NULL;

-- The frozen columns, the state machine, and which transition may write which column.
CREATE FUNCTION social_video_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  moved boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'social_video rows are never deleted (D-454)';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'queued' THEN
      RAISE EXCEPTION 'a social video is stored queued, not % (D-454)', NEW.state;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.format IS DISTINCT FROM OLD.format
     OR NEW.subject IS DISTINCT FROM OLD.subject
     OR NEW.fixture_id IS DISTINCT FROM OLD.fixture_id
     OR NEW.subject_key IS DISTINCT FROM OLD.subject_key
     OR NEW.aspect IS DISTINCT FROM OLD.aspect
     OR NEW.origin IS DISTINCT FROM OLD.origin
     OR NEW.template_version IS DISTINCT FROM OLD.template_version
     OR NEW.facts IS DISTINCT FROM OLD.facts
     OR NEW.props IS DISTINCT FROM OLD.props
     OR NEW.script IS DISTINCT FROM OLD.script
     OR NEW.generation IS DISTINCT FROM OLD.generation
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a social video is frozen once stored; only its render outcome and its file''s deletion time change (D-454)';
  END IF;

  moved := NEW.state <> OLD.state;
  IF OLD.state = 'failed' THEN
    RAISE EXCEPTION 'a failed social video never changes (D-454)';
  END IF;
  IF moved AND NOT (
       (OLD.state = 'queued' AND NEW.state IN ('rendering', 'failed', 'discarded'))
    OR (OLD.state = 'rendering' AND NEW.state IN ('rendered', 'failed', 'discarded'))
    OR (OLD.state = 'rendered' AND NEW.state = 'discarded')
  ) THEN
    RAISE EXCEPTION 'social video: % -> % is not a transition (D-454)', OLD.state, NEW.state;
  END IF;

  -- The outcome: written once, by the render that finished.
  IF NOT (moved AND NEW.state = 'rendered')
     AND (NEW.sha256, NEW.bytes, NEW.duration_ms, NEW.renderer_versions)
         IS DISTINCT FROM (OLD.sha256, OLD.bytes, OLD.duration_ms, OLD.renderer_versions) THEN
    RAISE EXCEPTION 'a social video''s outcome is written only when its render finishes (D-454)';
  END IF;
  IF NOT (moved AND NEW.state = 'rendering') AND NEW.started_at IS DISTINCT FROM OLD.started_at THEN
    RAISE EXCEPTION 'a social video''s start is written only when its render starts (D-454)';
  END IF;
  IF NOT (moved AND NEW.state IN ('rendered', 'failed'))
     AND NEW.finished_at IS DISTINCT FROM OLD.finished_at THEN
    RAISE EXCEPTION 'a social video''s end is written only when its render ends (D-454)';
  END IF;
  -- The file: deleted (or, rendered again to the same bytes, back) only once it exists.
  IF NEW.file_deleted_at IS DISTINCT FROM OLD.file_deleted_at AND (moved OR OLD.sha256 IS NULL) THEN
    RAISE EXCEPTION 'a social video''s file is deleted only after its render, never with a change of state (D-454)';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER social_video_guard
  BEFORE INSERT OR UPDATE OR DELETE ON social_video FOR EACH ROW EXECUTE FUNCTION social_video_guard();

COMMENT ON TABLE social_video IS
  'One short clip for a social post, frozen at insert and reproducible from its row (T-1934, D-454). Only the render outcome and the file''s deletion time change.';
COMMENT ON COLUMN social_video.facts IS
  'What the clip was built from, as read when it was stored; every figure and name on a frame or in the caption is in here.';
COMMENT ON COLUMN social_video.props IS
  'The composition''s props, an allow-list per format (social_video_props_ok): no image, crest, logo, photo or address under any key.';
COMMENT ON COLUMN social_video.generation IS
  'A directed clip''s stored generation: the request, the answer, the model, the prompt''s version and the time (D-454 point 8). Null for a template clip.';
COMMENT ON COLUMN social_video.file_deleted_at IS
  'When the MP4 was deleted, 30 days after its post was final (T-1942); the row keeps the hash and can be rendered again.';

-- --- social_post: the video kinds, the link to a clip, and a subject ----------

-- A column default, so no existing row is written: every D-427 post is of a fixture.
ALTER TABLE social_post
  ADD COLUMN subject text NOT NULL DEFAULT 'fixture',
  ADD COLUMN subject_key text,
  ADD COLUMN video_id uuid REFERENCES social_video (id) ON DELETE RESTRICT,
  ALTER COLUMN fixture_id DROP NOT NULL;

ALTER TABLE social_post DROP CONSTRAINT social_post_kind;
ALTER TABLE social_post ADD CONSTRAINT social_post_kind CHECK (kind IN (
  'forecast_pre_match', 'model_verdict', 'result',
  'video_matchday_preview', 'video_full_time_result', 'video_weekly_model_check'
));

ALTER TABLE social_post
  ADD CONSTRAINT social_post_subject CHECK (
    (subject = 'fixture' AND fixture_id IS NOT NULL AND subject_key IS NULL)
    OR (subject = 'week' AND fixture_id IS NULL
        AND subject_key ~ '^[0-9]{4}-W(0[1-9]|[1-4][0-9]|5[0-3])$')
  ),
  -- Only the weekly model check is of a week; D-427's kinds still require their fixture.
  ADD CONSTRAINT social_post_kind_subject CHECK (
    (kind = 'video_weekly_model_check') = (subject = 'week')
  ),
  -- A video kind has a video and a card kind has none.
  ADD CONSTRAINT social_post_video_kind CHECK (
    (kind IN ('video_matchday_preview', 'video_full_time_result', 'video_weekly_model_check'))
    = (video_id IS NOT NULL)
  );

-- Rule 6 with the video kinds: the preview carries the model's forecast and
-- version as the forecast card does, the full-time clip none as the result
-- card, and the weekly check names the model's version or versions with no
-- single forecast.
ALTER TABLE social_post DROP CONSTRAINT social_post_one_product;
ALTER TABLE social_post ADD CONSTRAINT social_post_one_product CHECK (
  CASE
    WHEN kind IN ('result', 'video_full_time_result') THEN forecast_id IS NULL AND model_version IS NULL
    WHEN kind = 'video_weekly_model_check'
      THEN forecast_id IS NULL AND model_version IS NOT NULL AND btrim(model_version) <> ''
    ELSE forecast_id IS NOT NULL AND model_version IS NOT NULL AND btrim(model_version) <> ''
  END
);

-- One live post per (week, kind, network), as `social_post_one_live` keeps per fixture.
CREATE UNIQUE INDEX social_post_one_live_week
  ON social_post (subject_key, kind, network)
  WHERE subject_key IS NOT NULL AND state NOT IN ('rejected', 'expired', 'superseded');
-- A clip's post stands in for a card's: per fixture and network, the preview
-- or the forecast card, the full-time clip or the result card, never both live.
CREATE UNIQUE INDEX social_post_clip_or_card
  ON social_post (
    fixture_id,
    network,
    (CASE kind
       WHEN 'video_matchday_preview' THEN 'forecast_pre_match'
       WHEN 'video_full_time_result' THEN 'result'
       ELSE kind
     END)
  )
  WHERE fixture_id IS NOT NULL AND state NOT IN ('rejected', 'expired', 'superseded');
CREATE INDEX social_post_video ON social_post (video_id) WHERE video_id IS NOT NULL;

-- The post's new columns are frozen like its others, and its clip is checked
-- when it is drafted. A trigger of its own, so D-427's guard stays as shipped.
CREATE FUNCTION social_post_video_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  clip social_video%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.subject IS DISTINCT FROM OLD.subject
       OR NEW.subject_key IS DISTINCT FROM OLD.subject_key
       OR NEW.video_id IS DISTINCT FROM OLD.video_id THEN
      RAISE EXCEPTION 'a social post is frozen once drafted; an edit is a new row (D-427)';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.video_id IS NULL THEN
    RETURN NEW;
  END IF;
  -- Locked, so the clip is not discarded beside the draft that carries it.
  SELECT * INTO clip FROM social_video v WHERE v.id = NEW.video_id FOR SHARE;
  IF clip.state IS DISTINCT FROM 'rendered' OR clip.file_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'a video post is drafted from a rendered clip whose file exists (D-454)';
  END IF;
  IF NEW.kind <> 'video_' || replace(clip.format, '-', '_')
     OR NEW.subject <> clip.subject
     OR NEW.fixture_id IS DISTINCT FROM clip.fixture_id
     OR NEW.subject_key IS DISTINCT FROM clip.subject_key THEN
    RAISE EXCEPTION 'a video post''s clip is of its own format and subject (D-454)';
  END IF;
  IF clip.origin = 'llm' AND NEW.origin <> 'llm' THEN
    RAISE EXCEPTION 'a directed clip''s post is llm, which automation never approves (D-454 point 8)';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER social_post_video_guard
  BEFORE INSERT OR UPDATE ON social_post FOR EACH ROW EXECUTE FUNCTION social_post_video_guard();

COMMENT ON COLUMN social_post.video_id IS
  'The clip a video kind''s post publishes (T-1934, D-454), frozen at drafting; null for a card kind.';
COMMENT ON COLUMN social_post.subject IS
  'What the post is about: a fixture (every D-427 kind) or an ISO week (the weekly model check), named by subject_key.';

-- --- social_automation: one row per video kind, starting at approval ----------

ALTER TABLE social_automation DROP CONSTRAINT social_automation_kind;
ALTER TABLE social_automation ADD CONSTRAINT social_automation_kind CHECK (kind IN (
  'forecast_pre_match', 'model_verdict', 'result',
  'video_matchday_preview', 'video_full_time_result', 'video_weekly_model_check'
));

INSERT INTO social_automation (kind) VALUES
  ('video_matchday_preview'), ('video_full_time_result'), ('video_weekly_model_check');

-- Down Migration

-- A stored clip is never deleted: the way back is refused while one exists.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_video) THEN
    RAISE EXCEPTION 'social_video holds rows: a stored clip is never deleted, so this migration is not undone (T-1934)';
  END IF;
END;
$$;

ALTER TABLE social_automation DISABLE TRIGGER social_automation_guard;
DELETE FROM social_automation
  WHERE kind IN ('video_matchday_preview', 'video_full_time_result', 'video_weekly_model_check');
ALTER TABLE social_automation ENABLE TRIGGER social_automation_guard;
ALTER TABLE social_automation DROP CONSTRAINT social_automation_kind;
ALTER TABLE social_automation ADD CONSTRAINT social_automation_kind
  CHECK (kind IN ('forecast_pre_match', 'model_verdict', 'result'));

DROP TRIGGER social_post_video_guard ON social_post;
DROP FUNCTION social_post_video_guard();
DROP INDEX social_post_video;
DROP INDEX social_post_clip_or_card;
DROP INDEX social_post_one_live_week;
ALTER TABLE social_post DROP CONSTRAINT social_post_one_product;
ALTER TABLE social_post ADD CONSTRAINT social_post_one_product CHECK (
  CASE kind
    WHEN 'result' THEN forecast_id IS NULL AND model_version IS NULL
    ELSE forecast_id IS NOT NULL AND model_version IS NOT NULL AND btrim(model_version) <> ''
  END
);
ALTER TABLE social_post
  DROP CONSTRAINT social_post_video_kind,
  DROP CONSTRAINT social_post_kind_subject,
  DROP CONSTRAINT social_post_subject,
  DROP CONSTRAINT social_post_kind;
ALTER TABLE social_post ADD CONSTRAINT social_post_kind
  CHECK (kind IN ('forecast_pre_match', 'model_verdict', 'result'));
ALTER TABLE social_post
  DROP COLUMN video_id,
  DROP COLUMN subject_key,
  DROP COLUMN subject,
  ALTER COLUMN fixture_id SET NOT NULL;

DROP TRIGGER social_video_guard ON social_video;
DROP TABLE social_video;
DROP FUNCTION social_video_guard();
DROP FUNCTION social_video_props_ok(text, jsonb);
DROP FUNCTION social_video_shape_ok(jsonb, jsonb);
