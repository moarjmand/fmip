-- Up Migration

-- ---------------------------------------------------------------------------
-- T-1994 (D-475, amends D-428): the pre-launch checklist gets a third list,
-- `readiness` (the agents' team's own pre-launch review, «بازبینی تیم پیش از
-- راه‌اندازی»), and the agents' team can write to the checklist from the
-- server's command line (`agents-console.js checklist-*`), audited.
--
-- Who wrote a row was a console account until now. The agents' team is not
-- an account, so each place that names an author gets a flag beside its
-- account column, mirroring `assignee_id` / `assigned_agents`:
--
-- * `console_checklist_note.author_agents` and
--   `console_checklist_event.actor_agents`: exactly one of the account and
--   the flag is set (a CHECK), so a NULL author is never ambiguous.
-- * `console_checklist_item.created_by_agents` / `updated_by_agents`: an
--   account, the agents, or neither (the seed), never both.
-- * `console_checklist_section.created_by_agents`: a section the agents
--   added; only in `readiness` (a CHECK). `friends` and `public` stay the
--   maintainer's seeded text.
--
-- Additive: two NOT NULLs dropped and NOT NULL columns with a constant default, so
-- no table rewrite and no backfill (every existing row was written by a
-- console account or is the seed, which the defaults say). The new checks
-- read the small tables once under ACCESS EXCLUSIVE; a lock is waited for at
-- most 5 s, as in 1765901898600, and on a timeout the whole run rolls back.
-- ---------------------------------------------------------------------------
SET LOCAL lock_timeout = '5s';

ALTER TABLE console_checklist_section
  DROP CONSTRAINT console_checklist_section_list,
  ADD CONSTRAINT console_checklist_section_list
    CHECK (list IN ('friends', 'public', 'readiness')),
  ADD COLUMN created_by_agents boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT console_checklist_section_agents_readiness
    CHECK (NOT created_by_agents OR list = 'readiness');

COMMENT ON COLUMN console_checklist_section.created_by_agents IS
  'A section the agents'' team added from the server''s command line (T-1994, D-475); only in the readiness list.';

ALTER TABLE console_checklist_item
  ADD COLUMN created_by_agents boolean NOT NULL DEFAULT false,
  ADD COLUMN updated_by_agents boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT console_checklist_item_one_creator
    CHECK (NOT (created_by_agents AND created_by IS NOT NULL)),
  ADD CONSTRAINT console_checklist_item_one_updater
    CHECK (NOT (updated_by_agents AND updated_by IS NOT NULL));

COMMENT ON COLUMN console_checklist_item.created_by_agents IS
  'Added by the agents'' team from the server''s command line (T-1994, D-475); created_by is then NULL.';
COMMENT ON COLUMN console_checklist_item.updated_by_agents IS
  'Last changed by the agents'' team (T-1994, D-475); updated_by is then NULL.';

ALTER TABLE console_checklist_note
  ALTER COLUMN author_id DROP NOT NULL,
  ADD COLUMN author_agents boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT console_checklist_note_one_author
    CHECK ((author_id IS NULL) = author_agents);

COMMENT ON COLUMN console_checklist_note.author_agents IS
  'Written by the agents'' team from the server''s command line (T-1994, D-475); exactly one of author_id and this is set.';

ALTER TABLE console_checklist_event
  ALTER COLUMN actor_id DROP NOT NULL,
  ADD COLUMN actor_agents boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT console_checklist_event_one_actor
    CHECK ((actor_id IS NULL) = actor_agents);

COMMENT ON COLUMN console_checklist_event.actor_agents IS
  'Made by the agents'' team from the server''s command line (T-1994, D-475); exactly one of actor_id and this is set.';

-- Down Migration

-- Refuses, rather than deleting anything, while the agents have written a
-- note or a change (author_id / actor_id cannot be NOT NULL again) or a
-- readiness section exists (the old list CHECK fails): those rows are the
-- checklist's audit trail (rule 10).
SET LOCAL lock_timeout = '5s';

ALTER TABLE console_checklist_event
  DROP CONSTRAINT console_checklist_event_one_actor,
  DROP COLUMN actor_agents,
  ALTER COLUMN actor_id SET NOT NULL;

ALTER TABLE console_checklist_note
  DROP CONSTRAINT console_checklist_note_one_author,
  DROP COLUMN author_agents,
  ALTER COLUMN author_id SET NOT NULL;

ALTER TABLE console_checklist_item
  DROP CONSTRAINT console_checklist_item_one_updater,
  DROP CONSTRAINT console_checklist_item_one_creator,
  DROP COLUMN updated_by_agents,
  DROP COLUMN created_by_agents;

ALTER TABLE console_checklist_section
  DROP CONSTRAINT console_checklist_section_agents_readiness,
  DROP COLUMN created_by_agents,
  DROP CONSTRAINT console_checklist_section_list,
  ADD CONSTRAINT console_checklist_section_list CHECK (list IN ('friends', 'public'));
