-- Up Migration
-- The agents console's page of the site's competitors (T-2371, D-620): who
-- they are, their pages and accounts, pictures of those that a person took,
-- what was noted on a picture, and saved comparisons.
--
-- A picture is a person's own, taken in their own browser from a public page.
-- Nothing here is fetched by a program. A page whose site's terms also
-- restrict copying by hand is `link_only`, and the database refuses a picture
-- under it. Every picture has the day it was seen, a note of what is compared
-- and a day it goes: the files are deleted, the row, its notes and the link
-- stay. The files are on a volume of their own that no backup copies, so a
-- deletion is a deletion.
--
-- Everything is named by its id. A name is only shown. The first competitors
-- and their pages come with the next migration.

SET LOCAL lock_timeout = '5s';

CREATE TABLE competitor (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  -- The Persian name, where the one above is not how a Persian reader knows it.
  name_fa     text,
  -- Which kind of rival it is.
  field       text NOT NULL,
  -- Why it is watched, in a sentence, and the same in English.
  summary     text,
  summary_en  text,
  -- The first ones to look at, and the order they stand in.
  main        boolean NOT NULL DEFAULT false,
  position    smallint NOT NULL DEFAULT 100,
  -- Our own site, so that it can stand beside the others.
  is_us       boolean NOT NULL DEFAULT false,
  -- Null for the ones the page came with.
  created_by  uuid REFERENCES console_user (id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT competitor_name_length CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  CONSTRAINT competitor_name_fa_length CHECK (
    name_fa IS NULL OR char_length(btrim(name_fa)) BETWEEN 1 AND 60),
  CONSTRAINT competitor_field_check CHECK (
    field IN ('persian', 'scores', 'statistics', 'predictions', 'media')),
  CONSTRAINT competitor_summary_length CHECK (
    summary IS NULL OR char_length(btrim(summary)) BETWEEN 1 AND 300),
  CONSTRAINT competitor_summary_en_length CHECK (
    summary_en IS NULL OR char_length(btrim(summary_en)) BETWEEN 1 AND 300),
  CONSTRAINT competitor_position CHECK (position BETWEEN 0 AND 999),
  CONSTRAINT competitor_us_stays CHECK (NOT is_us OR archived_at IS NULL)
);

CREATE UNIQUE INDEX competitor_one_us ON competitor (is_us) WHERE is_us;
CREATE UNIQUE INDEX competitor_name_once ON competitor (lower(name)) WHERE archived_at IS NULL;
CREATE TRIGGER competitor_set_updated_at
  BEFORE UPDATE ON competitor FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE competitor IS
  'The competitors on the agents console, our own site among them (T-2371, D-620).';

CREATE TABLE competitor_page (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  competitor_id  uuid NOT NULL REFERENCES competitor (id) ON DELETE RESTRICT,
  -- A page of a site, a screen of an app, or an account of a network.
  kind           text NOT NULL,
  -- What it shows, so that like is compared with like.
  topic          text NOT NULL,
  -- A name of its own, where the topic does not say enough.
  label          text,
  url            text NOT NULL,
  -- `by_hand`: a person may add pictures. `link_only`: the live link and no picture.
  mode           text NOT NULL DEFAULT 'by_hand',
  -- What its terms say of pictures, and who read them when.
  terms_note     text,
  terms_read_on  date,
  terms_read_by  uuid REFERENCES console_user (id) ON DELETE RESTRICT,
  -- Somebody asked for a new picture; the next one ends the ask.
  asked_at       timestamptz,
  asked_by       uuid REFERENCES console_user (id) ON DELETE RESTRICT,
  created_by     uuid REFERENCES console_user (id) ON DELETE RESTRICT,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  archived_at    timestamptz,
  CONSTRAINT competitor_page_kind_check CHECK (kind IN (
    'site', 'app', 'instagram', 'x', 'telegram', 'youtube', 'tiktok', 'facebook', 'threads',
    'aparat')),
  CONSTRAINT competitor_page_topic_check CHECK (topic IN (
    'home', 'today', 'match', 'competition', 'team', 'player', 'news', 'predictions',
    'store', 'account', 'other')),
  CONSTRAINT competitor_page_label_length CHECK (
    label IS NULL OR char_length(btrim(label)) BETWEEN 1 AND 80),
  -- An address people open in a new tab: https, a named host, no user, no port.
  CONSTRAINT competitor_page_url_check CHECK (
    char_length(url) <= 500
    AND url ~ '^https://([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9](/[^[:space:]]*)?$'),
  CONSTRAINT competitor_page_mode_check CHECK (mode IN ('by_hand', 'link_only')),
  CONSTRAINT competitor_page_terms_length CHECK (
    terms_note IS NULL OR char_length(btrim(terms_note)) BETWEEN 1 AND 300),
  CONSTRAINT competitor_page_asked_pair CHECK ((asked_at IS NULL) = (asked_by IS NULL)),
  CONSTRAINT competitor_page_asked_by_hand CHECK (asked_at IS NULL OR mode = 'by_hand')
);

CREATE INDEX competitor_page_competitor ON competitor_page (competitor_id);
CREATE UNIQUE INDEX competitor_page_url_once ON competitor_page (competitor_id, topic, url)
  WHERE archived_at IS NULL;
CREATE TRIGGER competitor_page_set_updated_at
  BEFORE UPDATE ON competitor_page FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE competitor_page IS
  'A page or an account of a competitor: its live link, and whether a person may add pictures of it (T-2371, D-620).';

CREATE TABLE competitor_picture (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id            uuid NOT NULL REFERENCES competitor_page (id) ON DELETE RESTRICT,
  device             text NOT NULL,
  -- The day the person saw the page so, and what they compare.
  seen_on            date NOT NULL,
  note               text NOT NULL,
  added_by           uuid NOT NULL REFERENCES console_user (id) ON DELETE RESTRICT,
  added_at           timestamptz NOT NULL DEFAULT now(),
  -- The day the files go.
  expires_on         date NOT NULL,
  byte_size          integer NOT NULL,
  width              integer NOT NULL,
  height             integer NOT NULL,
  sha256             text NOT NULL,
  thumb_byte_size    integer NOT NULL,
  thumb_width        integer NOT NULL,
  thumb_height       integer NOT NULL,
  -- The files are gone: past its day, or taken away by a person with a reason.
  removed_at         timestamptz,
  removed_by         uuid REFERENCES console_user (id) ON DELETE RESTRICT,
  removed_why        text,
  CONSTRAINT competitor_picture_device_check CHECK (device IN ('phone', 'desktop')),
  CONSTRAINT competitor_picture_note_length CHECK (char_length(btrim(note)) BETWEEN 3 AND 500),
  -- A day ahead of UTC at most: it is already tomorrow in Tehran.
  CONSTRAINT competitor_picture_seen CHECK (
    seen_on <= (added_at AT TIME ZONE 'UTC')::date + 1),
  CONSTRAINT competitor_picture_expires CHECK (
    expires_on > seen_on AND expires_on <= seen_on + 180),
  CONSTRAINT competitor_picture_sizes CHECK (byte_size > 0 AND thumb_byte_size > 0),
  CONSTRAINT competitor_picture_dimensions CHECK (
    width BETWEEN 1 AND 1600 AND height BETWEEN 1 AND 8000
    AND thumb_width BETWEEN 1 AND 480 AND thumb_height BETWEEN 1 AND 600),
  CONSTRAINT competitor_picture_sha256 CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT competitor_picture_removed CHECK (
    CASE WHEN removed_at IS NULL THEN removed_by IS NULL AND removed_why IS NULL
         ELSE removed_why IS NOT NULL AND char_length(btrim(removed_why)) BETWEEN 1 AND 300 END)
);

CREATE INDEX competitor_picture_page ON competitor_picture (page_id, seen_on DESC);
CREATE INDEX competitor_picture_due ON competitor_picture (expires_on) WHERE removed_at IS NULL;
CREATE UNIQUE INDEX competitor_picture_once ON competitor_picture (page_id, sha256)
  WHERE removed_at IS NULL;

COMMENT ON TABLE competitor_picture IS
  'A picture a person took of a competitor''s page: private, on a volume no backup copies, deleted after expires_on; the row and its notes stay (T-2371, D-620).';

-- The mode is the page's, so the database reads it under a lock: a page made
-- `link_only` while a picture of it is being written waits, and then refuses.
CREATE FUNCTION competitor_picture_allowed() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  page_mode text;
BEGIN
  SELECT mode INTO page_mode FROM competitor_page WHERE id = NEW.page_id FOR SHARE;
  IF page_mode = 'link_only' THEN
    RAISE EXCEPTION 'this page is a link only: no picture of it is kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'competitor_picture_link_only';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER competitor_picture_allowed
  BEFORE INSERT ON competitor_picture
  FOR EACH ROW EXECUTE FUNCTION competitor_picture_allowed();

CREATE FUNCTION competitor_page_link_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM competitor_picture p
              WHERE p.page_id = NEW.id AND p.removed_at IS NULL) THEN
    RAISE EXCEPTION 'this page still holds pictures: take them away first'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'competitor_page_link_only';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER competitor_page_link_only
  BEFORE UPDATE OF mode ON competitor_page
  FOR EACH ROW WHEN (NEW.mode = 'link_only' AND OLD.mode <> 'link_only')
  EXECUTE FUNCTION competitor_page_link_only();

