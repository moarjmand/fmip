-- Up Migration

-- ---------------------------------------------------------------------------
-- A forecast set aside from evaluation and display (T-2187, D-531).
--
-- A forecast's `p_home` belongs to the side held at home when it was
-- computed. When a match's home and away are later turned round (the
-- provider and the competition name the other club as home, as for the 2026
-- Clausura final: desk d-2026-12-13-02 and d-2026-12-14-03), the stored
-- numbers would read against the wrong club. The forecast row stays exactly
-- as it was (rule 5): this table only records, once and for good, that the
-- version is not scored and not shown, with who decided it and why.
--
-- One row per forecast; rows are never updated or deleted (refuse_change,
-- the forecast table's own guard). Written only by
-- `packages/db/scripts/fixture-turn.mjs`, which also writes the audit row.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

CREATE TABLE forecast_exclusion (
  forecast_id uuid PRIMARY KEY REFERENCES forecast (id) ON DELETE RESTRICT,
  actor_id    uuid NOT NULL REFERENCES user_account (id) ON DELETE RESTRICT,
  reason      text NOT NULL CONSTRAINT forecast_exclusion_reason_not_blank CHECK (btrim(reason) <> ''),
  created_at  timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE forecast_exclusion IS
  'Forecast versions set aside from evaluation and display (T-2187, D-531); the forecast itself is never changed.';

CREATE TRIGGER forecast_exclusion_immutable
  BEFORE UPDATE OR DELETE ON forecast_exclusion FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER forecast_exclusion_no_truncate
  BEFORE TRUNCATE ON forecast_exclusion FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

-- Down Migration

SET LOCAL lock_timeout = '5s';

DROP TABLE IF EXISTS forecast_exclusion;
