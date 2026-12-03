-- Up Migration

-- ---------------------------------------------------------------------------
-- Merging two clubs that are one (T-2013, D-483), on the shape of the person
-- merge (T-1863, D-446, D-453).
--
-- The provider sometimes gives one club two ids: Al Shorta (Iraq) is
-- api_football 5242 in the AFC Champions League Elite and 28571 in the
-- AFC Champions League Two, and each id was adopted as its own `team`
-- (aud-2026-12-03-05). Nothing could merge two teams; a raw UPDATE would be
-- unaudited (rule 10) and could not be undone.
--
-- `team_merge`: one row per merge. The loser keeps its `team` row as a
-- tombstone, set inactive (so search, the sitemap and every list that reads
-- `is_active` leave it out), and its URL redirects permanently to the
-- survivor; reads resolve it in one step through `team_merged_into(id)`,
-- because merging B into C rewrites every live A -> B to A -> C.
--
-- `team_merge_moved`: what each merge changed, so it can be undone
-- (`repointed`: the primary key a moved row had; `collision` and
-- `fetch_state`: whole rows the merge deleted). Immutable.
--
-- `merge_team(from, into, actor, reason)`, one transaction:
--   * refuses (SQLSTATE PL025, the hint names the rule) two teams of another
--     kind, gender or age group, or of two different countries; two teams on
--     one fixture (a club never plays itself); and two teams that both appear
--     in one season (its fixtures, its conferences or the provider's season
--     statistics): that season's table would hold a row for each, and adding
--     them into one row is a judgement about that table, not a merge;
--   * re-points every foreign key to `team` (19 columns in 18 tables, the
--     training schema's alias included), the type-and-id references
--     (`followed_entity`, `entity_alias`, `entity_media`, `article_entity`,
--     `notification_mute`'s team target) and every `provider_mapping` row of
--     the loser, so the provider's next answer for either id lands on the
--     survivor (a provider's second id is a second mapping: its unique key
--     is the provider's id, never ours);
--   * on a unique-key collision keeps the survivor's row and moves the
--     loser's whole into `team_merge_moved`; so too a loser's spell or
--     transfer that exactly repeats one of the survivor's;
--   * deletes the loser's provider-ask records (`team_*_fetch`), kept there;
--   * fills only the survivor's empty fields (short name, code, country,
--     ground, founding year, colour) from the loser;
--   * writes `audit_log` (`team.merge`, target the loser) with the previous
--     values and the counts moved.
-- A re-pointed row keeps its `updated_at` through `set_updated_at()`'s
-- transaction-scoped `fmip.keep_updated_at` (T-1863): a match stored years
-- ago must not look freshly updated (rule 4).
--
-- `merge_team_again(merge, actor, reason)` moves whatever still names the
-- loser of a live merge (a row an ingestion transaction wrote while the merge
-- ran), under the same merge; this, not an undo, is the repair for a race.
--
-- `merge_team_undo` restores exactly what the merge recorded, and only that
-- (rev-2026-12-03-05). Between the merge and the undo the loser's provider
-- ids lead to the survivor, so what ingestion wrote in that time (a new
-- fixture, season statistics, a squad or transfers asked again) stays with
-- the survivor, and a row a job replaced since is not brought back. An undo
-- is exact only before the next ingestion run touches either club; later it
-- is a best effort that the operator checks.
--
-- Never touched: forecasts, input snapshots, predictions, settlements,
-- ratings and the training tables but `training.team_alias` (rules 5 and 8;
-- none has a foreign key to `team`); members' message cards
-- (`message.card_id`), which keep the tombstone and are redirected;
-- `audit_log`, `console_audit` and `unresolved_entity`, which are history.
--
-- New tables and functions only, nothing to backfill. The down section
-- refuses once any merge exists.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

CREATE TABLE team_merge (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_team_id         uuid NOT NULL REFERENCES team (id) ON DELETE RESTRICT,
  into_team_id         uuid NOT NULL REFERENCES team (id) ON DELETE RESTRICT,
  merged_at            timestamptz NOT NULL DEFAULT now(),
  actor_id             uuid NOT NULL REFERENCES user_account (id) ON DELETE RESTRICT,
  reason               text NOT NULL,
  audit_log_id         uuid REFERENCES audit_log (id) ON DELETE RESTRICT,
  -- Both rows' `updated_at` before the merge, whether the loser was active,
  -- and the survivor's fields the merge filled (each was empty before).
  survivor_updated_at  timestamptz NOT NULL,
  loser_updated_at     timestamptz NOT NULL,
  loser_was_active     boolean NOT NULL,
  filled               jsonb NOT NULL DEFAULT '{}',
  undone_at            timestamptz,
  undone_by            uuid REFERENCES user_account (id) ON DELETE RESTRICT,
  undo_reason          text,
  undo_audit_log_id    uuid REFERENCES audit_log (id) ON DELETE RESTRICT,
  CONSTRAINT team_merge_not_self CHECK (from_team_id <> into_team_id),
  CONSTRAINT team_merge_reason_not_blank CHECK (btrim(reason) <> ''),
  CONSTRAINT team_merge_filled_object CHECK (jsonb_typeof(filled) = 'object'),
  CONSTRAINT team_merge_undo_whole CHECK (
    (undone_at IS NULL AND undone_by IS NULL AND undo_reason IS NULL AND undo_audit_log_id IS NULL)
    OR (undone_at IS NOT NULL AND undone_by IS NOT NULL AND btrim(coalesce(undo_reason, '')) <> ''
        AND undo_audit_log_id IS NOT NULL))
);

CREATE UNIQUE INDEX team_merge_one_live_per_team
  ON team_merge (from_team_id) WHERE undone_at IS NULL;
CREATE INDEX team_merge_into_idx ON team_merge (into_team_id) WHERE undone_at IS NULL;

COMMENT ON TABLE team_merge IS
  'T-2013, D-483: one merge of a duplicate team (the loser, an inactive tombstone) into the survivor, by an administrator with a reason; live while undone_at is null. into_team_id is never itself merged (flattened), so a lookup is one step.';

CREATE FUNCTION team_merge_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a team merge is never deleted; undo it with merge_team_undo'
      USING ERRCODE = 'PL007';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.from_team_id IS DISTINCT FROM OLD.from_team_id
     OR NEW.merged_at IS DISTINCT FROM OLD.merged_at
     OR NEW.actor_id IS DISTINCT FROM OLD.actor_id
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.survivor_updated_at IS DISTINCT FROM OLD.survivor_updated_at
     OR NEW.loser_updated_at IS DISTINCT FROM OLD.loser_updated_at
     OR NEW.loser_was_active IS DISTINCT FROM OLD.loser_was_active
     OR NEW.filled IS DISTINCT FROM OLD.filled
     OR (OLD.audit_log_id IS NOT NULL AND NEW.audit_log_id IS DISTINCT FROM OLD.audit_log_id)
     OR (OLD.undone_at IS NOT NULL AND (
           NEW.undone_at IS DISTINCT FROM OLD.undone_at
           OR NEW.undone_by IS DISTINCT FROM OLD.undone_by
           OR NEW.undo_reason IS DISTINCT FROM OLD.undo_reason
           OR NEW.undo_audit_log_id IS DISTINCT FROM OLD.undo_audit_log_id
           OR NEW.into_team_id IS DISTINCT FROM OLD.into_team_id))
  THEN
    RAISE EXCEPTION 'a team merge is never rewritten'
      USING ERRCODE = 'PL007';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER team_merge_fixed
  BEFORE UPDATE OR DELETE ON team_merge
  FOR EACH ROW EXECUTE FUNCTION team_merge_guard();

CREATE TABLE team_merge_moved (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  merge_id    uuid NOT NULL REFERENCES team_merge (id) ON DELETE RESTRICT,
  table_name  text NOT NULL,
  column_name text NOT NULL,
  action      text NOT NULL,
  row         jsonb NOT NULL,
  CONSTRAINT team_merge_moved_action_check
    CHECK (action IN ('repointed', 'collision', 'fetch_state')),
  -- The undo builds its statements from these names: a closed list.
  CONSTRAINT team_merge_moved_table_check CHECK (table_name IN (
    'fixture_participant', 'player_spell', 'coach_spell', 'transfer_listing',
    'player_career_season', 'player_season_stat', 'season_conference', 'team_season_stat',
    'team_squad_member', 'absence_history', 'data_quality_finding', 'user_group',
    'training.team_alias', 'team_coach_fetch', 'team_season_fetch', 'team_squad_fetch',
    'team_transfer_fetch', 'followed_entity', 'notification_mute', 'entity_alias',
    'entity_media', 'article_entity', 'provider_mapping', 'team_merge')),
  CONSTRAINT team_merge_moved_row_object CHECK (jsonb_typeof(row) = 'object')
);

CREATE INDEX team_merge_moved_merge_idx ON team_merge_moved (merge_id, id);

CREATE TRIGGER team_merge_moved_immutable
  BEFORE UPDATE OR DELETE ON team_merge_moved
  FOR EACH ROW EXECUTE FUNCTION refuse_change();

COMMENT ON TABLE team_merge_moved IS
  'T-2013, D-483: what a team merge changed: the primary key of each re-pointed row (repointed), and each row it deleted whole (collision: the survivor kept its own; fetch_state: the loser''s provider-ask records). Read by merge_team_undo. Immutable.';

-- The survivor a tombstone redirects to, or NULL for a team not merged.
CREATE FUNCTION team_merged_into(p_team uuid) RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT into_team_id FROM team_merge
   WHERE from_team_id = p_team AND undone_at IS NULL
$$;

-- A fixture both teams play in, if any: a club never plays itself.
CREATE FUNCTION team_shared_fixture(p_a uuid, p_b uuid) RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT pa.fixture_id
    FROM fixture_participant pa
    JOIN fixture_participant pb ON pb.fixture_id = pa.fixture_id
   WHERE pa.team_id = p_a AND pb.team_id = p_b
   LIMIT 1
$$;

-- A season both teams appear in (a fixture, a conference, the provider's
-- season statistics), if any: its table holds a row for each.
CREATE FUNCTION team_shared_season(p_a uuid, p_b uuid) RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  WITH a AS (
    SELECT f.season_id FROM fixture_participant p JOIN fixture f ON f.id = p.fixture_id
     WHERE p.team_id = p_a
    UNION SELECT season_id FROM season_conference WHERE team_id = p_a
    UNION SELECT season_id FROM team_season_stat WHERE team_id = p_a),
  b AS (
    SELECT f.season_id FROM fixture_participant p JOIN fixture f ON f.id = p.fixture_id
     WHERE p.team_id = p_b
    UNION SELECT season_id FROM season_conference WHERE team_id = p_b
    UNION SELECT season_id FROM team_season_stat WHERE team_id = p_b)
  SELECT season_id FROM (SELECT season_id FROM a INTERSECT SELECT season_id FROM b) s
   ORDER BY season_id
   LIMIT 1
$$;

-- The SQL type of a column, so a text column holding a team id
-- (`notification_mute.target`) is compared as text and a uuid as a uuid.
CREATE FUNCTION team_merge__type(p_table text, p_column text) RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT format_type(a.atttypid, a.atttypmod)
    FROM pg_attribute a
   WHERE a.attrelid = p_table::regclass AND a.attname = p_column AND NOT a.attisdropped
$$;

-- Re-points one column from the loser to the survivor, recording the primary
-- key of each row it moves. Internal to merge_team.
CREATE FUNCTION team_merge__repoint(
  p_merge uuid, p_table text, p_column text, p_filter text, p_from uuid, p_into uuid
) RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  v_key   text;
  v_type  text := team_merge__type(p_table, p_column);
  v_where text;
  v_n     integer;
BEGIN
  SELECT string_agg(format('%L, t.%I', a.attname, a.attname), ', ' ORDER BY k.ord)
    INTO v_key
    FROM pg_index i
    CROSS JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY AS k (attnum, ord)
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
   WHERE i.indrelid = p_table::regclass AND i.indisprimary;
  IF v_key IS NULL OR v_type IS NULL THEN
    RAISE EXCEPTION 'table % has no primary key or no column %', p_table, p_column;
  END IF;
  v_where := format('t.%I = $2::%s', p_column, v_type) || coalesce(' AND ' || p_filter, '');
  EXECUTE format(
    'INSERT INTO team_merge_moved (merge_id, table_name, column_name, action, row)
     SELECT $1, %L, %L, ''repointed'', jsonb_build_object(%s) FROM %s t WHERE %s',
    p_table, p_column, v_key, p_table::regclass, v_where)
  USING p_merge, p_from;
  EXECUTE format('UPDATE %s t SET %I = $3::%s WHERE %s', p_table::regclass, p_column, v_type, v_where)
  USING p_merge, p_from, p_into;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

-- Deletes the loser's rows that match `p_where` ($2 is the loser, $3 the
-- survivor), keeping each whole in team_merge_moved. Internal.
CREATE FUNCTION team_merge__remove(
  p_merge uuid, p_table text, p_column text, p_action text, p_where text,
  p_from uuid, p_into uuid
) RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  v_n integer;
BEGIN
  EXECUTE format(
    'WITH gone AS (DELETE FROM %s t WHERE %s RETURNING t.*)
     INSERT INTO team_merge_moved (merge_id, table_name, column_name, action, row)
     SELECT $1, %L, %L, %L, to_jsonb(gone) FROM gone',
    p_table::regclass, p_where, p_table, p_column, p_action)
  USING p_merge, p_from, p_into;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

-- Steps 2 to 4 of a merge: collisions kept aside, the loser's ask records
-- removed, every remaining reference re-pointed, each recorded under the
-- merge. Returns {repointed, kept_aside}. Internal to merge_team and
-- merge_team_again (a second pass for rows an ingestion transaction wrote to
-- the loser while the merge ran).
CREATE FUNCTION team_merge__move(v_merge uuid, p_from uuid, p_into uuid) RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_moved     jsonb := '{}';
  v_removed   jsonb := '{}';
  v_n         integer;
  r           record;
BEGIN
  -- 2. Collisions: the survivor's row stays, the loser's is kept aside.
  FOR r IN SELECT * FROM (VALUES
    ('player_spell', 'team_id',
     't.team_id = $2 AND t.end_date IS NULL AND EXISTS (SELECT 1 FROM player_spell s
        WHERE s.team_id = $3 AND s.person_id = t.person_id AND s.end_date IS NULL)'),
    ('player_spell', 'team_id',
     't.team_id = $2 AND EXISTS (SELECT 1 FROM player_spell s
        WHERE s.team_id = $3
          AND to_jsonb(s) - ARRAY[''id'', ''team_id'', ''created_at'', ''updated_at'']
            = to_jsonb(t) - ARRAY[''id'', ''team_id'', ''created_at'', ''updated_at''])'),
    ('coach_spell', 'team_id',
     't.team_id = $2 AND EXISTS (SELECT 1 FROM coach_spell s
        WHERE s.team_id = $3
          AND to_jsonb(s) - ARRAY[''id'', ''team_id'', ''fetched_at'']
            = to_jsonb(t) - ARRAY[''id'', ''team_id'', ''fetched_at''])'),
    ('transfer_listing', 'subject_team_id',
     't.subject_team_id = $2 AND EXISTS (SELECT 1 FROM transfer_listing s
        WHERE s.subject_team_id = $3
          AND s.from_team_id IS NOT DISTINCT FROM (CASE WHEN t.from_team_id = $2 THEN $3 ELSE t.from_team_id END)
          AND s.to_team_id IS NOT DISTINCT FROM (CASE WHEN t.to_team_id = $2 THEN $3 ELSE t.to_team_id END)
          AND to_jsonb(s) - ARRAY[''id'', ''subject_team_id'', ''from_team_id'', ''to_team_id'', ''fetched_at'']
            = to_jsonb(t) - ARRAY[''id'', ''subject_team_id'', ''from_team_id'', ''to_team_id'', ''fetched_at''])'),
    ('player_career_season', 'team_id',
     't.team_id = $2 AND EXISTS (SELECT 1 FROM player_career_season s
        WHERE s.team_id = $3 AND s.source = t.source AND s.person_id = t.person_id
          AND s.season_year = t.season_year)'),
    ('player_season_stat', 'team_id',
     't.team_id = $2 AND EXISTS (SELECT 1 FROM player_season_stat s
        WHERE s.team_id = $3 AND s.source = t.source AND s.person_id = t.person_id
          AND s.season_year = t.season_year AND s.competition_id = t.competition_id)'),
    ('season_conference', 'team_id',
     't.team_id = $2 AND EXISTS (SELECT 1 FROM season_conference s
        WHERE s.team_id = $3 AND s.season_id = t.season_id)'),
    ('team_season_stat', 'team_id',
     't.team_id = $2 AND EXISTS (SELECT 1 FROM team_season_stat s
        WHERE s.team_id = $3 AND s.source = t.source AND s.season_id = t.season_id)'),
    ('team_squad_member', 'team_id',
     't.team_id = $2 AND EXISTS (SELECT 1 FROM team_squad_member s
        WHERE s.team_id = $3 AND s.person_id = t.person_id)'),
    ('training.team_alias', 'team_id',
     't.team_id = $2 AND EXISTS (SELECT 1 FROM training.team_alias s
        WHERE s.team_id = $3 AND s.division = t.division)'),
    ('followed_entity', 'entity_id',
     't.entity_type = ''team'' AND t.entity_id = $2 AND EXISTS (SELECT 1 FROM followed_entity s
        WHERE s.entity_type = ''team'' AND s.entity_id = $3 AND s.user_id = t.user_id)'),
    ('notification_mute', 'target',
     't.scope = ''team'' AND t.target = $2::text AND EXISTS (SELECT 1 FROM notification_mute s
        WHERE s.scope = ''team'' AND s.target = $3::text AND s.user_id = t.user_id)'),
    ('entity_alias', 'entity_id',
     't.entity_type = ''team'' AND t.entity_id = $2 AND EXISTS (SELECT 1 FROM entity_alias s
        WHERE s.entity_type = ''team'' AND s.entity_id = $3
          AND (search_key(s.alias) = search_key(t.alias)
               OR (s.kind = ''name'' AND t.kind = ''name'' AND s.language = t.language)))'),
    ('entity_media', 'entity_id',
     't.entity_type = ''team'' AND t.entity_id = $2 AND EXISTS (SELECT 1 FROM entity_media s
        WHERE s.entity_type = ''team'' AND s.entity_id = $3 AND s.kind = t.kind)'),
    ('article_entity', 'entity_id',
     't.entity_type = ''team'' AND t.entity_id = $2 AND EXISTS (SELECT 1 FROM article_entity s
        WHERE s.entity_type = ''team'' AND s.entity_id = $3 AND s.article_id = t.article_id)')
  ) AS c (tbl, col, cond)
  LOOP
    v_n := team_merge__remove(v_merge, r.tbl, r.col, 'collision', r.cond, p_from, p_into);
    IF v_n > 0 THEN v_removed := v_removed || jsonb_build_object(r.tbl, coalesce((v_removed ->> r.tbl)::integer, 0) + v_n); END IF;
  END LOOP;

  -- 3. The loser's provider-ask records go (the survivor's own stay, so the
  --    survivor is asked about the loser's seasons at the jobs' next run
  --    and about everything else at its usual refresh).
  FOR r IN SELECT * FROM (VALUES
    ('team_coach_fetch'), ('team_season_fetch'), ('team_squad_fetch'), ('team_transfer_fetch')
  ) AS c (tbl)
  LOOP
    v_n := team_merge__remove(v_merge, r.tbl, 'team_id', 'fetch_state',
                              't.team_id = $2', p_from, p_into);
    IF v_n > 0 THEN v_removed := v_removed || jsonb_build_object(r.tbl, v_n); END IF;
  END LOOP;

  -- 4. Every remaining reference moves to the survivor.
  FOR r IN SELECT * FROM (VALUES
    ('fixture_participant', 'team_id', NULL),
    ('player_spell', 'team_id', NULL),
    ('coach_spell', 'team_id', NULL),
    ('transfer_listing', 'subject_team_id', NULL),
    ('transfer_listing', 'from_team_id', NULL),
    ('transfer_listing', 'to_team_id', NULL),
    ('player_career_season', 'team_id', NULL),
    ('player_season_stat', 'team_id', NULL),
    ('season_conference', 'team_id', NULL),
    ('team_season_stat', 'team_id', NULL),
    ('team_squad_member', 'team_id', NULL),
    ('absence_history', 'team_id', NULL),
    ('data_quality_finding', 'team_id', NULL),
    ('user_group', 'favourite_team_id', NULL),
    ('training.team_alias', 'team_id', NULL),
    ('followed_entity', 'entity_id', 't.entity_type = ''team'''),
    ('notification_mute', 'target', 't.scope = ''team'''),
    ('entity_alias', 'entity_id', 't.entity_type = ''team'''),
    ('entity_media', 'entity_id', 't.entity_type = ''team'''),
    ('article_entity', 'entity_id', 't.entity_type = ''team'''),
    ('provider_mapping', 'internal_id', 't.entity_type = ''team''')
  ) AS c (tbl, col, filter)
  LOOP
    v_n := team_merge__repoint(v_merge, r.tbl, r.col, r.filter, p_from, p_into);
    IF v_n > 0 THEN v_moved := v_moved || jsonb_build_object(r.tbl || '.' || r.col, v_n); END IF;
  END LOOP;

  RETURN jsonb_build_object('repointed', v_moved, 'kept_aside', v_removed);
