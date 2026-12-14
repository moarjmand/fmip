-- Up Migration

-- ---------------------------------------------------------------------------
-- What the social desk generates (T-2144, D-522). The kill switch
-- (`social_switch`, D-427) stops publishing; these stop or narrow the making:
--
-- `social_generation`, one row: `clips_on` (a clip is planned and rendered;
-- off, a match gets its card post instead), `cards_on` (a card post is
-- drafted; off, only a rendered clip's post is), the content kinds and the
-- networks left out. Both media off is "stop all": nothing new is drafted and
-- no new render starts; the queue already drafted stays. The server's
-- `SOCIAL_VIDEO` key still gates the clips beneath `clips_on`.
--
-- `social_generation_match`, one row per match a person chose: `skip` keeps
-- it out of the drafting even when it is on the day's shortlist, `add` drafts
-- it even when it is not (the gates still apply). A match with no row follows
-- the shortlist.
--
-- Every change names its person and reason and is audited by the API
-- (`social.generation`, `social.generation_match`, CLAUDE.md rule 10).
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

CREATE TABLE social_generation (
  id               boolean PRIMARY KEY DEFAULT true,
  clips_on         boolean NOT NULL DEFAULT true,
  cards_on         boolean NOT NULL DEFAULT true,
  kinds_off        text[] NOT NULL DEFAULT '{}',
  networks_off     text[] NOT NULL DEFAULT '{}',
  changed_at       timestamptz,
  changed_by       uuid REFERENCES console_user (id) ON DELETE RESTRICT,
  changed_by_name  text,
  reason           text,
  CONSTRAINT social_generation_one_row CHECK (id),
  CONSTRAINT social_generation_kinds CHECK (
    kinds_off <@ ARRAY['forecast_pre_match', 'model_verdict', 'result']::text[]
  ),
  CONSTRAINT social_generation_networks CHECK (networks_off <@ ARRAY['x', 'instagram']::text[]),
  CONSTRAINT social_generation_change_named CHECK (
    (changed_at IS NULL AND changed_by IS NULL AND changed_by_name IS NULL AND reason IS NULL)
    OR (changed_at IS NOT NULL AND changed_by IS NOT NULL AND changed_by_name IS NOT NULL
        AND reason IS NOT NULL AND btrim(reason) <> '')
  )
);

INSERT INTO social_generation (id) VALUES (true);

COMMENT ON TABLE social_generation IS
  'What the social desk generates, one row (T-2144, D-522): clips, cards, the kinds and networks left out. Not the kill switch.';

CREATE TABLE social_generation_match (
  fixture_id   uuid PRIMARY KEY REFERENCES fixture (id) ON DELETE RESTRICT,
  choice       text NOT NULL,
  set_at       timestamptz NOT NULL DEFAULT now(),
  set_by       uuid NOT NULL REFERENCES console_user (id) ON DELETE RESTRICT,
  set_by_name  text NOT NULL,
  reason       text NOT NULL,
  CONSTRAINT social_generation_match_choice CHECK (choice IN ('skip', 'add')),
  CONSTRAINT social_generation_match_reason CHECK (btrim(reason) <> '')
);

COMMENT ON TABLE social_generation_match IS
  'A person''s choice for one match (T-2144, D-522): skip it though shortlisted, or add it though not.';

-- Down Migration

DROP TABLE social_generation_match;
DROP TABLE social_generation;
