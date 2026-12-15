-- Up Migration

-- ---------------------------------------------------------------------------
-- Every call the server makes to a language model (T-2150, D-524): what it was
-- for, which provider and model, the tokens the provider counted in and out,
-- how it ended and how long it took. Written by `IntelligenceService.complete`
-- alone, after the call; a call whose row cannot be written is still answered
-- (the row is a record, not a gate). The console's usage tab sums it per
-- London day and purpose. No prompt or answer text is kept here.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

CREATE TABLE llm_call (
  id             bigserial PRIMARY KEY,
  at             timestamptz NOT NULL DEFAULT now(),
  purpose        text NOT NULL,
  provider       text NOT NULL,
  model          text NOT NULL,
  outcome        text NOT NULL,
  input_tokens   integer NOT NULL DEFAULT 0,
  output_tokens  integer NOT NULL DEFAULT 0,
  duration_ms    integer NOT NULL,
  CONSTRAINT llm_call_purpose CHECK (purpose ~ '^[a-z_]{1,40}$'),
  CONSTRAINT llm_call_outcome CHECK (outcome IN ('completed', 'failed')),
  CONSTRAINT llm_call_tokens CHECK (input_tokens >= 0 AND output_tokens >= 0 AND duration_ms >= 0)
);

CREATE INDEX llm_call_at ON llm_call (at);

COMMENT ON TABLE llm_call IS
  'One row per language-model call the server made (T-2150): purpose, provider, model, tokens, outcome, duration. No text.';

-- Down Migration

DROP TABLE llm_call;
