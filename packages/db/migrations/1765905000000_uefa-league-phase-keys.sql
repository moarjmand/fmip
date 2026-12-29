-- Up Migration

-- T-2095 (D-656, extending D-381): the Europa League's and the Conference
-- League's league phases are in the committed league-zone list
-- (`packages/contracts/zones/league-zones.json`) under our own codes, `UEL` and
-- `UECL`, beside the Champions League's `UCL` (`1765901400000`). The two rows
-- are found by the provider's competition ids 3 and 848 in `provider_mapping`,
-- never by a name; a deployment without them writes nothing, and a competition
-- that has a code already keeps it.
--
-- The code also names what the provider calls their "Round of 32" since the
-- league phase: the knockout phase play-offs (T-1763, D-378).

UPDATE competition c
   SET zone_key = k.code
  FROM provider_mapping m
  JOIN (VALUES ('3', 'UEL'), ('848', 'UECL')) AS k (external_id, code)
    ON k.external_id = m.external_id
 WHERE m.provider = 'api_football' AND m.entity_type = 'competition'
   AND m.internal_id = c.id AND c.zone_key IS NULL;

-- Down Migration

UPDATE competition SET zone_key = NULL WHERE zone_key IN ('UEL', 'UECL');