END;
$$;

CREATE FUNCTION merge_team(p_from uuid, p_into uuid, p_actor uuid, p_reason text)
RETURNS uuid
LANGUAGE plpgsql
AS $$
DECLARE
  v_merge     uuid := gen_random_uuid();
  v_loser     team%ROWTYPE;
  v_survivor  team%ROWTYPE;
  v_shared    uuid;
  v_filled    jsonb;
  v_moved     jsonb := '{}';
  v_removed   jsonb := '{}';
  v_moves     jsonb;
  v_n         integer;
  v_audit     uuid;
BEGIN
  IF p_actor IS NULL THEN
    RAISE EXCEPTION 'a merge names the administrator who confirmed it'
      USING ERRCODE = 'PL025', HINT = 'actor';
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'a merge carries its reason'
      USING ERRCODE = 'PL025', HINT = 'reason';
  END IF;
  IF p_from IS NULL OR p_into IS NULL OR p_from = p_into THEN
    RAISE EXCEPTION 'a merge needs two different teams'
      USING ERRCODE = 'PL025', HINT = 'same_team';
  END IF;

  -- Both rows locked, lower id first, so two merges touching one team queue.
  PERFORM 1 FROM team WHERE id IN (p_from, p_into) ORDER BY id FOR UPDATE;
  SELECT * INTO v_loser FROM team WHERE id = p_from;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no team %', p_from USING ERRCODE = 'PL025', HINT = 'not_found';
  END IF;
  SELECT * INTO v_survivor FROM team WHERE id = p_into;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no team %', p_into USING ERRCODE = 'PL025', HINT = 'not_found';
  END IF;
  IF team_merged_into(p_from) IS NOT NULL THEN
    RAISE EXCEPTION 'team % is already merged into %', p_from, team_merged_into(p_from)
      USING ERRCODE = 'PL025', HINT = 'already_merged';
  END IF;
  IF team_merged_into(p_into) IS NOT NULL THEN
    RAISE EXCEPTION 'team % is merged into %; merge into that one', p_into, team_merged_into(p_into)
      USING ERRCODE = 'PL025', HINT = 'into_merged';
  END IF;
  IF v_loser.kind <> v_survivor.kind OR v_loser.gender <> v_survivor.gender
     OR v_loser.age_group <> v_survivor.age_group THEN
    RAISE EXCEPTION 'teams % (% % %) and % (% % %) are not the same kind of side',
      p_from, v_loser.kind, v_loser.gender, v_loser.age_group,
      p_into, v_survivor.kind, v_survivor.gender, v_survivor.age_group
      USING ERRCODE = 'PL025', HINT = 'different_kind';
  END IF;
  IF v_loser.country_id IS NOT NULL AND v_survivor.country_id IS NOT NULL
     AND v_loser.country_id <> v_survivor.country_id THEN
    RAISE EXCEPTION 'teams % and % belong to two countries', p_from, p_into
      USING ERRCODE = 'PL025', HINT = 'different_country';
  END IF;
  v_shared := team_shared_fixture(p_from, p_into);
  IF v_shared IS NOT NULL THEN
    RAISE EXCEPTION 'teams % and % play each other in fixture %: two clubs', p_from, p_into, v_shared
      USING ERRCODE = 'PL025', HINT = 'shared_fixture';
  END IF;
  v_shared := team_shared_season(p_from, p_into);
  IF v_shared IS NOT NULL THEN
    RAISE EXCEPTION 'teams % and % both appear in season %: its table holds a row for each',
      p_from, p_into, v_shared
      USING ERRCODE = 'PL025', HINT = 'shared_season';
  END IF;

  -- The survivor's empty fields the loser fills (the colour with its owner).
  v_filled := jsonb_strip_nulls(jsonb_build_object(
    'short_name',    CASE WHEN v_survivor.short_name IS NULL THEN v_loser.short_name END,
    'code',          CASE WHEN v_survivor.code IS NULL THEN v_loser.code END,
    'country_id',    CASE WHEN v_survivor.country_id IS NULL THEN v_loser.country_id END,
    'home_venue_id', CASE WHEN v_survivor.home_venue_id IS NULL THEN v_loser.home_venue_id END,
    'founded_year',  CASE WHEN v_survivor.founded_year IS NULL THEN v_loser.founded_year END,
    'colour',        CASE WHEN v_survivor.colour IS NULL THEN v_loser.colour END,
    'colour_source', CASE WHEN v_survivor.colour IS NULL THEN v_loser.colour_source END));

  PERFORM set_config('fmip.keep_updated_at', pg_current_xact_id()::text, true);

  INSERT INTO team_merge (id, from_team_id, into_team_id, actor_id, reason,
                          survivor_updated_at, loser_updated_at, loser_was_active, filled)
  VALUES (v_merge, p_from, p_into, p_actor, p_reason,
          v_survivor.updated_at, v_loser.updated_at, v_loser.is_active, v_filled);

  -- 1. Flatten: whatever was merged into the loser now points at the survivor.
  v_n := team_merge__repoint(v_merge, 'team_merge', 'into_team_id',
                             't.undone_at IS NULL', p_from, p_into);
  IF v_n > 0 THEN v_moved := v_moved || jsonb_build_object('team_merge.into_team_id', v_n); END IF;

  v_moves := team_merge__move(v_merge, p_from, p_into);
  v_moved := v_moved || (v_moves -> 'repointed');
  v_removed := v_moves -> 'kept_aside';

  -- 5. The survivor's empty fields take the loser's; nothing it has is
  --    overwritten. The loser becomes an inactive tombstone.
  IF v_filled <> '{}' THEN
    UPDATE team
       SET short_name    = coalesce(short_name, v_loser.short_name),
           code          = coalesce(code, v_loser.code),
           country_id    = coalesce(country_id, v_loser.country_id),
           home_venue_id = coalesce(home_venue_id, v_loser.home_venue_id),
           founded_year  = coalesce(founded_year, v_loser.founded_year),
           colour_source = CASE WHEN colour IS NULL THEN v_loser.colour_source ELSE colour_source END,
           colour        = coalesce(colour, v_loser.colour),
           updated_at    = now()
     WHERE id = p_into;
  END IF;
  UPDATE team SET is_active = false, updated_at = now() WHERE id = p_from;

  -- 6. Rule 10: who, when, why, the previous values and what moved.
  INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
  VALUES (p_actor, 'team.merge', 'team', p_from::text, p_reason,
          jsonb_build_object(
            'merged_into', NULL,
            'survivor', p_into,
            'loser', jsonb_build_object('name', v_loser.name, 'is_active', v_loser.is_active),
            'survivor_fields', jsonb_build_object(
              'name', v_survivor.name, 'short_name', v_survivor.short_name,
              'code', v_survivor.code, 'country_id', v_survivor.country_id,
              'home_venue_id', v_survivor.home_venue_id, 'founded_year', v_survivor.founded_year,
              'colour', v_survivor.colour, 'colour_source', v_survivor.colour_source)),
          jsonb_build_object(
            'merge_id', v_merge, 'merged_into', p_into, 'loser_is_active', false,
            'repointed', v_moved, 'kept_aside', v_removed, 'filled', v_filled))
  RETURNING id INTO v_audit;
  UPDATE team_merge SET audit_log_id = v_audit WHERE id = v_merge;

  PERFORM set_config('fmip.keep_updated_at', '', true);
  RETURN v_merge;
