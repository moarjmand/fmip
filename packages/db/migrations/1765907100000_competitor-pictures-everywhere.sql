-- Up Migration
-- Every page of the competitors' list may hold pictures (T-2516, D-663): the
-- maintainer asked for them on 2027-01-01 and took the responsibility for what
-- the sites' terms say. What those terms say stays on the page, with who
-- decided beside it. Each page changed has its audit row.
--
-- A page a person has added, set or put away is left as that person has it.

SET LOCAL lock_timeout = '5s';

WITH page AS (
  SELECT p.id, p.terms_note,
         -- Eight notes said "a link alone until a person reads the terms".
         replace(COALESCE(p.terms_note, 'شرایط سایت کپی مطالبش را محدود می‌کند.'),
                 'تا یک نفر متن شرایط را بخواند، فقط لینک.', 'متن کامل شرایط هنوز خوانده نشده.')
           || ' مدیر پروژه ۱۴۰۵/۱۰/۱۱ مسئولیت نگه داشتن عکس را پذیرفت.' AS note
    FROM competitor_page p
   WHERE p.mode = 'link_only' AND p.created_by IS NULL AND p.archived_at IS NULL
     AND p.terms_read_on IS NULL
     AND NOT EXISTS (SELECT 1 FROM console_audit a
                      WHERE a.target_type = 'competitor_page' AND a.target_id = p.id::text
                        AND a.action = 'competitor.page_changed' AND a.actor_name <> 'automation')
     FOR UPDATE OF p
), changed AS (
  UPDATE competitor_page p SET mode = 'by_hand', terms_note = g.note
    FROM page g WHERE g.id = p.id
  RETURNING p.id, g.terms_note AS said, g.note
)
INSERT INTO console_audit (actor_name, action, target_type, target_id, reason, previous, next)
SELECT 'automation', 'competitor.page_changed', 'competitor_page', id::text,
       'the maintainer takes the responsibility for its pictures (D-663)',
       jsonb_build_object('mode', 'link_only', 'terms_note', said),
       jsonb_build_object('mode', 'by_hand', 'terms_note', note)
  FROM changed;

-- Down Migration

-- Nothing is taken back: a page that holds a picture cannot be `link_only`,
-- and a person sets one without back on the page itself.
SELECT 1;
