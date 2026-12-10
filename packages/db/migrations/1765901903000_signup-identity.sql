-- Up Migration

-- ---------------------------------------------------------------------------
-- One mailbox, one account (T-2069, D-506; the security engineer's
-- sec-2026-12-06-03).
--
-- **The canonical address.** `name+tag@host` reaches `name@host` on every
-- large provider, and Gmail ignores the dots in its local part, so an address
-- unique only as typed let one mailbox open any number of verified accounts.
-- `canonical_email()` is the address lower-cased, its local part cut at the
-- first `+` (unless that empties it), and on gmail.com / googlemail.com the
-- dots removed (unless that empties it) and the domain read as gmail.com. It
-- must give the answer `canonicalEmail()` gives in
-- `apps/api/src/modules/identity/internal/email-identity.ts`;
-- `email-identity.http.spec.ts` holds the two together.
--
-- `user_account.email_canonical` is that form, generated from `email`, and
-- unique. It decides uniqueness only: `email` stays as the member typed it.
-- A generated column needs no backfill step and no change to any writer: the
-- ADD COLUMN computes it for every existing row. On production on 2026-12-10
-- there were 5 accounts (4 active, 1 deleted) and no two shared a canonical
-- address (read-only check before this migration was written). A tombstone's
-- `deleted-<id>@deleted.invalid` is unique by its id.
--
-- **The hold.** Deleting an account freed its address at once, so deleting
-- and signing up again was a fresh account. `deleted_email_hold` keeps, for
-- 30 days, an HMAC of a deleted account's canonical address (the secret the
-- sign-in counters use, never the address in clear) and the time the hold
-- ends; sign-up refuses an address held there. The retention run deletes a
-- hold once it has ended.
-- ---------------------------------------------------------------------------
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION canonical_email(address text)
RETURNS text
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE STRICT
AS $$
DECLARE
  lowered text := lower(address);
  at_sign int := length(lowered) - position('@' IN reverse(lowered)) + 1;
  local_part text;
  domain_part text;
BEGIN
  IF position('@' IN lowered) = 0 THEN
    RETURN lowered;
  END IF;
  local_part := substr(lowered, 1, at_sign - 1);
  domain_part := substr(lowered, at_sign + 1);
  IF position('+' IN local_part) > 1 THEN
    local_part := split_part(local_part, '+', 1);
  END IF;
  IF domain_part IN ('gmail.com', 'googlemail.com') THEN
    domain_part := 'gmail.com';
    IF replace(local_part, '.', '') <> '' THEN
      local_part := replace(local_part, '.', '');
    END IF;
  END IF;
  RETURN local_part || '@' || domain_part;
END;
$$;

COMMENT ON FUNCTION canonical_email(text) IS
  'One mailbox''s spellings as one address, for sign-up uniqueness only (T-2069, D-506).';

-- Five rows on production: the rewrite takes milliseconds.
ALTER TABLE user_account
  ADD COLUMN email_canonical text GENERATED ALWAYS AS (canonical_email(email)) STORED;

ALTER TABLE user_account
  ADD CONSTRAINT user_account_email_canonical_unique UNIQUE (email_canonical);

COMMENT ON COLUMN user_account.email_canonical IS
  'canonical_email(email): unique, so one mailbox opens one account (T-2069, D-506). Never shown or mailed.';

CREATE TABLE deleted_email_hold (
  email_hmac text PRIMARY KEY,
  held_until timestamptz NOT NULL
);

CREATE INDEX deleted_email_hold_held_until_idx ON deleted_email_hold (held_until);

COMMENT ON TABLE deleted_email_hold IS
  'A deleted account''s canonical address as an HMAC, refused at sign-up until held_until (30 days); purged by the retention run (T-2069, D-506).';

-- Down Migration

SET LOCAL lock_timeout = '5s';
DROP TABLE IF EXISTS deleted_email_hold;
ALTER TABLE user_account DROP CONSTRAINT IF EXISTS user_account_email_canonical_unique;
ALTER TABLE user_account DROP COLUMN IF EXISTS email_canonical;
DROP FUNCTION IF EXISTS canonical_email(text);
