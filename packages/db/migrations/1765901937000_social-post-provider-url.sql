-- Up Migration

-- ---------------------------------------------------------------------------
-- A post's own address on the network, and the provider lookup's clock
-- (T-2149, D-523). When Buffer leaves a post `unknown` (a timeout, a late
-- answer), the job looks it up in Buffer by its channel, creation time and
-- text, and settles it itself -- `published` with Buffer's id, or `refused` --
-- so no person has to. A post published normally gets its address the same
-- way. Kept beside `social_post`, not in it: a published row never changes
-- (D-427's guard), and neither the address nor the lookups change what was
-- published.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

CREATE TABLE social_post_lookup (
  post_id       uuid PRIMARY KEY REFERENCES social_post (id) ON DELETE RESTRICT,
  looked_up_at  timestamptz NOT NULL,
  provider_url  text,
  CONSTRAINT social_post_lookup_url CHECK (provider_url IS NULL OR provider_url ~ '^https://[^\s]+$')
);

COMMENT ON TABLE social_post_lookup IS
  'When the job last looked a post up in Buffer, and the published post''s address there (externalLink); T-2149.';

-- Down Migration

DROP TABLE social_post_lookup;
