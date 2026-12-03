/**
 * Which of a club's provider ids the club jobs ask by (T-2013, D-483,
 * rev-2026-12-03-04).
 *
 * `provider_mapping` is unique on the provider's id only, so a club may hold
 * two ids of one provider: two clubs merged into one keep both mappings
 * (Al Shorta: api_football 5242 and 28571). `min(external_id)` compared the
 * ids as text, so the pick was arbitrary ('28571' < '5242') and could change
 * with the next merge. A job that asks about one club now asks by its first
 * mapping, the id the club was known by before any merge (the earliest
 * `first_seen_at`, then `created_at`, then the id itself): deterministic, and
 * the survivor's own id. A club with one id is asked exactly as before.
 *
 * The transfers job asks by every id and joins the answers, as it does for a
 * player (T-1866); the squad and season-statistics writes never let an empty
 * answer under one of several ids remove what the other id gave.
 */

/** The order of a club's mappings, first mapping first. `pm` is `provider_mapping`. */
export const TEAM_MAPPING_ORDER = 'pm.first_seen_at, pm.created_at, pm.external_id';

/**
 * SQL: the club's first-mapped id for the provider in `$1`, as an expression
 * over `provider_mapping pm` rows already filtered to one club (an aggregate).
 */
export const FIRST_TEAM_ID = `(array_agg(pm.external_id ORDER BY ${TEAM_MAPPING_ORDER}))[1]`;

/**
 * SQL: true when the club in `teamParam` holds more than one id of the
 * provider in `providerParam`, so one id's empty answer says nothing about
 * the other's.
 */
export function holdsSeveralIds(teamParam: string, providerParam: string): string {
  return `(SELECT count(*) FROM provider_mapping pm
            WHERE pm.entity_type = 'team' AND pm.internal_id = ${teamParam}
              AND pm.provider = ${providerParam}) > 1`;
}
