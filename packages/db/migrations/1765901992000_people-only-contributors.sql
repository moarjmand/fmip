-- Up Migration
-- The contributors' requirements are read of people only (T-2353, D-610).
--
-- `contributor_eligibility_input` (T-250) had a row for every account, and a
-- robot is one since T-2350. A robot writes in no conversation (T-2351), so
-- it is no candidate either. The columns are the same, in the same order: the
-- view is replaced in place and its rights stay as they are.

CREATE OR REPLACE VIEW contributor_eligibility_input AS
SELECT u.id                              AS user_id,
       u.username,
       (u.email_verified_at IS NOT NULL) AS email_verified,
       r.rating,
       r.settled_count,
       member_under_sanction(u.id)       AS under_sanction,
       (SELECT max(d.created_at)
          FROM moderation_decision d
         WHERE d.subject_type = 'member'
           AND d.subject_id = u.id::text
           AND d.outcome = 'sanctioned')  AS last_sanctioned_at
  FROM person_account u
  LEFT JOIN LATERAL (
    SELECT s.rating, s.settled_count
      FROM rating_snapshot s
     WHERE s.user_id = u.id
     ORDER BY s.computed_at DESC, s.id DESC
     LIMIT 1
  ) r ON true;

-- Down Migration

CREATE OR REPLACE VIEW contributor_eligibility_input AS
SELECT u.id                              AS user_id,
       u.username,
       (u.email_verified_at IS NOT NULL) AS email_verified,
       r.rating,
       r.settled_count,
       member_under_sanction(u.id)       AS under_sanction,
       (SELECT max(d.created_at)
          FROM moderation_decision d
         WHERE d.subject_type = 'member'
           AND d.subject_id = u.id::text
           AND d.outcome = 'sanctioned')  AS last_sanctioned_at
  FROM user_account u
  LEFT JOIN LATERAL (
    SELECT s.rating, s.settled_count
      FROM rating_snapshot s
     WHERE s.user_id = u.id
     ORDER BY s.computed_at DESC, s.id DESC
     LIMIT 1
  ) r ON true;