CREATE TABLE competitor_note (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  picture_id  uuid NOT NULL REFERENCES competitor_picture (id) ON DELETE RESTRICT,
  -- What they do well, what they do badly, an idea for us, or a plain remark.
  kind        text NOT NULL,
  body        text NOT NULL,
  -- The part of the picture it is about, as shares of its width and height.
  area_x      real,
  area_y      real,
  area_w      real,
  area_h      real,
  -- The teammate request an idea became.
  request_id  uuid REFERENCES console_request (id) ON DELETE SET NULL,
  written_by  uuid NOT NULL REFERENCES console_user (id) ON DELETE RESTRICT,
  written_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT competitor_note_kind_check CHECK (kind IN ('strength', 'weakness', 'idea', 'remark')),
  CONSTRAINT competitor_note_body_length CHECK (char_length(btrim(body)) BETWEEN 1 AND 600),
  CONSTRAINT competitor_note_area CHECK (
    num_nonnulls(area_x, area_y, area_w, area_h) = 0
    OR (num_nonnulls(area_x, area_y, area_w, area_h) = 4
        AND area_x >= 0 AND area_y >= 0 AND area_w > 0 AND area_h > 0
        AND area_x + area_w <= 1.0001 AND area_y + area_h <= 1.0001))
);

CREATE INDEX competitor_note_picture ON competitor_note (picture_id, written_at);

