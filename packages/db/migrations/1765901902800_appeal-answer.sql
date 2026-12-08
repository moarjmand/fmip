-- Up Migration

-- ---------------------------------------------------------------------------
-- appeal_answer (T-2060, D-499)
-- ---------------------------------------------------------------------------
-- A moderator's answer to a member's appeal: upheld or overturned, with a
-- written reason. The platform rules promise every decision can be appealed
-- once, in writing, and D-499 adds that the appeal is answered within 7 days
-- with the outcome and a reason. Until now an appeal could be read and never
-- answered.
--
-- **One answer per appeal.** `appeal_id` is unique: an appeal answered twice
-- is two verdicts on one request, and the second would quietly overrule the
-- first. A moderator who got it wrong is answered by a new decision, which has
-- its own appeal.
--
-- **Immutable and named.** Like `moderation_decision` and `appeal_note`
-- (rule 10): who answered, when, what and why, and never changed afterwards.
-- The member is told what and why, never who; that is the API's to keep.
--
-- **What overturning does is not stored here.** Overturning a sanction lifts
-- it on its own row (`sanction.lifted_*`, the existing lift path, in the same
-- transaction); overturning a warning or a content removal is this row and
-- nothing else, since a decision is immutable and a content removal records
-- no item to restore.
SET LOCAL lock_timeout = '5s';

CREATE TABLE appeal_answer (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appeal_id    uuid NOT NULL REFERENCES appeal_note (id) ON DELETE RESTRICT,
  moderator_id uuid NOT NULL REFERENCES user_account (id) ON DELETE RESTRICT,
  outcome      text NOT NULL,
  reason       text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT appeal_answer_one_per_appeal UNIQUE (appeal_id),
  CONSTRAINT appeal_answer_outcome_kind CHECK (outcome IN ('upheld', 'overturned')),
  CONSTRAINT appeal_answer_reason_not_blank CHECK (btrim(reason) <> ''),
  CONSTRAINT appeal_answer_reason_length CHECK (char_length(reason) <= 2000)
);

COMMENT ON TABLE appeal_answer IS
  'A moderator''s one answer to a member''s appeal: upheld or overturned, with a reason (T-2060, D-499). Immutable.';

CREATE TRIGGER appeal_answer_immutable
  BEFORE UPDATE OR DELETE ON appeal_answer FOR EACH ROW EXECUTE FUNCTION refuse_change();

-- Down Migration

DROP TRIGGER IF EXISTS appeal_answer_immutable ON appeal_answer;
DROP TABLE IF EXISTS appeal_answer;
