-- Up Migration

-- ---------------------------------------------------------------------------
-- Incident switches without a deploy (T-2016, D-488, launch readiness
-- c06740bc).
--
-- `incident_switch`: one row per posting switch an administrator has ever
-- set ('chat': messages and new group threads; 'panel': posts on the public
-- match panels). No row is "not paused". The API reads it, cached for a few
-- seconds; posting on a paused surface answers 503 `posting_paused`, and
-- nothing already written is changed.
--
-- `story_hidden`: a news story taken out of every reader's view. Hiding is a
-- row; showing it again deletes the row. `story_shown_article()`, which every
-- reader-facing story read already joins (lists, the story page, search, the
-- Following feed, alerts), answers NULL for a hidden story, so it is gone
-- from all of them -- and from the sitemap, which is built from the lists --
-- and its page is a 404. The saved list and the photo route check the table
-- themselves (incident-store's callers in news). Nothing is deleted.
--
-- Every change writes an `audit_log` row (actor, time, reason, previous
-- value; rule 10) in the writer's transaction (`incident-store.ts`). New
-- tables, empty: no backfill.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

CREATE TABLE incident_switch (
  name        text PRIMARY KEY,
  paused      boolean NOT NULL,
  reason      text NOT NULL,
  changed_by  uuid NOT NULL REFERENCES user_account (id) ON DELETE RESTRICT,
  changed_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT incident_switch_name_check CHECK (name IN ('chat', 'panel')),
  CONSTRAINT incident_switch_reason_not_blank CHECK (btrim(reason) <> '')
);

COMMENT ON TABLE incident_switch IS
  'T-2016 (D-488): posting switches an administrator flips without a deploy; no row = not paused. History is in audit_log.';

CREATE TABLE story_hidden (
  story_id   uuid PRIMARY KEY REFERENCES story (id) ON DELETE CASCADE,
  hidden_by  uuid NOT NULL REFERENCES user_account (id) ON DELETE RESTRICT,
  reason     text NOT NULL,
  hidden_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT story_hidden_reason_not_blank CHECK (btrim(reason) <> '')
);

COMMENT ON TABLE story_hidden IS
  'T-2016 (D-488): news stories hidden from every reader by an administrator; story_shown_article() answers NULL for them. History is in audit_log.';

-- The function as migration 1765820000000 defined it, with the hidden story
-- first: NULL whatever the reader's locale.
CREATE OR REPLACE FUNCTION story_shown_article(p_story uuid, p_promoted uuid, p_locale text)
  RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$
    SELECT CASE
      WHEN EXISTS (SELECT 1 FROM story_hidden h WHERE h.story_id = p_story) THEN NULL
      WHEN p_locale IS NULL THEN p_promoted
      ELSE (
        SELECT a.id
          FROM article a
          JOIN news_source src ON src.id = a.source_id
         WHERE a.story_id = p_story
           AND news_visible_to(src.same_language_only, src.language, p_locale)
           AND (a.id = p_promoted OR src.dropped_at IS NULL)
         ORDER BY (a.id = p_promoted) DESC, a.fetched_at DESC, a.id
         LIMIT 1)
    END
  $$;

-- Down Migration

-- The function as migration 1765820000000 defined it, then the tables.
CREATE OR REPLACE FUNCTION story_shown_article(p_story uuid, p_promoted uuid, p_locale text)
  RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$
    SELECT CASE
      WHEN p_locale IS NULL THEN p_promoted
      ELSE (
        SELECT a.id
          FROM article a
          JOIN news_source src ON src.id = a.source_id
         WHERE a.story_id = p_story
           AND news_visible_to(src.same_language_only, src.language, p_locale)
           AND (a.id = p_promoted OR src.dropped_at IS NULL)
         ORDER BY (a.id = p_promoted) DESC, a.fetched_at DESC, a.id
         LIMIT 1)
    END
  $$;

DROP TABLE story_hidden;
DROP TABLE incident_switch;