COMMENT ON TABLE competitor_note IS
  'What a console person noted on a competitor''s picture, and the request an idea became (T-2371, D-620).';

CREATE TABLE competitor_comparison (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title       text NOT NULL,
  conclusion  text,
  created_by  uuid NOT NULL REFERENCES console_user (id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT competitor_comparison_title_length CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  CONSTRAINT competitor_comparison_conclusion_length CHECK (
    conclusion IS NULL OR char_length(btrim(conclusion)) BETWEEN 1 AND 1000)
);
CREATE TRIGGER competitor_comparison_set_updated_at
  BEFORE UPDATE ON competitor_comparison FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Two to four pictures, in their order; the API holds the two.
CREATE TABLE competitor_comparison_picture (
  comparison_id  uuid NOT NULL REFERENCES competitor_comparison (id) ON DELETE CASCADE,
  position       smallint NOT NULL,
  picture_id     uuid NOT NULL REFERENCES competitor_picture (id) ON DELETE RESTRICT,
  PRIMARY KEY (comparison_id, position),
  CONSTRAINT competitor_comparison_picture_position CHECK (position BETWEEN 1 AND 4),
  CONSTRAINT competitor_comparison_picture_once UNIQUE (comparison_id, picture_id)
);

CREATE INDEX competitor_comparison_picture_of ON competitor_comparison_picture (picture_id);

COMMENT ON TABLE competitor_comparison IS
  'Pictures of competitors saved side by side with what was concluded (T-2371, D-620).';

-- Two ceilings for a console account, in a clock hour, counted from its own
-- `console_audit` rows: changes to the page, and pictures added, each of
-- which is one decoding on a server of two cores.
INSERT INTO rate_limit (action, per_hour) VALUES
  ('console_competitor', 120),
  ('console_competitor_picture', 40)
ON CONFLICT (action) DO NOTHING;

-- Down Migration

DELETE FROM rate_limit WHERE action IN ('console_competitor', 'console_competitor_picture');
DROP TABLE competitor_comparison_picture;
DROP TABLE competitor_comparison;
DROP TABLE competitor_note;
DROP TRIGGER competitor_page_link_only ON competitor_page;
DROP FUNCTION competitor_page_link_only();
DROP TABLE competitor_picture;
DROP FUNCTION competitor_picture_allowed();
DROP TABLE competitor_page;
DROP TABLE competitor;
