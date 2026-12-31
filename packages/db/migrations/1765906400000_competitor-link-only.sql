-- Up Migration
-- The competitors' pages whose terms forbid a person's copy too become
-- `link_only` (T-2496, D-661), as D-620 point 2 has it: the live link stays,
-- and no picture is added.
--
-- The terms were read on 2026-12-31. Superbru, Sports Mole, GOAL and Apple's
-- App Store: read on their own pages. 365Scores, Forebet and WhoScored: known
-- from a search index only, so these wait for a person who reads the terms and
-- may set the page back on the page itself.
--
-- A page that holds a picture stays as it is (the database refuses it), and so
-- does one a person has already set. `terms_read_by` stays empty: no console
-- person read them. Each page changed has its audit row.

SET LOCAL lock_timeout = '5s';

WITH said (site, terms_read, note) AS (VALUES
  ('^https://www\.superbru\.com/', true, 'شرایط سایت (خوانده‌شده ۱۴۰۵/۱۰/۱۰): ذخیره‌ی مطالب سایت روی رایانه و هر دسترسی خودکار ممنوع است.'),
  ('^https://www\.sportsmole\.co\.uk/', true, 'شرایط سایت (خوانده‌شده ۱۴۰۵/۱۰/۱۰): کپی و نمایش مطالب ممنوع و استفاده فقط شخصی و غیرتجاری است.'),
  ('^https://www\.goal\.com/', true, 'شرایط سایت (خوانده‌شده ۱۴۰۵/۱۰/۱۰): کپی برای هر استفاده‌ی تجاری ممنوع است.'),
  ('^https://apps\.apple\.com/', true, 'شرایط اپل (خوانده‌شده ۱۴۰۵/۱۰/۱۰): کپی، چه خودکار و چه دستی، ممنوع است.'),
  ('^https://www\.365scores\.com/', false, 'از روی نتیجه‌ی جست‌وجو: کپی محتوا ممنوع است. تا یک نفر متن شرایط را بخواند، فقط لینک.'),
  ('^https://www\.forebet\.com/', false, 'از روی نتیجه‌ی جست‌وجو: کپی بی‌اجازه ممنوع است. تا یک نفر متن شرایط را بخواند، فقط لینک.'),
  ('^https://www\.whoscored\.com/', false, 'از روی نتیجه‌ی جست‌وجو: کپی بی‌اجازه ممنوع است. تا یک نفر متن شرایط را بخواند، فقط لینک.')
), page AS (
  SELECT p.id, s.note, s.terms_read, p.asked_at IS NOT NULL AS asked
    FROM competitor_page p JOIN said s ON p.url ~ s.site
   WHERE p.mode = 'by_hand' AND p.kind IN ('site', 'app') AND p.created_by IS NULL
     AND p.terms_note IS NULL AND p.terms_read_on IS NULL
     AND NOT EXISTS (SELECT 1 FROM competitor_picture x WHERE x.page_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM console_audit a
                      WHERE a.target_type = 'competitor_page' AND a.target_id = p.id::text
                        AND a.action = 'competitor.page_changed')
     FOR UPDATE OF p
), changed AS (
  UPDATE competitor_page p
     SET mode = 'link_only', terms_note = g.note, asked_at = NULL, asked_by = NULL
    FROM page g WHERE g.id = p.id
  RETURNING p.id, g.note, g.terms_read, g.asked
)
INSERT INTO console_audit (actor_name, action, target_type, target_id, reason, previous, next)
SELECT 'automation', 'competitor.page_changed', 'competitor_page', id::text,
       CASE WHEN terms_read THEN 'its terms forbid a copy taken by hand (D-661)'
            ELSE 'a search index says its terms forbid a copy; nobody has read them yet (D-661)' END,
       jsonb_build_object('mode', 'by_hand', 'terms_note', NULL, 'asked', asked),
       jsonb_build_object('mode', 'link_only', 'terms_note', note, 'asked', false)
  FROM changed;

-- Down Migration

-- Nothing is taken back: a person sets a page to `by_hand` on the page itself.
SELECT 1;
