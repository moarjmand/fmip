-- Up Migration

-- ---------------------------------------------------------------------------
-- The clips' director's switch (T-1939, D-454 point 8): whether a new clip's
-- caption is rewritten by the language model, the code then holding every
-- figure, name and link as the template wrote them. Off until a console person
-- turns it on, with a reason, audited as `social.generation`.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

ALTER TABLE social_generation ADD COLUMN llm_captions boolean NOT NULL DEFAULT false;

-- Down Migration

ALTER TABLE social_generation DROP COLUMN llm_captions;