END;
$$;

COMMENT ON FUNCTION merge_team(uuid, uuid, uuid, text) IS
  'T-2013, D-483: merges the loser (from) into the survivor (into) in one audited transaction and returns the merge id; refuses two sides of another kind or country, two teams on one fixture, and two teams in one season (PL025, hints different_kind, different_country, shared_fixture, shared_season).';

-- A second pass over a live merge (T-2013, rev-2026-12-03-05): an ingestion
-- transaction that read the loser's mapping before the merge committed can
-- still write a row naming the loser. This moves whatever names it now, under
-- the same merge (so its undo restores these too), and audits
-- `team.merge_again`. Refused for a merge that is undone, or whose survivor
-- has been merged further. Never runs the refusals again: the pair was judged
-- when it was merged.
CREATE FUNCTION merge_team_again(p_merge uuid, p_actor uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  m        team_merge%ROWTYPE;
  v_moves  jsonb;
BEGIN
  IF p_actor IS NULL THEN
    RAISE EXCEPTION 'a merge names the administrator who confirmed it'
      USING ERRCODE = 'PL025', HINT = 'actor';
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'a merge carries its reason'
      USING ERRCODE = 'PL025', HINT = 'reason';
  END IF;
  SELECT * INTO m FROM team_merge WHERE id = p_merge FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no team merge %', p_merge USING ERRCODE = 'PL025', HINT = 'not_found';
  END IF;
  IF m.undone_at IS NOT NULL THEN
    RAISE EXCEPTION 'team merge % was undone at %', p_merge, m.undone_at
      USING ERRCODE = 'PL025', HINT = 'already_undone';
  END IF;
  PERFORM 1 FROM team WHERE id IN (m.from_team_id, m.into_team_id) ORDER BY id FOR UPDATE;
  IF team_merged_into(m.into_team_id) IS NOT NULL THEN
    RAISE EXCEPTION 'the survivor of team merge % has been merged since', p_merge
      USING ERRCODE = 'PL025', HINT = 'survivor_merged';
  END IF;

  PERFORM set_config('fmip.keep_updated_at', pg_current_xact_id()::text, true);
  v_moves := team_merge__move(p_merge, m.from_team_id, m.into_team_id);
  INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
  VALUES (p_actor, 'team.merge_again', 'team', m.from_team_id::text, p_reason,
          jsonb_build_object('merge_id', p_merge, 'merged_into', m.into_team_id),
          jsonb_build_object('merge_id', p_merge, 'merged_into', m.into_team_id)
            || v_moves);
  PERFORM set_config('fmip.keep_updated_at', '', true);
  RETURN v_moves;
END;
$$;

COMMENT ON FUNCTION merge_team_again(uuid, uuid, text) IS
  'T-2013, D-483: moves to the survivor of a live team merge whatever still names its loser (rows an ingestion transaction wrote during the merge), recorded under the same merge and audited as team.merge_again.';

CREATE FUNCTION merge_team_undo(p_merge uuid, p_actor uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  m           team_merge%ROWTYPE;
  v_team      team%ROWTYPE;
  v_match     text;
  v_type      text;
  v_restored  jsonb := '{}';
  v_n         integer;
  v_all       boolean := true;
  v_any       boolean := false;
  v_audit     uuid;
  f           text;
  g           record;
BEGIN
  IF p_actor IS NULL THEN
    RAISE EXCEPTION 'an undo names the administrator who asked for it'
      USING ERRCODE = 'PL025', HINT = 'actor';
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'an undo carries its reason'
      USING ERRCODE = 'PL025', HINT = 'reason';
  END IF;
  SELECT * INTO m FROM team_merge WHERE id = p_merge FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no team merge %', p_merge USING ERRCODE = 'PL025', HINT = 'not_found';
  END IF;
  IF m.undone_at IS NOT NULL THEN
    RAISE EXCEPTION 'team merge % was undone at %', p_merge, m.undone_at
      USING ERRCODE = 'PL025', HINT = 'already_undone';
  END IF;
  PERFORM 1 FROM team WHERE id IN (m.from_team_id, m.into_team_id) ORDER BY id FOR UPDATE;
  IF team_merged_into(m.into_team_id) IS NOT NULL
     OR EXISTS (SELECT 1 FROM team_merge_moved mv
                  JOIN team_merge later ON later.id = mv.merge_id
                 WHERE mv.table_name = 'team_merge' AND mv.row ->> 'id' = p_merge::text
                   AND later.undone_at IS NULL) THEN
    RAISE EXCEPTION 'the survivor of team merge % has been merged since; undo that merge first', p_merge
      USING ERRCODE = 'PL025', HINT = 'survivor_merged';
  END IF;

  PERFORM set_config('fmip.keep_updated_at', pg_current_xact_id()::text, true);

  -- Re-pointed keys go back, newest group first.
  FOR g IN
    SELECT table_name, column_name, max(id) AS last
      FROM team_merge_moved
     WHERE merge_id = p_merge AND action = 'repointed'
     GROUP BY table_name, column_name
     ORDER BY last DESC
  LOOP
    SELECT string_agg(format('t.%I = r.%I', a.attname, a.attname), ' AND ')
      INTO v_match
      FROM pg_index i
      CROSS JOIN LATERAL unnest(i.indkey::int2[]) AS k (attnum)
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
     WHERE i.indrelid = g.table_name::regclass AND i.indisprimary;
    v_type := team_merge__type(g.table_name, g.column_name);
    EXECUTE format(
      'UPDATE %s t SET %I = $2::%s
         FROM team_merge_moved mv
         CROSS JOIN LATERAL jsonb_populate_record(NULL::%s, mv.row || jsonb_build_object(%L, $1)) r
        WHERE mv.merge_id = $3 AND mv.table_name = %L AND mv.column_name = %L
          AND mv.action = ''repointed'' AND %s AND t.%I = $1::%s',
      g.table_name::regclass, g.column_name, v_type, g.table_name::regclass, g.column_name,
      g.table_name, g.column_name, v_match, g.column_name, v_type)
    USING m.into_team_id, m.from_team_id, p_merge;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_restored := v_restored || jsonb_build_object(g.table_name || '.' || g.column_name, v_n);
  END LOOP;

  -- Deleted rows come back whole.
  FOR g IN
    SELECT table_name, max(id) AS last
      FROM team_merge_moved
     WHERE merge_id = p_merge AND action IN ('collision', 'fetch_state')
     GROUP BY table_name
     ORDER BY last DESC
  LOOP
    EXECUTE format(
      'INSERT INTO %s OVERRIDING SYSTEM VALUE
       SELECT r.* FROM team_merge_moved mv
        CROSS JOIN LATERAL jsonb_populate_record(NULL::%s, mv.row) r
        WHERE mv.merge_id = $1 AND mv.table_name = %L
          AND mv.action IN (''collision'', ''fetch_state'') %s
        ORDER BY mv.id',
      g.table_name::regclass, g.table_name::regclass, g.table_name,
      -- A member's follow or mute comes back only for an account that is
      -- still there (D-094).
      CASE WHEN g.table_name IN ('followed_entity', 'notification_mute') THEN
        'AND EXISTS (SELECT 1 FROM user_account u WHERE u.id = r.user_id AND u.status <> ''deleted'')'
      ELSE '' END)
    USING p_merge;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_restored := v_restored || jsonb_build_object(g.table_name || ' (restored rows)', v_n);
  END LOOP;

  -- The survivor's filled fields are emptied again where they still hold
  -- what the merge wrote; its timestamp returns when nothing else changed it.
  IF m.filled <> '{}' THEN
    SELECT * INTO v_team FROM team WHERE id = m.into_team_id;
    IF m.filled ? 'colour' AND v_team.colour IS NOT DISTINCT FROM (m.filled ->> 'colour')
       AND v_team.colour_source IS NOT DISTINCT FROM (m.filled ->> 'colour_source') THEN
      UPDATE team SET colour = NULL, colour_source = NULL WHERE id = m.into_team_id;
      v_any := true;
    ELSIF m.filled ? 'colour' THEN
      v_all := false;
    END IF;
    FOR f IN SELECT k FROM jsonb_object_keys(m.filled) AS k WHERE k NOT IN ('colour', 'colour_source') LOOP
      IF to_jsonb(v_team) -> f = m.filled -> f THEN
        EXECUTE format('UPDATE team SET %I = NULL WHERE id = $1', f) USING m.into_team_id;
        v_any := true;
      ELSE
        v_all := false;
      END IF;
    END LOOP;
    IF v_all AND v_team.updated_at = m.merged_at THEN
      UPDATE team SET updated_at = m.survivor_updated_at WHERE id = m.into_team_id;
    ELSIF v_any THEN
      UPDATE team SET updated_at = now() WHERE id = m.into_team_id;
    END IF;
  END IF;
  -- The tombstone is the team it was again.
  UPDATE team SET is_active = m.loser_was_active, updated_at = m.loser_updated_at
   WHERE id = m.from_team_id AND NOT is_active;

  INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
  VALUES (p_actor, 'team.unmerge', 'team', m.from_team_id::text, p_reason,
          jsonb_build_object('merge_id', p_merge, 'merged_into', m.into_team_id),
          jsonb_build_object('merge_id', p_merge, 'merged_into', NULL,
                             'loser_is_active', m.loser_was_active, 'restored', v_restored))
  RETURNING id INTO v_audit;

  UPDATE team_merge
     SET undone_at = now(), undone_by = p_actor, undo_reason = p_reason,
         undo_audit_log_id = v_audit
   WHERE id = p_merge;

  PERFORM set_config('fmip.keep_updated_at', '', true);
END;
$$;

COMMENT ON FUNCTION merge_team_undo(uuid, uuid, text) IS
  'T-2013, D-483: reverses what one team merge recorded (re-pointed keys back, deleted rows restored, filled fields emptied, the tombstone active again) and audits it as team.unmerge; exact only before ingestion has written to either club since the merge; refused once the survivor has been merged further (PL025, hint survivor_merged).';

COMMENT ON FUNCTION set_updated_at() IS
  'Trigger function: stamps NEW.updated_at with now(), except while the setting fmip.keep_updated_at holds the current transaction''s id (written only by the person and team merge functions, T-1863, T-2013). Attach BEFORE UPDATE on any table with an updated_at column.';

-- Down Migration

DO $$
BEGIN
  IF to_regclass('team_merge') IS NOT NULL AND EXISTS (SELECT 1 FROM team_merge) THEN
    RAISE EXCEPTION 'team_merge holds % merges; the T-2013 migration is not rolled back over them',
      (SELECT count(*) FROM team_merge);
  END IF;
END
$$;

DROP FUNCTION IF EXISTS merge_team_undo(uuid, uuid, text);
DROP FUNCTION IF EXISTS merge_team_again(uuid, uuid, text);
DROP FUNCTION IF EXISTS merge_team(uuid, uuid, uuid, text);
DROP FUNCTION IF EXISTS team_merge__move(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS team_merge__remove(uuid, text, text, text, text, uuid, uuid);
DROP FUNCTION IF EXISTS team_merge__repoint(uuid, text, text, text, uuid, uuid);
DROP FUNCTION IF EXISTS team_merge__type(text, text);
DROP FUNCTION IF EXISTS team_shared_season(uuid, uuid);
DROP FUNCTION IF EXISTS team_shared_fixture(uuid, uuid);
DROP FUNCTION IF EXISTS team_merged_into(uuid);
DROP TABLE IF EXISTS team_merge_moved;
DROP TABLE IF EXISTS team_merge;
DROP FUNCTION IF EXISTS team_merge_guard();

COMMENT ON FUNCTION set_updated_at() IS
  'Trigger function: stamps NEW.updated_at with now(), except while the setting fmip.keep_updated_at holds the current transaction''s id (written only by the person merge functions, T-1863). Attach BEFORE UPDATE on any table with an updated_at column.';
