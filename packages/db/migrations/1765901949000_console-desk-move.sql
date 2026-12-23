-- Up Migration

-- ---------------------------------------------------------------------------
-- The agents console's two decision desks (T-2229, D-542): «منتظر تصمیم
-- مصطفی» and «منتظر تصمیم محمد». Whose desk an open question or finding is
-- on follows from its topic (`packages/contracts/src/console-desks.ts`); a
-- row here is a person handing one to the other desk, and the newest row of
-- an item wins over its topic.
--
-- The items themselves live in the snapshot the computer sends, not in a
-- table, so `item_id` names one without a foreign key. Immutable: a move
-- back is a new row. Every move is also a `console_audit` row (rule 10).
-- New table only; nothing to backfill.
-- ---------------------------------------------------------------------------

-- The key to console_user takes a lock on it: a busy table fails this fast.
SET LOCAL lock_timeout = '5s';

CREATE TABLE console_desk_move (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_kind   text NOT NULL,
  item_id     text NOT NULL,
  from_desk   text NOT NULL,
  to_desk     text NOT NULL,
  -- What the mover wrote for the other person; NULL is no note.
  note        text,
  moved_by    uuid NOT NULL REFERENCES console_user (id) ON DELETE RESTRICT,
  moved_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT console_desk_move_kind CHECK (item_kind IN ('decision', 'finding')),
  CONSTRAINT console_desk_move_item CHECK (char_length(item_id) BETWEEN 1 AND 200),
  CONSTRAINT console_desk_move_desks CHECK (
    from_desk IN ('mostafa', 'mohammad') AND to_desk IN ('mostafa', 'mohammad')
    AND from_desk <> to_desk
  ),
  CONSTRAINT console_desk_move_note CHECK (
    note IS NULL OR (btrim(note) <> '' AND char_length(note) <= 500)
  )
);

-- An item's newest move.
CREATE INDEX console_desk_move_item_newest ON console_desk_move (item_kind, item_id, id DESC);
-- A person's moves this hour, for the ceiling.
CREATE INDEX console_desk_move_actor ON console_desk_move (moved_by, moved_at);

CREATE TRIGGER console_desk_move_immutable
  BEFORE UPDATE OR DELETE ON console_desk_move FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER console_desk_move_no_truncate
  BEFORE TRUNCATE ON console_desk_move
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

COMMENT ON TABLE console_desk_move IS
  'An open question or finding handed from one decision desk of the agents console to the other (T-2229, D-542); the newest row of an item wins over its topic. Immutable, and audited in console_audit.';

-- The ceiling (D-103's inventory): 120 moves an hour per console account,
-- counted by the API from the person's own rows in the clock hour. Sorting a
-- whole desk by hand stays under it; a stuck page or a script does not.
INSERT INTO rate_limit (action, per_hour) VALUES ('console_desk_move', 120)
ON CONFLICT (action) DO NOTHING;

-- Down Migration

DELETE FROM rate_limit WHERE action = 'console_desk_move';
DROP TABLE console_desk_move;
