/**
 * The writers the ingestion jobs use (T-026). All the SQL lives here; the job
 * bodies in `ingestion-jobs.service.ts` decide what to fetch and what a run
 * means.
 *
 * Two rules shape every statement.
 *
 * **Idempotent by construction.** Every write is an upsert on the table's own
 * natural key, and every `DO UPDATE` carries a `WHERE ... IS DISTINCT FROM`, so
 * a row that has not changed is not written. The count each method returns is
 * therefore the number of rows that really changed, which is what makes "a
 * replay changes nothing" a measurable claim rather than a hope. It also keeps
 * the `fixture_change` trigger (T-032, D-034) quiet: re-polling an unchanged
 * match wakes no stream client.
 *
 * The per-row upserts also leave an unchanged row out before the conflict is
 * reached (`INSERT ... SELECT ... WHERE NOT EXISTS` the identical row; T-1374,
 * D-192): `ON CONFLICT ... DO UPDATE` locks the existing row even when its
 * WHERE is false, and that lock is a WAL record, a full-page image on the
 * page's first change after a checkpoint, and a hint-bit image when it is
 * next read. The conflict clause stays for a row another writer changed or
 * inserted in between, so the counts are what they were.
 *
 * **Nothing is invented.** Competitions, seasons, teams, people and venues are
 * never created here. They are resolved through the entity resolver, and an
 * unknown provider id is queued for review (T-013) and the row it would have
 * filled is skipped and counted. An id a reviewer has set aside as not ours
 * to model (`ignored`, T-1338) is skipped too, but is no gap: it is not
 * counted, and a fixture with such a side is not written. The one entity ingestion may create is the
 * fixture itself, and only once its season and both its teams have resolved;
 * the new fixture's mapping is then linked, audited as `ingest:<job>`.
 */

import type { Pool, PoolClient } from 'pg';
import type {
  NormalisedFixture,
  NormalisedIncident,
  NormalisedLineup,
  NormalisedLiveFixture,
  NormalisedPeriod,
  NormalisedSideLineup,
  NormalisedAbsence,
  NormalisedPlayerStat,
  NormalisedStat,
  Provider,
  Side,
} from '@fmip/ingestion';
import { PERIOD_KINDS, isPlaceholderPersonName } from '@fmip/ingestion';
import type { FollowedFixture } from './in-play-follow';
import type { LineupCandidate } from './lineup-asks';
import {
  type FixtureOverrides,
  type Override,
  type OverrideRow,
  type SideOverrides,
  type StatReading,
  addedShirts,
  applyOverride,
  fixtureOverrides,
  lineupTurned,
  otherSide,
  ownGoalRuleSide,
  squadOverrides,
  statisticsOnStoredSides,
} from './lineup-override';
import { type PersonPhotoNoter, PersonPhotos } from './person-photo';
import type { EntityType } from './resolver';

/**
 * The kinds a provider's list can repeat by mistake but a match never can:
 * one player is not booked, sent off or substituted twice in the same minute
 * of the same match (a second booking is its own kind). A goal is not here:
 * a brace inside one minute is rare but real, and the score is the check.
 */
const NEVER_TWICE: ReadonlySet<NormalisedIncident['kind']> = new Set([
  'yellow_card',
  'second_yellow_card',
  'red_card',
  'substitution',
]);

/**
 * The provider's list without its repeats (T-1394, D-209): an incident of a
 * `NEVER_TWICE` kind identical to an earlier one -- side, minute, added time,
 * players and detail -- is dropped, so its place is not written and a stored
 * copy there is deleted (T-1382's rule). Production showed Portugal v Norway
 * (2026-10-04) booking F. Conceicao twice at 86'. Pure, so a unit spec holds
 * it.
 */
export function withoutRepeats(incidents: readonly NormalisedIncident[]): NormalisedIncident[] {
  const seen = new Set<string>();
  return incidents.filter((incident) => {
    if (!NEVER_TWICE.has(incident.kind)) return true;
    const key = JSON.stringify([
      incident.kind,
      incident.side,
      incident.minute,
      incident.addedTime,
      incident.player?.externalId ?? null,
      incident.relatedPlayer?.externalId ?? null,
      incident.detail,
    ]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
import type { SquadMember, SquadStore, SquadTeam } from './squad-sweep';
import { IN_PLAY_WINDOW_MINUTES, holdsInPlayState } from './state-order';
import { FIRST_TEAM_ID, holdsSeveralIds } from './team-ids';
import { swapHeldNote } from './held-for-review';

/** One competition/season pair a job polls, already resolved to our ids. */
export interface PollTarget {
  competitionId: string;
  competitionExternalId: string;
  seasonId: string;
  seasonLabel: string;
  /** The season's own span, `YYYY-MM-DD`: what a backfill asks for (T-030). */
  seasonStart: string;
  seasonEnd: string;
}

/** What the provider last said it covers for one season (T-1364). */
export interface SeasonFeedCoverage {
  /** Whether it reports absences; `null` until it gave an answer. */
  absences: boolean | null;
  askedAt: string;
  answeredAt: string | null;
}

/** What a write did: rows changed, and the provider ids that had no mapping. */
export interface WriteResult {
  changed: number;
  unresolved: string[];
  /** The season the fixture landed in, so the caller can recompute its coverage (T-027). */
  seasonId?: string;
  /** The fixture written, for a caller with more to write about it (T-830). */
  fixtureId?: string;
  /** Why the fixture was not written, for the run's partial reason (T-1410). */
  refused?: string;
}

export const NOTHING: WriteResult = { changed: 0, unresolved: [] };

function merge(...results: WriteResult[]): WriteResult {
  return {
    changed: results.reduce((sum, r) => sum + r.changed, 0),
    unresolved: results.flatMap((r) => r.unresolved),
  };
}

/** How the store asks for an internal id. Implemented by `EntityResolverService`. */
export interface RefResolver {
  resolve(
    ref: { provider: Provider; entityType: EntityType; externalId: string },
    payload?: unknown,
  ): Promise<{ kind: 'resolved'; internalId: string } | { kind: string }>;
  link(
    ref: { provider: Provider; entityType: EntityType; externalId: string },
    internalId: string,
    actor: string,
    note?: string | null,
  ): Promise<{ kind: string }>;
}

/**
 * Where the store hands the provider's image address for an entity it has
 * resolved (T-1320, D-176). Implemented by `MediaService`; never throws.
 */
export interface MediaSink {
  note(
    provider: Provider,
    entityType: 'team' | 'competition' | 'person' | 'country',
    entityId: string,
    sourceUrl: string,
  ): Promise<void>;
  /** Only into an empty place: a person with several provider ids (T-1869, D-452). */
  noteIfEmpty(
    provider: Provider,
    entityType: 'person',
    entityId: string,
    sourceUrl: string,
  ): Promise<void>;
}

/**
 * A ref without its image addresses (T-1320; a competition's country flag,
 * T-1611); anything else as it came.
 */
function withoutImage(payload: unknown): unknown {
  if (
    typeof payload !== 'object' ||
    payload === null ||
    !('imageUrl' in payload || 'countryFlagUrl' in payload)
  ) {
    return payload;
  }
  const { imageUrl: _image, countryFlagUrl: _flag, ...rest } = payload as Record<string, unknown>;
  return rest;
}

/**
 * A team's ref as the review queue keeps it, with the competition whose
 * fixtures or table it was seen in (T-1332, D-179): `catalog.mjs
 * --adopt-teams` reads that competition's scope to tell a national team from
 * a club, since the provider's team ref does not say which it is.
 */
export function sighting<T extends object>(ref: T, competitionId: string | null): T {
  return competitionId === null ? ref : { ...ref, seenIn: competitionId };
}

/** What `resolveRef` answers for an id a reviewer has set aside (T-1338). */
const IGNORED = Symbol('ignored');

/** A place an editor's rule says is nobody on that side (T-2189, D-533). */
const DROPPED = Symbol('dropped');

/** Both sides of a match. */
const SIDES: readonly Side[] = ['home', 'away'];

/** The pool, or the client of a transaction the write is in. */
type Db = Pick<PoolClient, 'query'>;

/** Persons resolved before a write's transaction, by provider id (rev-2026-12-20-10). */
type Resolved = ReadonlyMap<string, string | null | typeof IGNORED>;

/** The entity types whose image the media store keeps. */
const IMAGED = new Set<EntityType>(['team', 'competition', 'person']);

export class IngestStore implements SquadStore {
  /**
   * The country our catalogue gives each competition, `null` for one of no
   * country, read once per process (T-1611): a competition does not move.
   */
  private readonly countryOfCompetition = new Map<string, string | null>();
  /** A person's photo goes through the one rule for several ids (T-1869, D-452). */
  private readonly photos: PersonPhotoNoter | null;

  /**
   * `photos` is the process's one `PersonPhotos`, shared with the other
   * writers (`IngestionJobsService`); without it, one of the store's own.
   */
  constructor(
    private readonly pool: Pool,
    private readonly resolver: RefResolver,
    private readonly media: MediaSink | null = null,
    photos?: PersonPhotoNoter,
  ) {
    this.photos = photos ?? (media === null ? null : new PersonPhotos(pool, media));
  }

  /**
   * Hands a resolved entity's image address to the media store, when the
   * provider's ref carried one. Not a change to football data, so never
   * counted as one.
   */
  private async noteImage(
    provider: Provider,
    entityType: EntityType,
    entityId: string,
    externalId: string,
    payload: unknown,
  ): Promise<void> {
    if (this.media === null || !IMAGED.has(entityType)) return;
    const url =
      typeof payload === 'object' && payload !== null
        ? (payload as { imageUrl?: unknown }).imageUrl
        : undefined;
    if (typeof url !== 'string') return;
    if (entityType === 'person') {
      // A person may hold several ids, and the address carries the id (T-1869).
      await this.photos?.notePhoto(provider, entityId, externalId, url);
      return;
    }
    await this.media.note(provider, entityType as 'team' | 'competition', entityId, url);
  }

  /**
   * Hands the flag of a competition's country to the media store (T-1611,
   * D-282), when the fixture list's competition ref carried one. The flag is
   * the country's, so it is noted against the country our catalogue gives the
   * competition -- never one guessed from the provider's country name (rule
   * 1); a competition of no country notes nothing. Like an image, never a
   * reason for the match write to fail.
   */
  private async noteCountryFlag(
    provider: Provider,
    competitionId: string,
    payload: unknown,
  ): Promise<void> {
    if (this.media === null) return;
    const url =
      typeof payload === 'object' && payload !== null
        ? (payload as { countryFlagUrl?: unknown }).countryFlagUrl
        : undefined;
    if (typeof url !== 'string') return;
    let countryId = this.countryOfCompetition.get(competitionId);
    if (countryId === undefined) {
      try {
        const { rows } = await this.pool.query<{ country_id: string | null }>(
          `SELECT country_id FROM competition WHERE id = $1`,
          [competitionId],
        );
        countryId = rows[0]?.country_id ?? null;
      } catch {
        return;
      }
      this.countryOfCompetition.set(competitionId, countryId);
    }
    if (countryId === null) return;
    await this.media.note(provider, 'country', countryId, url);
  }

  /**
   * Which competition/season pairs this provider can be polled for: the
   * competitions it has a mapping for, on their current season. A competition
   * nobody has mapped is not polled — there would be nowhere to put the result.
   *
   * With a label, the season of that label instead, current or not, for the
   * competitions that have one: how a past season is backfilled once the
   * catalogue has added it (T-512, D-083). A competition without that season
   * is simply not a target.
   */
  async pollTargets(provider: Provider, seasonLabel: string | null = null): Promise<PollTarget[]> {
    const { rows } = await this.pool.query<{
      competition_id: string;
      external_id: string;
      season_id: string;
      label: string;
      start_date: string;
      end_date: string;
    }>(
      `SELECT c.id AS competition_id, pm.external_id, s.id AS season_id, s.label,
              to_char(s.start_date, 'YYYY-MM-DD') AS start_date,
              to_char(s.end_date, 'YYYY-MM-DD') AS end_date
         FROM provider_mapping pm
         JOIN competition c ON c.id = pm.internal_id
         JOIN season s ON s.competition_id = c.id
          AND ($2::text IS NULL AND s.is_current OR s.label = $2 OR s.provider_label = $2)
        WHERE pm.provider = $1 AND pm.entity_type = 'competition'
        ORDER BY c.name`,
      [provider, seasonLabel],
    );
    return rows.map((row) => ({
      competitionId: row.competition_id,
      competitionExternalId: row.external_id,
      seasonId: row.season_id,
      seasonLabel: row.label,
      seasonStart: row.start_date,
      seasonEnd: row.end_date,
    }));
  }

  /**
   * The provider's ids for fixtures we already hold in a window around now, for
   * one competition. By competition rather than by season: a window a few hours
   * wide can straddle an edition boundary, and a detail job should follow the
   * match, not the label.
   */
  async fixtureExternalIds(
    provider: Provider,
    competitionId: string,
    fromIso: string,
    toIso: string,
  ): Promise<
    {
      externalId: string;
      fixtureId: string;
      status: string;
      kickoffAt: string;
      /** When its detail was last asked after the whistle (T-1823); null if never. */
      detailFetchedAt: string | null;
    }[]
  > {
    const { rows } = await this.pool.query<{
      external_id: string;
      fixture_id: string;
      status: string;
      kickoff_at: Date;
      fetched_at: Date | null;
    }>(
      `SELECT pm.external_id, f.id AS fixture_id, f.status, f.kickoff_at, d.fetched_at
         FROM fixture f
         JOIN season s ON s.id = f.season_id
         JOIN provider_mapping pm
           ON pm.internal_id = f.id AND pm.entity_type = 'fixture' AND pm.provider = $1
         LEFT JOIN fixture_detail_fetch d ON d.fixture_id = f.id
        WHERE s.competition_id = $2 AND f.kickoff_at >= $3 AND f.kickoff_at < $4
        ORDER BY f.kickoff_at`,
      [provider, competitionId, fromIso, toIso],
    );
    return rows.map((r) => ({
      externalId: r.external_id,
      fixtureId: r.fixture_id,
      status: r.status,
      kickoffAt: r.kickoff_at.toISOString(),
      detailFetchedAt: r.fetched_at === null ? null : r.fetched_at.toISOString(),
    }));
  }

  /**
   * Finished matches of the polled competitions kicked off in
   * `[fromIso, beforeIso)` whose detail was asked after the whistle before
   * `askedBeforeIso` and that still lack a side's line-up (T-1823, D-417):
   * what the post-match run asks again. The longest-unasked first, at most
   * `limit` (the run then orders them fairly across competitions).
   */
  async lineupsOwed(
    provider: Provider,
    competitionIds: string[],
    fromIso: string,
    beforeIso: string,
    askedBeforeIso: string,
    limit: number,
  ): Promise<
    {
      externalId: string;
      fixtureId: string;
      competitionId: string;
      kickoffAt: string;
      askedAt: string;
    }[]
  > {
    if (competitionIds.length === 0) return [];
    const { rows } = await this.pool.query<{
      external_id: string;
      fixture_id: string;
      competition_id: string;
      kickoff_at: Date;
      fetched_at: Date;
    }>(
      `SELECT pm.external_id, f.id AS fixture_id, s.competition_id, f.kickoff_at, d.fetched_at
         FROM fixture f
         JOIN season s ON s.id = f.season_id
         JOIN provider_mapping pm
           ON pm.internal_id = f.id AND pm.entity_type = 'fixture' AND pm.provider = $1
         JOIN fixture_detail_fetch d ON d.fixture_id = f.id
        WHERE s.competition_id = ANY($2::uuid[]) AND f.status = 'finished'
          AND f.kickoff_at >= $3 AND f.kickoff_at < $4 AND d.fetched_at < $5
          AND (SELECT count(DISTINCT fp.side)
                 FROM fixture_participant fp
                WHERE fp.fixture_id = f.id
                  AND EXISTS (SELECT 1 FROM lineup l WHERE l.participant_id = fp.id)) < 2
        ORDER BY d.fetched_at, f.kickoff_at
        LIMIT $6`,
      [provider, competitionIds, fromIso, beforeIso, askedBeforeIso, limit],
    );
    return rows.map((r) => ({
      externalId: r.external_id,
      fixtureId: r.fixture_id,
      competitionId: r.competition_id,
      kickoffAt: r.kickoff_at.toISOString(),
      askedAt: r.fetched_at.toISOString(),
    }));
  }

  /**
   * The polled competitions' scheduled and live matches kicking off in
   * `(fromIso, toIso]` that this provider has an id for, and whether both
   * sides' line-ups are stored (T-1625): what `lineupAsks` chooses from.
   */
  async lineupCandidates(
    provider: Provider,
    competitionIds: string[],
    fromIso: string,
    toIso: string,
  ): Promise<LineupCandidate[]> {
    if (competitionIds.length === 0) return [];
    const { rows } = await this.pool.query<{
      external_id: string;
      fixture_id: string;
      kickoff_at: Date;
      status: string;
      announced: boolean;
    }>(
      `SELECT pm.external_id, f.id AS fixture_id, f.kickoff_at, f.status,
              (SELECT count(DISTINCT fp.side)
                 FROM fixture_participant fp
                WHERE fp.fixture_id = f.id
                  AND EXISTS (SELECT 1 FROM lineup l WHERE l.participant_id = fp.id)) = 2
                AS announced
         FROM fixture f
         JOIN season s ON s.id = f.season_id
         JOIN provider_mapping pm
           ON pm.internal_id = f.id AND pm.entity_type = 'fixture' AND pm.provider = $1
        WHERE s.competition_id = ANY($2::uuid[])
          AND f.status IN ('scheduled', 'live')
          AND f.kickoff_at > $3 AND f.kickoff_at <= $4
        ORDER BY f.kickoff_at`,
      [provider, competitionIds, fromIso, toIso],
    );
    return rows.map((r) => ({
      externalId: r.external_id,
      fixtureId: r.fixture_id,
      kickoffAt: r.kickoff_at.toISOString(),
      status: r.status,
      announced: r.announced,
    }));
  }

  /**
   * Finished fixtures of one competition, kicked off in `[fromIso, beforeIso)`,
   * whose detail has never been asked for (T-102), newest first: what a season
   * backfill leaves behind, since it writes the fixture list and nothing else.
   * A `null` start reaches every season of the competition, the past ones a
   * `--season` backfill loaded included (T-536).
   */
  async detailBacklog(
    provider: Provider,
    competitionId: string,
    fromIso: string | null,
    beforeIso: string,
    limit: number,
  ): Promise<{ externalId: string; fixtureId: string; kickoffAt: string }[]> {
    const { rows } = await this.pool.query<{
      external_id: string;
      fixture_id: string;
      kickoff_at: Date;
    }>(
      `SELECT pm.external_id, f.id AS fixture_id, f.kickoff_at
         FROM fixture f
         JOIN season s ON s.id = f.season_id
         JOIN provider_mapping pm
           ON pm.internal_id = f.id AND pm.entity_type = 'fixture' AND pm.provider = $1
        WHERE s.competition_id = $2 AND f.status = 'finished'
          AND ($3::timestamptz IS NULL OR f.kickoff_at >= $3) AND f.kickoff_at < $4
          AND NOT EXISTS (SELECT 1 FROM fixture_detail_fetch d WHERE d.fixture_id = f.id)
        ORDER BY f.kickoff_at DESC
        LIMIT $5`,
      [provider, competitionId, fromIso, beforeIso, limit],
    );
    return rows.map((r) => ({
      externalId: r.external_id,
      fixtureId: r.fixture_id,
      kickoffAt: r.kickoff_at.toISOString(),
    }));
  }

  /**
   * Records that the provider was asked for this fixture's detail. Not a change
   * to the match, so it is not counted as one and touches nothing else.
   */
  /**
   * An answer carried this fixture's team statistics (T-1782): the time the
   * match page's "Stats updated" reads. Only such an answer moves it, so a
   * provider that stops sending them leaves the line to say "may be behind".
   */
  async markStatisticsAnswered(fixtureId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO fixture_stat_check (fixture_id) VALUES ($1)
       ON CONFLICT (fixture_id) DO UPDATE SET checked_at = now()`,
      [fixtureId],
    );
  }

  /** The same for its players' statistics (T-2094): an answer can carry one list without the other. */
  async markPlayerStatisticsAnswered(fixtureId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO fixture_player_stat_check (fixture_id) VALUES ($1)
       ON CONFLICT (fixture_id) DO UPDATE SET checked_at = now()`,
      [fixtureId],
    );
  }

  async markDetailFetched(provider: Provider, fixtureId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO fixture_detail_fetch (fixture_id, provider) VALUES ($1, $2)
       ON CONFLICT (fixture_id) DO UPDATE
         SET provider = EXCLUDED.provider, fetched_at = now()`,
      [fixtureId, provider],
    );
  }

  /**
   * The matches of these competitions held `live` or `suspended` whose kick-off is
   * before `beforeIso` (the live window's start), and the suspended ones whose
   * kick-off (moved to their restart) is in the window or at most
   * `RESTART_LEAD_MINUTES` ahead, with the live job's asks
   * about them (T-2022, D-491; `internal/in-play-follow.ts`). At most `limit`
   * rows, the longest-unasked first.
   */
  async inPlayBeyondWindow(
    provider: Provider,
    competitionIds: readonly string[],
    beforeIso: string,
    limit: number,
    /** The latest moved kick-off a suspended match is read for: now + `RESTART_LEAD_MINUTES`. */
    restartUntilIso: string,
    /** The job's clock, for "back in play" (`RESUMED_WITHIN_MINUTES`). */
    nowIso: string,
  ): Promise<FollowedFixture[]> {
    if (competitionIds.length === 0) return [];
    const { rows } = await this.pool.query<{
      fixture_id: string;
      external_id: string;
      competition_id: string;
      status: string;
      kickoff_at: Date;
      first_asked_at: Date | null;
      asked_at: Date | null;
      answered_at: Date | null;
      answered_status: string | null;
      answered_by: string | null;
    }>(
      `SELECT f.id AS fixture_id, pm.external_id, s.competition_id, f.status, f.kickoff_at,
              a.first_asked_at, a.asked_at, a.answered_at, a.answered_status, a.answered_by
         FROM fixture f
         JOIN season s ON s.id = f.season_id
         JOIN provider_mapping pm
           ON pm.internal_id = f.id AND pm.entity_type = 'fixture' AND pm.provider = $1
         LEFT JOIN fixture_in_play_ask a ON a.fixture_id = f.id
        WHERE s.competition_id = ANY($2::uuid[]) AND f.status IN ('live', 'suspended')
          AND (f.kickoff_at < $3
               OR (f.status = 'suspended'
                   AND f.kickoff_at <= $5))
        -- Back in play (the list carried it live in the last 10 minutes) and
        -- restarts (suspended, kick-off within the window or its lead) first,
        -- so a match asked every minute is never starved by the limit; then
        -- the longest-unasked (review rev-2026-12-06, T-2022).
        ORDER BY (a.answered_by = 'list' AND a.answered_status = 'live'
                  AND a.answered_at > $6::timestamptz - interval '10 minutes'
                  OR f.status = 'suspended' AND f.kickoff_at >= $3) DESC NULLS LAST,
                 a.asked_at ASC NULLS FIRST, f.kickoff_at
        LIMIT $4`,
      [provider, [...competitionIds], beforeIso, limit, restartUntilIso, nowIso],
    );
    const iso = (d: Date | null) => d?.toISOString() ?? null;
    return rows.map((r) => ({
      fixtureId: r.fixture_id,
      externalId: r.external_id,
      competitionId: r.competition_id,
      status: r.status,
      kickoffAt: r.kickoff_at.toISOString(),
      firstAskedAt: iso(r.first_asked_at),
      askedAt: iso(r.asked_at),
      answeredAt: iso(r.answered_at),
      answeredStatus: r.answered_status,
      answeredBy: r.answered_by,
    }));
  }

  /**
   * Records an ask about a match held in play past the window (T-2022,
   * D-491), at `atIso`, and the answer if one came: our status from it and
   * which ask gave it. The live list carrying it in play (`live` by `list`)
   * starts the back-off again, so a second stop is asked about every fifteen
   * minutes from its start.
   */
  async noteInPlayAsk(
    provider: Provider,
    fixtureId: string,
    atIso: string,
    answer: { status: string; by: 'list' | 'fixture' } | null,
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO fixture_in_play_ask AS a
              (fixture_id, provider, first_asked_at, asked_at, asks,
               answered_at, answered_status, answered_by)
       VALUES ($1, $2, $3, $3, 1, CASE WHEN $4::text IS NULL THEN NULL ELSE $3::timestamptz END,
               $4, $5)
       ON CONFLICT (fixture_id) DO UPDATE SET
         provider = EXCLUDED.provider,
         first_asked_at = CASE WHEN $4 = 'live' AND $5 = 'list' THEN $3::timestamptz
                               ELSE LEAST(a.first_asked_at, $3::timestamptz) END,
         asks = CASE WHEN $4 = 'live' AND $5 = 'list' THEN 1 ELSE a.asks + 1 END,
         asked_at = GREATEST(a.asked_at, $3::timestamptz),
         answered_at = COALESCE(EXCLUDED.answered_at, a.answered_at),
         answered_status = COALESCE(EXCLUDED.answered_status, a.answered_status),
         answered_by = COALESCE(EXCLUDED.answered_by, a.answered_by)`,
      [fixtureId, provider, atIso, answer?.status ?? null, answer?.by ?? null],
    );
  }

  private async resolveId(
    provider: Provider,
    entityType: EntityType,
    externalId: string | null,
    payload: unknown = null,
  ): Promise<string | null> {
    const ref = await this.resolveRef(provider, entityType, externalId, payload);
    return ref === IGNORED ? null : ref;
  }

  /**
   * As `resolveId`, but tells an id a reviewer has set aside as not ours to
   * model (`unresolved_entity.status = 'ignored'`, T-1338) apart from one
   * still waiting for review: the first is out of coverage and skipped
   * quietly, the second is a gap the run reports.
   */
  private async resolveRef(
    provider: Provider,
    entityType: EntityType,
    externalId: string | null,
    payload: unknown = null,
  ): Promise<string | null | typeof IGNORED> {
    if (externalId === null || externalId === '') return null;
    // The review queue keeps what a reviewer needs to identify the entity; an
    // image address is not that, and stays out of it.
    const outcome = await this.resolver.resolve(
      { provider, entityType, externalId },
      withoutImage(payload),
    );
    if (outcome.kind === 'ignored') return IGNORED;
    if (outcome.kind !== 'resolved') return null;
    const internalId = (outcome as { internalId: string }).internalId;
    await this.noteImage(provider, entityType, internalId, externalId, payload);
    return internalId;
  }

  /**
   * A player's place on one side (T-2189, D-533): the editor's rule for the
   * id on that side if there is one -- a person, or `DROPPED` -- and
   * otherwise `resolveRef` as before. A ruled id is never resolved, so it
   * neither adopts nor queues anyone.
   */
  private async resolvePlace(
    provider: Provider,
    rules: SideOverrides | undefined,
    player: { externalId: string } | null | undefined,
    resolved: Resolved,
  ): Promise<string | null | typeof IGNORED | typeof DROPPED> {
    const override: Override | null = applyOverride(rules, player?.externalId);
    if (override !== null) return override.kind === 'drop' ? DROPPED : override.personId;
    const id = player?.externalId;
    if (id !== undefined && resolved.has(id)) return resolved.get(id) ?? null;
    // Only an id whose rule was released between the look-ahead and the lock,
    // or one read on the other side of an answer filed the wrong way round.
    return this.resolveRef(provider, 'person', id ?? null, player ?? null);
  }

  /**
   * The persons a line-up, incidents or statistics answer names, resolved
   * before the write's transaction (rev-2026-12-20-10), as `saveFixture`
   * does: the resolver and the image notes take their own connections, so
   * resolving inside would hold two of the jobs pool's for the write. An id
   * the fixture's rules name on its side is not resolved (it neither adopts
   * nor queues anyone, D-533); the rules are read again under the lock, and
   * an id a rule released meanwhile is resolved there. `sides` are the sides
   * whose rules may name the ref: an id is left unresolved only when every
   * one of them rules it (an own goal's scorer may be read on either side,
   * T-2192). Ids read on a side the look-ahead did not expect -- an answer
   * filed under the wrong teams, put back round under the lock -- are
   * resolved there too.
   */
  private async resolveAhead(
    provider: Provider,
    fixtureId: string,
    refs: readonly {
      sides: readonly Side[];
      ref: { externalId: string; name: string } | null | undefined;
      placeholderSkipped: boolean;
    }[],
  ): Promise<Resolved> {
    const resolved = new Map<string, string | null | typeof IGNORED>();
    if (refs.length === 0) return resolved;
    const overrides = await this.lineupOverrides(provider, fixtureId);
    for (const { sides, ref, placeholderSkipped } of refs) {
      const id = ref?.externalId;
      if (ref === null || ref === undefined || id === undefined || id === '') continue;
      if (resolved.has(id)) continue;
      if (
        sides.length > 0 &&
        sides.every((side) => applyOverride(overrides.get(side), id) !== null)
      )
        continue;
      if (placeholderSkipped && isPlaceholderPersonName(ref.name)) continue;
      resolved.set(id, await this.resolveRef(provider, 'person', id, ref));
    }
    return resolved;
  }

  /**
   * Runs a line-up, incidents or player-statistics write of one fixture in a
   * transaction holding the fixture's `lineup_write` advisory lock (T-2189,
   * D-533), which `lineup-fix.mjs` holds while it sets or releases a rule
   * and moves rows. The rules are read inside, after the lock: a correction
   * is either wholly before the write, and read by it, or wholly after it.
   */
  private async inLineupLock<T>(fixtureId: string, work: (db: Db) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtext('lineup_write'), hashtext($1::text))`,
        [fixtureId],
      );
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * The sides on which a rule was applied, once each (T-2189): a release
   * hands those sides back (`lineup-fix.mjs --release`).
   */
  private async noteApplied(
    db: Db,
    participantId: string | null,
    ruleIds: ReadonlySet<string>,
  ): Promise<void> {
    if (participantId === null || ruleIds.size === 0) return;
    await db.query(
      `INSERT INTO lineup_override_applied (override_id, participant_id)
       SELECT unnest($1::uuid[]), $2::uuid
       ON CONFLICT DO NOTHING`,
      [[...ruleIds], participantId],
    );
  }

  /**
   * The side whose rules name an own goal's scorer (T-2192): the filed side
   * when no rule of either side names the id (both read it by the mapping),
   * else as `ownGoalRuleSide` decides from the stored line-ups. Each side's
   * reading of the id is its rule's person (nobody, for a `drop`), else the
   * person resolved before the lock; a reading is found when that side's
   * line-up holds it.
   */
  private async ownGoalSide(
    db: Db,
    overrides: FixtureOverrides,
    participants: ReadonlyMap<Side, string | null>,
    filed: Side,
    player: { externalId: string } | null | undefined,
    resolved: Resolved,
  ): Promise<Side> {
    const id = player?.externalId;
    const other = otherSide(filed);
    const onFiled = applyOverride(overrides.get(filed), id);
    const onOther = applyOverride(overrides.get(other), id);
    if (onFiled === null && onOther === null) return filed;
    const listedOn = async (side: Side, ruled: Override | null): Promise<boolean> => {
      const participantId = participants.get(side) ?? null;
      const mapped = id === undefined ? undefined : resolved.get(id);
      const personId =
        ruled === null
          ? typeof mapped === 'string'
            ? mapped
            : null
          : ruled.kind === 'person'
            ? ruled.personId
            : null;
      if (participantId === null || personId === null) return false;
      const { rowCount } = await db.query(
        `SELECT 1 FROM lineup WHERE participant_id = $1 AND person_id = $2`,
        [participantId, personId],
      );
      return (rowCount ?? 0) > 0;
    };
    return ownGoalRuleSide(filed, {
      filed: await listedOn(filed, onFiled),
      other: await listedOn(other, onOther),
    });
  }

  /**
   * The editors' active line-up rules for a fixture's two sides (T-2189,
   * D-533): each side's match rules, then the club-season rules of its club
   * in the fixture's season; a match rule wins (`fixtureOverrides`). A
   * rule's person is read through a merge (D-446). Read once per write.
   */
  async lineupOverrides(
    provider: Provider,
    fixtureId: string,
    db: Db = this.pool,
  ): Promise<FixtureOverrides> {
    const { rows } = await db.query<{
      id: string;
      side: Side;
      scope: OverrideRow['scope'];
      kind: OverrideRow['kind'];
      external_id: string | null;
      person_id: string | null;
      role: OverrideRow['role'];
      shirt_number: number | null;
      position: OverrideRow['position'];
    }>(
      `SELECT o.id, p.side, 'match' AS scope, o.kind, o.external_id,
              COALESCE(person_merged_into(o.person_id), o.person_id) AS person_id,
              o.role, o.shirt_number, o.position
         FROM fixture_participant p
         JOIN lineup_override o ON o.participant_id = p.id
        WHERE p.fixture_id = $1 AND o.provider = $2 AND o.released_at IS NULL
       UNION ALL
       SELECT o.id, p.side, 'club' AS scope, o.kind, o.external_id,
              COALESCE(person_merged_into(o.person_id), o.person_id) AS person_id,
              o.role, o.shirt_number, o.position
         FROM fixture_participant p
         JOIN fixture f ON f.id = p.fixture_id
         JOIN lineup_override o ON o.team_id = p.team_id AND o.season_id = f.season_id
        WHERE p.fixture_id = $1 AND o.provider = $2 AND o.released_at IS NULL`,
      [fixtureId, provider],
    );
    return fixtureOverrides(
      rows.map((r) => ({
        id: r.id,
        side: r.side,
        scope: r.scope,
        kind: r.kind,
        externalId: r.external_id,
        personId: r.person_id,
        role: r.role,
        shirtNumber: r.shirt_number,
        position: r.position,
      })),
    );
  }

  /**
   * The team a provider id names, or `null` if nobody has identified it. Used
   * by the standings check, which has to compare like with like: a provider's
   * spelling of a club is not a key (rule 1).
   */
  resolveTeam(
    provider: Provider,
    ref: { externalId: string; name: string },
    competitionId: string | null = null,
  ): Promise<string | null> {
    return this.resolveId(provider, 'team', ref.externalId, sighting(ref, competitionId));
  }

  /** The fixture's internal id if it is known, or `null`. */
  async findFixture(provider: Provider, externalId: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ internal_id: string }>(
      `SELECT internal_id FROM provider_mapping
        WHERE provider = $1 AND entity_type = 'fixture' AND external_id = $2`,
      [provider, externalId],
    );
    return rows[0]?.internal_id ?? null;
  }

  /**
   * Tells the open live pages that the live list answered about these
   * matches without changing them (T-1394, D-209): one `fixture_change`
   * notification each, as the row triggers of migration 1758700000000 raise,
   * so every stream re-sends its snapshot with the new `live_answered_at`.
   * Called once the run is recorded, so the snapshot reads this run. Only
   * for matches whose clock stands still (half-time, added time, a break, a
   * suspension): in play the minute moves and the row's own trigger speaks.
   */
  async noteLiveAnswered(fixtureIds: readonly string[]): Promise<void> {
    if (fixtureIds.length === 0) return;
    await this.pool.query(
      `SELECT pg_notify('fixture_change', json_build_object(
                'fixture_id', id,
                'table', 'live_answer',
                'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))::text)
         FROM unnest($1::uuid[]) AS id`,
      [[...new Set(fixtureIds)]],
    );
  }

  /**
   * Records that a season's fixture list was answered (T-1371, D-189): the
   * window asked for, or the whole season. One row write per season and
   * provider per run, never one per match: the match page's "last checked".
   */
  async notePolled(
    provider: Provider,
    seasonId: string,
    asked: { from: string; to: string; wholeSeason?: boolean | undefined },
  ): Promise<void> {
    if (asked.wholeSeason === true) {
      await this.pool.query(
        `INSERT INTO season_fixture_poll (season_id, provider, season_polled_at)
         VALUES ($1, $2, now())
         ON CONFLICT (season_id, provider) DO UPDATE SET season_polled_at = now()`,
        [seasonId, provider],
      );
      return;
    }
    await this.pool.query(
      `INSERT INTO season_fixture_poll
         (season_id, provider, window_from, window_to, window_polled_at)
       VALUES ($1, $2, $3::date, $4::date, now())
       ON CONFLICT (season_id, provider) DO UPDATE
         SET window_from = EXCLUDED.window_from, window_to = EXCLUDED.window_to,
             window_polled_at = now()`,
      [seasonId, provider, asked.from, asked.to],
    );
  }

  /**
   * Writes one fixture and everything the fixture list carries: the two
   * participants and every score the provider supplied. Creates the fixture the
   * first time, updates only what changed afterwards.
   */
  async saveFixture(
    provider: Provider,
    target: PollTarget,
    fixture: NormalisedFixture & Pick<NormalisedLiveFixture, 'halfTimeBreak'>,
    job: string,
  ): Promise<WriteResult> {
    const unresolved: string[] = [];
    const home = await this.resolveRef(
      provider,
      'team',
      fixture.home.externalId,
      sighting(fixture.home, target.competitionId),
    );
    const away = await this.resolveRef(
      provider,
      'team',
      fixture.away.externalId,
      sighting(fixture.away, target.competitionId),
    );
    // A side a reviewer has set aside -- a youth, women's or club side in a
    // competition followed for its senior men's national teams (T-1338) -- is
    // out of coverage: the match is not ours to hold, so it is skipped and is
    // no gap to report, whatever the other side is.
    if (home === IGNORED || away === IGNORED) return NOTHING;
    const homeId = home;
    const awayId = away;
    if (homeId === null) unresolved.push(`team:${fixture.home.externalId}`);
    if (awayId === null) unresolved.push(`team:${fixture.away.externalId}`);
    if (homeId === null || awayId === null) return { changed: 0, unresolved };
    // The fixture list names the competition it was asked for; its logo is
    // that competition's, and its flag that of the competition's country.
    if (fixture.competition.externalId === target.competitionExternalId) {
      await this.noteImage(
        provider,
        'competition',
        target.competitionId,
        fixture.competition.externalId,
        fixture.competition,
      );
      await this.noteCountryFlag(provider, target.competitionId, fixture.competition);
    }

    const venueId = await this.resolveId(
      provider,
      'venue',
      fixture.venue?.externalId ?? null,
      fixture.venue,
    );
    // The ground (T-1983, D-471): an answer that names none keeps the stored
    // one -- a list that leaves the venue out does not move the match. An
    // answer that names one replaces it: a ground we hold by its id is
    // written (the provider may correct a venue), and one we cannot identify
    // -- queued for review, set aside, or a name without an id -- leaves no
    // ground until a reviewer links it, because nothing says it is the stored
    // one (a name is not a key) and the stored one may be what was corrected.
    // A ground an editor set (T-1986, D-472: `venue_source = 'editor'`) is
    // never moved by an answer, whatever it names, until it is released; the
    // statement's guard says so beside `$10`. `is_neutral_venue` has no
    // writer here but the insert's false.
    const venueNamed = fixture.venue !== null;
    // The referee is plain name text (T-1438, D-229): never resolved to a
    // person, never a key. An answer that names nobody keeps the stored name
    // (an appointment is not withdrawn by a list that leaves it out).
    const refereeName = fixture.referee?.name.trim() || null;
    // The edition the provider says this match belongs to, not the one the poll
    // started from: a fixture list can straddle two seasons, and the label is
    // unique per competition by constraint.
    const seasonId = await this.seasonId(target, fixture.season.label);
    if (seasonId === null) {
      unresolved.push(`season:${target.competitionExternalId}/${fixture.season.label}`);
      return { changed: 0, unresolved };
    }
    // A stage an administrator linked by hand (T-2008, D-480: `stage_source =
    // 'editor'`, `catalog.mjs --link-stage`) is never moved by an answer until
    // it is released; the update's guard says so beside `$2`.
    const stageId = await this.stageId(seasonId, fixture.stage?.name ?? null, fixture.round);
    // A suspended match keeps the minute it stopped at (T-2022, D-491).
    const minute =
      fixture.status === 'live' || fixture.status === 'suspended' ? fixture.minute : null;
    // The half-time interval (T-1551): what the live list says while the
    // match is live; a list that does not say keeps the stored answer
    // (`null`), and a match that is not live is at no interval.
    const atHalfTime = fixture.status === 'live' ? (fixture.halfTimeBreak ?? null) : false;

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      let fixtureId = await this.findFixture(provider, fixture.externalId);
      const created = fixtureId === null;
      let changed = 0;
      /** Whether this answer leaves the stored in-play state alone (T-2018). */
      let hold = false;

      if (fixtureId === null) {
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO fixture
             (season_id, stage_id, round, kickoff_at, status, minute, venue_id,
              is_neutral_venue, referee_name, at_half_time)
           VALUES ($1, $2, $3, $4, $5, $6, $7, false, $8, COALESCE($9::boolean, false))
           RETURNING id`,
          [
            seasonId,
            stageId,
            fixture.round,
            fixture.kickoffAt,
            fixture.status,
            minute,
            venueId,
            refereeName,
            atHalfTime,
          ],
        );
        fixtureId = rows[0]?.id ?? null;
        if (fixtureId === null) throw new Error('insert into fixture returned no id');
        changed += 1;
      } else {
        // Inside the live job's window, another job's older answer never
        // moves the match's state backwards (T-2018, D-486). Every write of a
        // fixture holds the match's advisory lock to its commit, so a live
        // tick's write lands either before this read or after this write,
        // never between. An advisory lock, not `FOR UPDATE`: a row lock marks
        // the row (`xmax`) even when nothing is written, and a replay must
        // leave the rows as they are.
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtext('fixture_write'), hashtext($1::text))`,
          [fixtureId],
        );
        const { rows: storedRows } = await client.query<{
          status: string;
          status_source: string;
          in_window: boolean;
        }>(
          `SELECT status, status_source,
                  kickoff_at >= now() - make_interval(mins => $2::int) AS in_window
             FROM fixture WHERE id = $1`,
          [fixtureId, IN_PLAY_WINDOW_MINUTES],
        );
        const stored = storedRows[0];
        // A status an administrator set by hand (T-2188, D-532: `status_source
        // = 'editor'`, `catalog.mjs --set-status`) holds the in-play state and
        // the scores as the live job's window does, until it is released; a
        // kick-off set by hand (`kickoff_source = 'editor'`) is kept by the
        // update's guard beside `$4`.
        hold =
          stored !== undefined &&
          (stored.status_source === 'editor' ||
            holdsInPlayState(job, stored.status, fixture.status, stored.in_window));
        const { rowCount } = await client.query(
          `UPDATE fixture
              SET stage_id = CASE WHEN stage_source = 'editor' THEN stage_id ELSE $2::uuid END,
                  round = $3,
                  kickoff_at = CASE WHEN kickoff_source = 'editor' THEN kickoff_at
                                    ELSE $4::timestamptz END,
                  status = CASE WHEN $11::boolean THEN status ELSE $5 END,
                  minute = CASE WHEN $11::boolean THEN minute ELSE $6::smallint END,
                  venue_id = CASE WHEN $10::boolean AND venue_source <> 'editor'
                                  THEN $7::uuid ELSE venue_id END,
                  referee_name = COALESCE($8, referee_name),
                  at_half_time = CASE WHEN $11::boolean THEN at_half_time
                                      ELSE COALESCE($9::boolean, at_half_time) END
            WHERE id = $1
              AND (stage_id, round, kickoff_at, status, minute, venue_id, referee_name,
                   at_half_time)
                  IS DISTINCT FROM (CASE WHEN stage_source = 'editor' THEN stage_id ELSE $2::uuid END,
                                    $3,
                                    CASE WHEN kickoff_source = 'editor' THEN kickoff_at
                                         ELSE $4::timestamptz END,
                                    CASE WHEN $11::boolean THEN status ELSE $5 END,
                                    CASE WHEN $11::boolean THEN minute ELSE $6::smallint END,
                                    CASE WHEN $10::boolean AND venue_source <> 'editor'
                                         THEN $7::uuid ELSE venue_id END,
                                    COALESCE($8, referee_name),
                                    CASE WHEN $11::boolean THEN at_half_time
                                         ELSE COALESCE($9::boolean, at_half_time) END)`,
          [
            fixtureId,
            stageId,
            fixture.round,
            fixture.kickoffAt,
            fixture.status,
            minute,
            venueId,
            refereeName,
            atHalfTime,
            venueNamed,
            hold,
          ],
        );
        changed += rowCount ?? 0;
      }

      const turned = await this.turnRound(client, fixtureId, homeId, awayId);
      if (turned === 'held') {
        await client.query('ROLLBACK');
        return {
          changed: 0,
          unresolved,
          refused: swapHeldNote(fixture.externalId),
        };
      }
      changed += turned;
      changed += await this.upsertParticipant(client, fixtureId, homeId, 'home');
      changed += await this.upsertParticipant(client, fixtureId, awayId, 'away');
      // The scores are the live job's too while the state is held (T-2018).
      if (!hold) changed += await this.upsertScores(client, fixtureId, fixture);

      await client.query('COMMIT');

      if (created) {
        await this.resolver.link(
          { provider, entityType: 'fixture', externalId: fixture.externalId },
          fixtureId,
          `ingest:${job}`,
          `created from ${provider} ${fixture.home.name} v ${fixture.away.name}`,
        );
      }
      return { changed, unresolved, seasonId, fixtureId };
    } catch (error: unknown) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * A match the provider has turned round (T-1410): the team we hold at home
   * now plays away and the other way about. Writing one side at a time would
   * put the same team on both sides for a moment, which
   * `fixture_participant_team_once` refuses -- and that refusal once failed a
   * whole daily schedule sweep (provider fixture 1552933, 2026-10-14).
   *
   * Nothing hangs off the two rows yet (the usual case: a match months away),
   * so they are removed and the upserts that follow write the new sides. Once
   * anything reads the old orientation -- a forecast's home probability, a
   * member's predicted score, a line-up, an incident -- turning it round is a
   * decision about stored history, not ingestion, so the match is held as it
   * is and named in the run's partial reason. An `unavailable` forecast carries
   * no numbers, so it reads no side and does not hold the match (T-1412: every
   * match in a league without a model division has one, and holding them also
   * held their kick-off changes). Returns the rows removed, or `'held'`.
   */
  private async turnRound(
    client: PoolClient,
    fixtureId: string,
    homeId: string,
    awayId: string,
  ): Promise<number | 'held'> {
    const { rows } = await client.query<{ side: Side; team_id: string }>(
      `SELECT side, team_id FROM fixture_participant WHERE fixture_id = $1`,
      [fixtureId],
    );
    const held = new Map(rows.map((row) => [row.side, row.team_id]));
    if (held.get('home') !== awayId || held.get('away') !== homeId) return 0;
    const { rows: hanging } = await client.query<{ hanging: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM forecast WHERE fixture_id = $1 AND status <> 'unavailable')
           OR EXISTS (SELECT 1 FROM user_prediction WHERE fixture_id = $1)
           OR EXISTS (SELECT 1 FROM founder_analysis WHERE fixture_id = $1)
           OR EXISTS (SELECT 1 FROM community_analysis WHERE fixture_id = $1)
           OR EXISTS (SELECT 1 FROM match_summary WHERE fixture_id = $1)
           OR EXISTS (
                SELECT 1 FROM fixture_participant p
                 WHERE p.fixture_id = $1
                   AND (EXISTS (SELECT 1 FROM incident WHERE participant_id = p.id)
                     OR EXISTS (SELECT 1 FROM lineup WHERE participant_id = p.id)
                     OR EXISTS (SELECT 1 FROM fixture_stat WHERE participant_id = p.id)
                     OR EXISTS (SELECT 1 FROM fixture_player_stat WHERE participant_id = p.id)
                     OR EXISTS (SELECT 1 FROM fixture_absence WHERE participant_id = p.id)
                     OR EXISTS (SELECT 1 FROM power_index WHERE participant_id = p.id)
                     OR EXISTS (SELECT 1 FROM lineup_override WHERE participant_id = p.id)
                     OR EXISTS (SELECT 1 FROM panel_post WHERE link_participant_id = p.id)))
           AS hanging`,
      [fixtureId],
    );
    if (hanging[0]?.hanging === true) return 'held';
    const { rowCount } = await client.query(
      `DELETE FROM fixture_participant WHERE fixture_id = $1`,
      [fixtureId],
    );
    return rowCount ?? 0;
  }

  private async upsertParticipant(
    client: PoolClient,
    fixtureId: string,
    teamId: string,
    side: Side,
  ): Promise<number> {
    const { rowCount } = await client.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side)
       SELECT $1::uuid, $2::uuid, $3::text
        WHERE NOT EXISTS (
                SELECT 1 FROM fixture_participant
                 WHERE fixture_id = $1::uuid AND side = $3::text AND team_id = $2::uuid)
       ON CONFLICT (fixture_id, side) DO UPDATE SET team_id = EXCLUDED.team_id
        WHERE fixture_participant.team_id IS DISTINCT FROM EXCLUDED.team_id`,
      [fixtureId, teamId, side],
    );
    return rowCount ?? 0;
  }

  private async upsertScores(
    client: PoolClient,
    fixtureId: string,
    fixture: NormalisedFixture,
  ): Promise<number> {
    const kinds: [string, { home: number; away: number } | null][] = [
      ['current', fixture.scores.current],
      ['half_time', fixture.scores.halfTime],
      ['full_time', fixture.scores.fullTime],
      ['extra_time', fixture.scores.extraTime],
      ['penalties', fixture.scores.penalties],
      ['aggregate', fixture.scores.aggregate],
    ];
    let changed = 0;
    for (const [kind, score] of kinds) {
      if (score === null) continue;
      const { rowCount } = await client.query(
        `INSERT INTO fixture_score (fixture_id, kind, home, away)
         SELECT $1::uuid, $2::text, $3::smallint, $4::smallint
          WHERE NOT EXISTS (
                  SELECT 1 FROM fixture_score
                   WHERE fixture_id = $1::uuid AND kind = $2::text
                     AND (home, away) IS NOT DISTINCT FROM ($3::smallint, $4::smallint))
         ON CONFLICT (fixture_id, kind) DO UPDATE SET home = EXCLUDED.home, away = EXCLUDED.away
          WHERE (fixture_score.home, fixture_score.away)
                IS DISTINCT FROM (EXCLUDED.home, EXCLUDED.away)`,
        [fixtureId, kind, score.home, score.away],
      );
      changed += rowCount ?? 0;
    }
    return changed;
  }

  /**
   * The competition's season with that label, or `null`. Seasons are never
   * created here. A season an administrator renamed (T-2188, D-532:
   * `catalog.mjs --set-season-label`, "2026/27" shown as "2026") keeps the
   * providers' label in `provider_label`, and is found by either; our own
   * label first, and the two are unique per competition.
   */
  async seasonId(target: PollTarget, label: string): Promise<string | null> {
    if (label === target.seasonLabel) return target.seasonId;
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT id FROM season
        WHERE competition_id = $1 AND (label = $2 OR provider_label = $2)
        ORDER BY (label = $2) DESC
        LIMIT 1`,
      [target.competitionId, label],
    );
    return rows[0]?.id ?? null;
  }

  /**
   * Writes `fixture.group_name` from the provider's group tables (T-1333):
   * `members` is each team of a group, one group per team (`groupMembers`).
   * A fixture of the season's group stages takes the group both its teams are
   * in. Only fixtures whose two teams are both in the tables are touched: one
   * whose teams are in different groups is set to no group, and one with a
   * team the tables do not name is left as it is -- a group is never guessed.
   * One exception (T-1663, D-316): a team the tables do not name -- the
   * provider has listed another club under its place -- is in the group every
   * one of its group-stage opponents is in, when it has met at least two and
   * all of them are named in one group.
   * A fixture of a stage that is not a group stage (a final between two teams
   * of one group, a play-off) is never given one. Returns the rows changed.
   *
   * `stageId` is the stage the tables are for when the provider names one
   * (T-1399): Argentina's Apertura and Clausura each have a group A, and a
   * team's Apertura zone says nothing of its Clausura matches. Null reads
   * the tables across every group stage of the season, as before.
   */
  async assignGroups(
    seasonId: string,
    members: readonly { teamId: string; group: string }[],
    stageId: string | null = null,
  ): Promise<number> {
    if (members.length === 0) return 0;
    const { rowCount } = await this.pool.query(
      `WITH member (team_id, name) AS (
         SELECT * FROM unnest($2::uuid[], $3::text[])
       ),
       met AS (
         SELECT p.team_id, o.team_id AS opponent
           FROM fixture f
           JOIN stage st ON st.id = f.stage_id AND st.kind = 'group'
           JOIN fixture_participant p ON p.fixture_id = f.id
           JOIN fixture_participant o ON o.fixture_id = f.id AND o.side <> p.side
          WHERE f.season_id = $1 AND ($4::uuid IS NULL OR f.stage_id = $4::uuid)
       ),
       inferred AS (
         SELECT met.team_id, min(m.name) AS name
           FROM met
           LEFT JOIN member m ON m.team_id = met.opponent
          WHERE met.team_id NOT IN (SELECT team_id FROM member)
          GROUP BY met.team_id
         HAVING count(DISTINCT met.opponent) >= 2
            AND count(m.name) = count(*)
            AND count(DISTINCT m.name) = 1
       ),
       known AS (
         SELECT team_id, name FROM member
         UNION ALL
         SELECT team_id, name FROM inferred
       ),
       wanted AS (
         SELECT f.id, CASE WHEN mh.name = ma.name THEN mh.name END AS name
           FROM fixture f
           JOIN stage st ON st.id = f.stage_id AND st.kind = 'group'
           JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
           JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
           JOIN known mh ON mh.team_id = h.team_id
           JOIN known ma ON ma.team_id = a.team_id
          WHERE f.season_id = $1 AND ($4::uuid IS NULL OR f.stage_id = $4::uuid)
       )
       UPDATE fixture f
          SET group_name = wanted.name
         FROM wanted
        WHERE f.id = wanted.id AND f.group_name IS DISTINCT FROM wanted.name`,
      [seasonId, members.map((m) => m.teamId), members.map((m) => m.group), stageId],
    );
    return rowCount ?? 0;
  }

  /**
   * Writes `season_conference` from the provider's conference tables (T-1667,
   * D-319): `members` is each club of a conference, one conference per club
   * (`groupMembers`). The season's rows become exactly these -- a club no
   * longer listed is removed, a club that moved is updated -- in one
   * statement. An empty list writes nothing: a run that read no conferences
   * says nothing about them. Returns the rows changed.
   */
  async saveConferences(
    seasonId: string,
    members: readonly { teamId: string; conference: string }[],
  ): Promise<number> {
    if (members.length === 0) return 0;
    const { rows } = await this.pool.query<{ changed: string }>(
      `WITH member (team_id, name) AS (
         SELECT * FROM unnest($2::uuid[], $3::text[])
       ),
       gone AS (
         DELETE FROM season_conference s
          WHERE s.season_id = $1 AND s.team_id NOT IN (SELECT team_id FROM member)
         RETURNING 1
       ),
       put AS (
         INSERT INTO season_conference (season_id, team_id, name)
         SELECT $1, team_id, name FROM member
         ON CONFLICT (season_id, team_id) DO UPDATE
            SET name = EXCLUDED.name, updated_at = now()
          WHERE season_conference.name IS DISTINCT FROM EXCLUDED.name
         RETURNING 1
       )
       SELECT (SELECT count(*) FROM gone) + (SELECT count(*) FROM put) AS changed`,
      [seasonId, members.map((m) => m.teamId), members.map((m) => m.conference)],
    );
    return Number(rows[0]?.changed ?? 0);
  }

  /** The season's stage with that name, or `null`. Stages are never created here. */
  /**
   * The season's stage a fixture belongs to: by the stage name the adapter
   * read, or, when it read none, by the round the way `catalog --add-stage`
   * stamps it ("League A" owns "League A" and "League A - 3"). Without the
   * second rule every poll took back the stage an operator gave a round whose
   * words the adapter cannot classify, the Nations League's "League A - 1"
   * among them (T-1340).
   */
  async stageId(
    seasonId: string,
    name: string | null,
    round: string | null = null,
  ): Promise<string | null> {
    if (name !== null) {
      // The named stage, unless an operator has split a round of it into a
      // stage of its own (T-1399, D-214): Argentina's "Apertura - Round of
      // 16" is read as stage "Apertura", and the stage "Apertura - Round of
      // 16" (`catalog --add-stage`) keeps it out of the zones' tables. Only a
      // stage named "<name> - ..." can outrank the name.
      const { rows } = await this.pool.query<{ id: string }>(
        `SELECT id FROM stage
          WHERE season_id = $1
            AND (name = $2
                 OR ($3::text IS NOT NULL
                     AND left(name, length($2) + 3) = $2 || ' - '
                     AND ($3 = name OR left($3, length(name) + 3) = name || ' - ')))
          ORDER BY length(name) DESC
          LIMIT 1`,
        [seasonId, name, round],
      );
      return rows[0]?.id ?? null;
    }
    if (round === null) return null;
    // round-stage-rule: the round rule has two twins that must stay this text
    // (T-2010): `roundStageOf` in packages/db/scripts/catalog.mjs (`--release-stage`)
    // and R9 in .claude/skills/data-audit/invariants.sql;
    // packages/db/src/round-stage-twins.spec.ts pins all three.
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT id FROM stage
        WHERE season_id = $1 AND ($2 = name OR left($2, length(name) + 3) = name || ' - ')
        ORDER BY length(name) DESC
        LIMIT 1`,
      [seasonId, round],
    );
    return rows[0]?.id ?? null;
  }

  /** The periods of a fixture. `sequence` is the order of the kind, not the provider's. */
  async savePeriods(fixtureId: string, periods: NormalisedPeriod[]): Promise<WriteResult> {
    let changed = 0;
    for (const period of periods) {
      const sequence = PERIOD_KINDS.indexOf(period.kind) + 1;
      const { rowCount } = await this.pool.query(
        `INSERT INTO fixture_period (fixture_id, kind, sequence, started_at, ended_at, added_minutes)
         SELECT $1::uuid, $2::text, $3::smallint, $4::timestamptz, $5::timestamptz, $6::smallint
          WHERE NOT EXISTS (
                  SELECT 1 FROM fixture_period
                   WHERE fixture_id = $1::uuid AND kind = $2::text
                     AND (started_at, ended_at, added_minutes)
                         IS NOT DISTINCT FROM ($4::timestamptz, $5::timestamptz, $6::smallint))
         ON CONFLICT (fixture_id, kind) DO UPDATE
            SET started_at = EXCLUDED.started_at,
                ended_at = EXCLUDED.ended_at,
                added_minutes = EXCLUDED.added_minutes
          WHERE (fixture_period.started_at, fixture_period.ended_at, fixture_period.added_minutes)
                IS DISTINCT FROM (EXCLUDED.started_at, EXCLUDED.ended_at, EXCLUDED.added_minutes)`,
        [fixtureId, period.kind, sequence, period.startedAt, period.endedAt, period.addedMinutes],
      );
      changed += rowCount ?? 0;
    }
    return { changed, unresolved: [] };
  }

  private async participantId(
    fixtureId: string,
    side: Side,
    db: Db = this.pool,
  ): Promise<string | null> {
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM fixture_participant WHERE fixture_id = $1 AND side = $2`,
      [fixtureId, side],
    );
    return rows[0]?.id ?? null;
  }

  /**
   * Incidents in provider order. A player we cannot resolve means the incident
   * cannot be shown honestly, so it is skipped and named, not written blank.
   *
   * `sequence` is the incident's place in the provider's list, so the list is
   * the whole truth for the fixture (T-1382): a row at a place this answer did
   * not write -- past the end of a list that shrank, or where the answer now
   * holds an incident we skipped -- is a different, older incident, and is
   * deleted. Left behind, it showed the same substitution twice and hid the
   * goal that had taken its place. An empty answer deletes nothing: a
   * provider's momentary empty list must not wipe a timeline that post-match
   * will not ask for again. A booking or substitution the list repeats is
   * written once (`withoutRepeats`, T-1394).
   */
  async saveIncidents(
    provider: Provider,
    fixtureId: string,
    answer: NormalisedIncident[],
  ): Promise<WriteResult> {
    const resolved = await this.resolveAhead(
      provider,
      fixtureId,
      answer.flatMap((incident) => {
        const filed: Side[] = incident.side === null ? [] : [incident.side];
        return [
          {
            // An own goal's scorer takes his own side's rule, either side (T-2192).
            sides: incident.kind === 'own_goal' && incident.side !== null ? SIDES : filed,
            ref: incident.player,
            placeholderSkipped: false,
          },
          { sides: filed, ref: incident.relatedPlayer, placeholderSkipped: false },
        ];
      }),
    );
    return this.inLineupLock(fixtureId, (db) =>
      this.saveIncidentsLocked(db, provider, fixtureId, answer, resolved),
    );
  }

  private async saveIncidentsLocked(
    db: Db,
    provider: Provider,
    fixtureId: string,
    answer: NormalisedIncident[],
    resolved: Resolved,
  ): Promise<WriteResult> {
    // A repeat is not written, so a copy stored at its place goes (T-1394).
    const incidents = withoutRepeats(answer);
    const unresolved: string[] = [];
    const participants = new Map<Side, string | null>([
      ['home', await this.participantId(fixtureId, 'home', db)],
      ['away', await this.participantId(fixtureId, 'away', db)],
    ]);
    const overrides =
      incidents.length > 0 ? await this.lineupOverrides(provider, fixtureId, db) : null;
    let changed = 0;
    const written: number[] = [];
    const applied = new Map<Side, Set<string>>([
      ['home', new Set()],
      ['away', new Set()],
    ]);

    for (const incident of incidents) {
      // The editor's rules of the incident's own side (T-2189, D-533); an
      // incident with no side takes none. An own goal's scorer takes his own
      // side's, which may be the other one (T-2192, `ownGoalRuleSide`).
      const rules = incident.side === null ? undefined : overrides?.get(incident.side);
      const scorerSide =
        incident.kind === 'own_goal' && incident.side !== null && overrides !== null
          ? await this.ownGoalSide(
              db,
              overrides,
              participants,
              incident.side,
              incident.player,
              resolved,
            )
          : incident.side;
      const playerRules = scorerSide === null ? undefined : overrides?.get(scorerSide);
      if (scorerSide !== null) {
        const ruled = applyOverride(playerRules, incident.player?.externalId);
        if (ruled !== null) applied.get(scorerSide)?.add(ruled.ruleId);
      }
      if (incident.side !== null) {
        const ruled = applyOverride(rules, incident.relatedPlayer?.externalId);
        if (ruled !== null) applied.get(incident.side)?.add(ruled.ruleId);
      }
      const person = await this.resolvePlace(provider, playerRules, incident.player, resolved);
      const related = await this.resolvePlace(provider, rules, incident.relatedPlayer, resolved);
      // A dropped person is nobody on that side: the incident is not written
      // without its person (rule 3), and is named like an unknown one. A VAR
      // review is the exception (T-2192): it needs no person (the contract's
      // `player` is null for one the feed names nobody in), so it is written
      // with none, and reads as the review alone -- its kind, side and
      // decision -- never with the dropped id's person.
      if (person === DROPPED && incident.kind !== 'var') {
        unresolved.push(`person:${incident.player?.externalId ?? 'unnamed'}`);
        continue;
      }
      if (related === DROPPED && incident.kind === 'substitution') {
        unresolved.push(`person:${incident.relatedPlayer?.externalId ?? 'unnamed'}`);
        continue;
      }
      const personId = person === IGNORED || person === DROPPED ? null : person;
      const relatedId = related === IGNORED || related === DROPPED ? null : related;
      // A person a reviewer has set aside (T-1338) is skipped like an unknown
      // one, but is no gap to report.
      if (incident.kind !== 'var' && personId === null) {
        if (person !== IGNORED)
          unresolved.push(`person:${incident.player?.externalId ?? 'unnamed'}`);
        continue;
      }
      if (incident.kind === 'substitution' && relatedId === null) {
        if (related !== IGNORED) {
          unresolved.push(`person:${incident.relatedPlayer?.externalId ?? 'unnamed'}`);
        }
        continue;
      }
      const participantId =
        incident.side === null ? null : (participants.get(incident.side) ?? null);

      // A shoot-out's kick keeps its mark (T-1673, D-322): an answer that
      // repeats the same incident without the mark does not take back the
      // one the feed gave earlier or the migration's reading of the score; a
      // different incident at the place takes the answer's mark.
      const { rowCount } = await db.query(
        `INSERT INTO incident
           (fixture_id, participant_id, person_id, related_person_id, kind, minute,
            added_time, sequence, detail, in_shootout)
         SELECT $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::smallint, $7::smallint,
                $8::smallint, $9::text, $10::boolean
          WHERE NOT EXISTS (
                  SELECT 1 FROM incident
                   WHERE fixture_id = $1::uuid AND sequence = $8::smallint
                     AND (participant_id, person_id, related_person_id, kind, minute,
                          added_time, detail)
                         IS NOT DISTINCT FROM
                         ($2::uuid, $3::uuid, $4::uuid, $5::text, $6::smallint, $7::smallint,
                          $9::text)
                     AND (in_shootout OR NOT $10::boolean))
         ON CONFLICT (fixture_id, sequence) DO UPDATE
            SET participant_id = EXCLUDED.participant_id,
                person_id = EXCLUDED.person_id,
                related_person_id = EXCLUDED.related_person_id,
                kind = EXCLUDED.kind,
                minute = EXCLUDED.minute,
                added_time = EXCLUDED.added_time,
                detail = EXCLUDED.detail,
                in_shootout = EXCLUDED.in_shootout OR (incident.in_shootout AND
                  (incident.participant_id, incident.person_id, incident.related_person_id,
                   incident.kind, incident.minute, incident.added_time, incident.detail)
                  IS NOT DISTINCT FROM
                  (EXCLUDED.participant_id, EXCLUDED.person_id, EXCLUDED.related_person_id,
                   EXCLUDED.kind, EXCLUDED.minute, EXCLUDED.added_time, EXCLUDED.detail))
          WHERE (incident.participant_id, incident.person_id, incident.related_person_id,
                 incident.kind, incident.minute, incident.added_time, incident.detail)
                IS DISTINCT FROM
                (EXCLUDED.participant_id, EXCLUDED.person_id, EXCLUDED.related_person_id,
                 EXCLUDED.kind, EXCLUDED.minute, EXCLUDED.added_time, EXCLUDED.detail)
             OR (EXCLUDED.in_shootout AND NOT incident.in_shootout)`,
        [
          fixtureId,
          participantId,
          personId,
          relatedId,
          incident.kind,
          incident.minute,
          incident.addedTime,
          incident.sequence,
          incident.detail,
          // An answer without the field (an older recording) carries no mark.
          incident.inShootout === true,
        ],
      );
      changed += rowCount ?? 0;
      written.push(incident.sequence);
    }
    for (const [sideOf, ruleIds] of applied) {
      await this.noteApplied(db, participants.get(sideOf) ?? null, ruleIds);
    }
    if (incidents.length > 0) {
      const { rowCount } = await db.query(
        `DELETE FROM incident WHERE fixture_id = $1 AND NOT (sequence = ANY($2::smallint[]))`,
        [fixtureId, written],
      );
      changed += rowCount ?? 0;
    }
    return { changed, unresolved };
  }

  /**
   * A club's colour from the shirts it wore at home (T-1416, D-218):
   * `team_kit_colour`, written as `kits` unless an editor set one, which this
   * never overwrites. Not a change to any match, so not counted as one.
   */
  async refreshTeamColour(teamId: string, db: Db = this.pool): Promise<void> {
    await db.query(
      `UPDATE team t
          SET colour = d.colour,
              colour_source = CASE WHEN d.colour IS NULL THEN NULL ELSE 'kits' END
         FROM (SELECT team_kit_colour($1) AS colour) d
        WHERE t.id = $1
          AND t.colour_source IS DISTINCT FROM 'editor'
          AND t.colour IS DISTINCT FROM d.colour`,
      [teamId],
    );
  }

  /**
   * Both sides of a lineup: the formation and coach on the participant, then
   * the players -- and then each side's players put back on their own side if
   * the answer filed them under the other team (T-1628, `alignSides`).
   */
  async saveLineup(
    provider: Provider,
    fixtureId: string,
    lineup: NormalisedLineup,
  ): Promise<WriteResult> {
    const resolved = await this.resolveAhead(provider, fixtureId, [
      ...(['home', 'away'] as const).flatMap((side) => [
        { sides: [], ref: lineup[side].coach, placeholderSkipped: false },
        ...lineup[side].players.map((player) => ({
          sides: [side],
          ref: player,
          placeholderSkipped: true,
        })),
      ]),
    ]);
    // Under the fixture's line-up lock, the rules read after it is held
    // (T-2189): a correction committed meanwhile is never written over.
    return this.inLineupLock(fixtureId, async (db) => {
      const overrides = await this.lineupOverrides(provider, fixtureId, db);
      if (overrides.size === 0) {
        return (await this.writeLineup(db, provider, fixtureId, lineup, overrides, resolved))
          .result;
      }
      // An editor's rule is a club's (T-2192): when `alignSides` finds the
      // answer's two lists filed under the wrong teams, the rules were
      // applied to the other club's players. The write is undone and done
      // again the right way round, so each rule meets the rows that end
      // under its club (and an added player stays on his own side).
      await db.query('SAVEPOINT lineup_as_filed');
      const asFiled = await this.writeLineup(db, provider, fixtureId, lineup, overrides, resolved);
      if (asFiled.turned === 0) {
        await db.query('RELEASE SAVEPOINT lineup_as_filed');
        return asFiled.result;
      }
      await db.query('ROLLBACK TO SAVEPOINT lineup_as_filed');
      await db.query('RELEASE SAVEPOINT lineup_as_filed');
      const turned = lineupTurned(lineup);
      return (await this.writeLineup(db, provider, fixtureId, turned, overrides, resolved)).result;
    });
  }

  /** Both sides written with their rules, then `alignSides`; `turned` says it swapped the lists. */
  private async writeLineup(
    db: Db,
    provider: Provider,
    fixtureId: string,
    lineup: NormalisedLineup,
    overrides: FixtureOverrides,
    resolved: Resolved,
  ): Promise<{ result: WriteResult; turned: number }> {
    const home = await this.saveSideLineup(
      db,
      provider,
      fixtureId,
      'home',
      lineup.home,
      overrides.get('home'),
      resolved,
    );
    const away = await this.saveSideLineup(
      db,
      provider,
      fixtureId,
      'away',
      lineup.away,
      overrides.get('away'),
      resolved,
    );
    const aligned = await this.alignedSides(fixtureId, db);
    return {
      result: merge(home, away, { changed: aligned.moved, unresolved: [] }),
      turned: aligned.turned,
    };
  }

  /**
   * Line-ups, per-player statistics and substitutions the provider filed under
   * the other side of the match (T-1628, D-294), moved to their own side by
   * `align_lineup_sides`. It decides from our records -- each player's other
   * line-ups, a national team's nationality -- and never from the answer alone,
   * whose two parts can each be the wrong one. The rows moved count as changed.
   */
  async alignSides(fixtureId: string, db: Db = this.pool): Promise<number> {
    return (await this.alignedSides(fixtureId, db)).moved;
  }

  /**
   * `alignSides` with what it found (T-2192): `turned` the line-ups it
   * swapped, `statRows` the statistics it moved, `moved` every row moved.
   */
  private async alignedSides(
    fixtureId: string,
    db: Db,
  ): Promise<{ turned: number; statRows: number; moved: number }> {
    const { rows } = await db.query<{
      turned: number | null;
      lineup_rows: number | null;
      stat_rows: number | null;
      substitutions: number | null;
    }>(
      `SELECT turned, lineup_rows, stat_rows, substitutions
         FROM align_lineup_sides(ARRAY[$1::uuid])`,
      [fixtureId],
    );
    const found = rows[0];
    if (found === undefined) return { turned: 0, statRows: 0, moved: 0 };
    return {
      turned: found.turned ?? 0,
      statRows: found.stat_rows ?? 0,
      moved: (found.lineup_rows ?? 0) + (found.stat_rows ?? 0) + (found.substitutions ?? 0),
    };
  }

  /**
   * The side's unidentified places as this answer gives them (T-2015, D-485):
   * the rows of every other id, or of another provider's answer, go -- the
   * feed is the whole side (T-539), and a player resolved since is in
   * `lineup` now -- and each place is written or refreshed. The provider's
   * name is the only thing shown of it; the id stays here.
   */
  private async saveUnidentified(
    db: Db,
    provider: Provider,
    participantId: string,
    players: NormalisedSideLineup['players'],
  ): Promise<number> {
    const ids = players.map((p) => p.externalId);
    const { rowCount: removed } = await db.query(
      `DELETE FROM lineup_unidentified
        WHERE participant_id = $1 AND (provider <> $2 OR NOT (external_id = ANY($3::text[])))`,
      [participantId, provider, ids],
    );
    let changed = removed ?? 0;
    for (const player of players) {
      const name = player.name.trim();
      if (player.externalId === '' || name === '') continue;
      const { rowCount: written } = await db.query(
        `INSERT INTO lineup_unidentified
                (participant_id, provider, external_id, name, role, shirt_number, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (participant_id, provider, external_id) DO UPDATE
            SET name = EXCLUDED.name, role = EXCLUDED.role,
                shirt_number = EXCLUDED.shirt_number, position = EXCLUDED.position,
                updated_at = now()
          WHERE (lineup_unidentified.name, lineup_unidentified.role,
                 lineup_unidentified.shirt_number, lineup_unidentified.position)
                IS DISTINCT FROM
                (EXCLUDED.name, EXCLUDED.role, EXCLUDED.shirt_number, EXCLUDED.position)`,
        [
          participantId,
          provider,
          player.externalId,
          name,
          player.role,
          player.shirtNumber !== null && player.shirtNumber >= 1 && player.shirtNumber <= 99
            ? player.shirtNumber
            : null,
          player.position,
        ],
      );
      changed += written ?? 0;
    }
    return changed;
  }

  private async saveSideLineup(
    db: Db,
    provider: Provider,
    fixtureId: string,
    side: Side,
    lineup: NormalisedSideLineup,
    rules: SideOverrides | undefined,
    resolved: Resolved,
  ): Promise<WriteResult> {
    const participantId = await this.participantId(fixtureId, side, db);
    if (participantId === null) return NOTHING;

    const unresolved: string[] = [];
    const coach = await this.resolvePlace(provider, undefined, lineup.coach, resolved);
    const coachId = coach === IGNORED || coach === DROPPED ? null : coach;
    // The side's shirt in this match (T-1416, D-218). An answer without one
    // keeps the shirt already stored: no colour is not a different colour.
    const { rows: participant, rowCount } = await db.query<{ team_id: string }>(
      `UPDATE fixture_participant
          SET formation = $2, coach_id = $3, kit_colour = COALESCE($4, kit_colour)
        WHERE id = $1
          AND (formation, coach_id, kit_colour) IS DISTINCT FROM ($2, $3, COALESCE($4, kit_colour))
        RETURNING team_id`,
      [participantId, lineup.formation, coachId, lineup.kitColour],
    );
    let changed = rowCount ?? 0;
    const teamId = participant[0]?.team_id;
    if (side === 'home' && lineup.kitColour !== null && teamId !== undefined) {
      await this.refreshTeamColour(teamId, db);
    }

    const listed: { player: NormalisedSideLineup['players'][number]; personId: string }[] = [];
    // Places the feed names whose player nobody has identified yet (T-2015,
    // D-485): kept by the provider's name in `lineup_unidentified`, never as a
    // person (rule 1), so the side says who is missing instead of showing ten.
    const unidentified: NormalisedSideLineup['players'] = [];
    const placed = new Set<string>();
    const applied = new Set<string>();
    for (const player of lineup.players) {
      // An editor's rule for the id on this side (T-2189, D-533) comes first:
      // the id never reaches the placeholder test, the resolver or the review
      // queue. `drop` leaves no place and no gap.
      const override = applyOverride(rules, player.externalId);
      if (override !== null) {
        applied.add(override.ruleId);
        if (override.kind === 'person' && !placed.has(override.personId)) {
          placed.add(override.personId);
          listed.push({ player, personId: override.personId });
        }
        continue;
      }
      // A slot the feed labels "Trialist", "Unknown", "TBA" (T-1707, D-342)
      // names nobody: it is never resolved, so it can neither reuse the one
      // person its shared provider id was adopted as -- the same "Trialist"
      // on both sides of a match -- nor queue a new one. Skipped like an
      // ignored id: no reviewer can say who it was, so it is no gap.
      if (isPlaceholderPersonName(player.name)) continue;
      const personId = await this.resolvePlace(provider, undefined, player, resolved);
      if (personId === null || personId === IGNORED || personId === DROPPED) {
        // Set aside by a reviewer (T-1338): skipped, and no gap to report.
        if (personId === null) {
          unresolved.push(`person:${player.externalId}`);
          unidentified.push(player);
        }
        continue;
      }
      if (placed.has(personId)) continue;
      placed.add(personId);
      listed.push({ player, personId });
    }
    if (lineup.players.length > 0) {
      changed += await this.saveUnidentified(db, provider, participantId, unidentified);
    }
    // Players an editor added because the feed left them out (T-2189): kept
    // by the "feed is the whole side" delete below. An added player's shirt
    // is his: a feed place given it is written without it, so the shirt does
    // not change hands on every ask. One the answer lists itself is written
    // from the answer.
    const heldByAdds = addedShirts(rules, placed);
    for (const entry of listed) {
      if (entry.player.shirtNumber !== null && heldByAdds.has(entry.player.shirtNumber)) {
        entry.player = { ...entry.player, shirtNumber: null };
      }
    }
    for (const add of rules?.adds ?? []) {
      if (placed.has(add.personId)) continue;
      placed.add(add.personId);
      listed.push({
        player: {
          externalId: '',
          name: '',
          role: add.role,
          shirtNumber: add.shirtNumber,
          position: add.position,
          isCaptain: false,
          grid: null,
        },
        personId: add.personId,
      });
    }

    // The feed is the whole side (T-539): a player it no longer lists was a
    // provider correction, so their row goes. An empty feed removes nothing.
    if (lineup.players.length > 0) {
      const { rowCount: removed } = await db.query(
        `DELETE FROM lineup WHERE participant_id = $1 AND NOT (person_id = ANY($2::uuid[]))`,
        [participantId, listed.map((entry) => entry.personId)],
      );
      changed += removed ?? 0;
    }

    // One captain a side (the partial unique index `lineup_one_captain_per_participant`,
    // T-1686): the armband the feed now gives one player is released by its former holder
    // first, as a shirt is, or the insert is refused and the whole post-match run with it
    // (2026-10-31 10:30). A feed naming two captains keeps the first it lists.
    const captain = listed.find((entry) => entry.player.isCaptain)?.personId ?? null;
    if (captain !== null) {
      const { rowCount: uncaptained } = await db.query(
        `UPDATE lineup SET is_captain = false
          WHERE participant_id = $1 AND is_captain AND person_id <> $2`,
        [participantId, captain],
      );
      changed += uncaptained ?? 0;
    }

    await this.noteApplied(db, participantId, applied);

    for (const { player, personId } of listed) {
      if (player.shirtNumber !== null) {
        // A shirt the provider moved to this player is released by its former
        // holder first, or the unique (participant, shirt) index refuses it.
        const { rowCount: released } = await db.query(
          `UPDATE lineup SET shirt_number = NULL
            WHERE participant_id = $1 AND shirt_number = $2 AND person_id <> $3`,
          [participantId, player.shirtNumber, personId],
        );
        changed += released ?? 0;
      }
      // The place in the shape (T-1397, D-212) is compared like every other
      // field, so a fetch that now carries it fills a row stored without one.
      const { rowCount: written } = await db.query(
        `INSERT INTO lineup (participant_id, person_id, role, shirt_number, position, is_captain,
                             grid_row, grid_col)
         SELECT $1::uuid, $2::uuid, $3::text, $4::smallint, $5::text, $6::boolean,
                $7::smallint, $8::smallint
          WHERE NOT EXISTS (
                  SELECT 1 FROM lineup
                   WHERE participant_id = $1::uuid AND person_id = $2::uuid
                     AND (role, shirt_number, position, is_captain, grid_row, grid_col)
                         IS NOT DISTINCT FROM ($3::text, $4::smallint, $5::text, $6::boolean,
                                               $7::smallint, $8::smallint))
         ON CONFLICT (participant_id, person_id) DO UPDATE
            SET role = EXCLUDED.role,
                shirt_number = EXCLUDED.shirt_number,
                position = EXCLUDED.position,
                is_captain = EXCLUDED.is_captain,
                grid_row = EXCLUDED.grid_row,
                grid_col = EXCLUDED.grid_col
          WHERE (lineup.role, lineup.shirt_number, lineup.position, lineup.is_captain,
                 lineup.grid_row, lineup.grid_col)
                IS DISTINCT FROM
                (EXCLUDED.role, EXCLUDED.shirt_number, EXCLUDED.position, EXCLUDED.is_captain,
                 EXCLUDED.grid_row, EXCLUDED.grid_col)`,
        [
          participantId,
          personId,
          player.role,
          player.shirtNumber,
          player.position,
          player.isCaptain && personId === captain,
          player.grid?.row ?? null,
          player.grid?.col ?? null,
        ],
      );
      changed += written ?? 0;
    }
    return { changed, unresolved };
  }

  /** Team statistics. An absent metric stays absent; it is never stored as zero. */
  async saveStatistics(fixtureId: string, statistics: NormalisedStat[]): Promise<WriteResult> {
    const participants = new Map<Side, string | null>([
      ['home', await this.participantId(fixtureId, 'home')],
      ['away', await this.participantId(fixtureId, 'away')],
    ]);
    let changed = 0;
    for (const stat of statistics) {
      const participantId = participants.get(stat.side) ?? null;
      if (participantId === null) continue;
      const { rowCount } = await this.pool.query(
        `INSERT INTO fixture_stat (participant_id, metric, value)
         SELECT $1::uuid, $2::text, $3::numeric
          WHERE NOT EXISTS (
                  SELECT 1 FROM fixture_stat
                   WHERE participant_id = $1::uuid AND metric = $2::text
                     AND value IS NOT DISTINCT FROM $3::numeric)
         ON CONFLICT (participant_id, metric) DO UPDATE SET value = EXCLUDED.value
          WHERE fixture_stat.value IS DISTINCT FROM EXCLUDED.value`,
        [participantId, stat.metric, stat.value],
      );
      changed += rowCount ?? 0;
    }
    return { changed, unresolved: [] };
  }

  /**
   * Each player's numbers (T-101). A player the catalogue does not hold is
   * resolved once, queued with the name the provider gave, and skipped: the
   * row is not written with a blank person, and adopting the person (D-079)
   * is what makes the next ask write it.
   */
  async savePlayerStatistics(
    provider: Provider,
    fixtureId: string,
    statistics: NormalisedPlayerStat[],
  ): Promise<WriteResult> {
    const resolved = await this.resolveAhead(
      provider,
      fixtureId,
      statistics.map((stat) => ({
        sides: [stat.side],
        ref: stat.player,
        placeholderSkipped: true,
      })),
    );
    return this.inLineupLock(fixtureId, (db) =>
      this.savePlayerStatisticsLocked(db, provider, fixtureId, statistics, resolved),
    );
  }

  private async savePlayerStatisticsLocked(
    db: Db,
    provider: Provider,
    fixtureId: string,
    statistics: NormalisedPlayerStat[],
    resolved: Resolved,
  ): Promise<WriteResult> {
    const participants = new Map<Side, string | null>([
      ['home', await this.participantId(fixtureId, 'home', db)],
      ['away', await this.participantId(fixtureId, 'away', db)],
    ]);
    if (statistics.length === 0) return NOTHING;
    const overrides = await this.lineupOverrides(provider, fixtureId, db);
    const readings = this.statisticsReadings(statistics, overrides, resolved);
    const write = (rows: readonly NormalisedPlayerStat[]) =>
      this.writePlayerStatistics(db, provider, fixtureId, rows, participants, overrides, resolved);
    const result = ({ changed, unresolved }: WriteResult): WriteResult => ({ changed, unresolved });

    // A repeat (T-2192, rev-2026-12-20-12 and -14): the match's own stored
    // minutes, which `align_lineup_sides` arbitrated on the first write, put
    // each player's rows on the side he already has them on. The function
    // sees only stored rows, so it could not catch a repeat of a
    // wrong-way-round answer; without this, each minute stayed on both sides.
    const stored = await this.storedMinutes(db, fixtureId);
    if ([...stored.values()].some((persons) => persons.size > 0)) {
      return result(await write(statisticsOnStoredSides(statistics, readings, stored)));
    }

    // The first write, as filed, arbitrated by `align_lineup_sides` (D-294),
    // whose last word -- where the match's minutes put a player -- may turn a
    // line-up filed the wrong way round. With no rule, that is all.
    if (overrides.size === 0) return result(await write(statistics));
    // With a rule, if the function found the answer's blocks the wrong way
    // round, the write is made again with the rows it moved on their sides
    // and each ruled id's rows following the turned block, so a club's rule
    // meets its own player (a ruled id names different people on the two
    // sides, so its rows are not where the function could find them).
    await db.query('SAVEPOINT statistics_as_filed');
    const asFiled = await write(statistics);
    if (asFiled.statRows === 0) {
      await db.query('RELEASE SAVEPOINT statistics_as_filed');
      return result(asFiled);
    }
    const arbitrated = await this.storedMinutes(db, fixtureId);
    await db.query('ROLLBACK TO SAVEPOINT statistics_as_filed');
    await db.query('RELEASE SAVEPOINT statistics_as_filed');
    return result(
      await write(statisticsOnStoredSides(statistics, readings, arbitrated, { turnRuled: true })),
    );
  }

  /** The persons with stored `minutes` in a match, by side (T-2192). */
  private async storedMinutes(
    db: Db,
    fixtureId: string,
  ): Promise<ReadonlyMap<Side, ReadonlySet<string>>> {
    const { rows } = await db.query<{ side: Side; person_id: string }>(
      `SELECT p.side, s.person_id
         FROM fixture_player_stat s
         JOIN fixture_participant p ON p.id = s.participant_id
        WHERE p.fixture_id = $1 AND s.metric = 'minutes'`,
      [fixtureId],
    );
    const minutes = new Map<Side, Set<string>>(SIDES.map((side) => [side, new Set<string>()]));
    for (const row of rows) minutes.get(row.side)?.add(row.person_id);
    return minutes;
  }

  /**
   * Who each row of a player-statistics answer names (T-2192): on its filed
   * side and on the other, each side's rule else the person resolved before
   * the lock; and whether a rule of either side names its id.
   */
  private statisticsReadings(
    statistics: readonly NormalisedPlayerStat[],
    overrides: FixtureOverrides,
    resolved: Resolved,
  ): StatReading[] {
    const personOn = (side: Side, externalId: string): string | null => {
      const ruled = applyOverride(overrides.get(side), externalId);
      if (ruled !== null) return ruled.kind === 'person' ? ruled.personId : null;
      const mapped = resolved.get(externalId);
      return typeof mapped === 'string' ? mapped : null;
    };
    return statistics.map((stat) => {
      const id = stat.player.externalId;
      const other = otherSide(stat.side);
      return {
        filed: personOn(stat.side, id),
        other: personOn(other, id),
        ruled:
          applyOverride(overrides.get(stat.side), id) !== null ||
          applyOverride(overrides.get(other), id) !== null,
      };
    });
  }

  /** The statistics written with their sides' rules, then `alignSides`. */
  private async writePlayerStatistics(
    db: Db,
    provider: Provider,
    fixtureId: string,
    statistics: readonly NormalisedPlayerStat[],
    participants: ReadonlyMap<Side, string | null>,
    overrides: FixtureOverrides,
    resolved: Resolved,
  ): Promise<WriteResult & { statRows: number }> {
    // By side and id: an editor's rule (T-2189, D-533) is one side's.
    const people = new Map<string, string | null | typeof IGNORED | typeof DROPPED>();
    const applied = new Map<Side, Set<string>>([
      ['home', new Set()],
      ['away', new Set()],
    ]);
    const unresolved = new Set<string>();
    let changed = 0;
    for (const stat of statistics) {
      const participantId = participants.get(stat.side) ?? null;
      if (participantId === null) continue;
      const rules = overrides.get(stat.side);
      const ruled = applyOverride(rules, stat.player.externalId);
      if (ruled !== null) applied.get(stat.side)?.add(ruled.ruleId);
      const key = `${stat.side}:${stat.player.externalId}`;
      // The same placeholder slot in the per-player block (T-1707, D-342),
      // unless an editor's rule names the id.
      if (
        applyOverride(rules, stat.player.externalId) === null &&
        isPlaceholderPersonName(stat.player.name)
      ) {
        continue;
      }
      if (!people.has(key)) {
        people.set(key, await this.resolvePlace(provider, rules, stat.player, resolved));
      }
      const personId = people.get(key) ?? null;
      // A dropped id is nobody on that side: skipped quietly.
      if (personId === DROPPED) continue;
      if (personId === null || personId === IGNORED) {
        // Set aside by a reviewer (T-1338): skipped, and no gap to report.
        if (personId === null) unresolved.add(`person:${stat.player.externalId}`);
        continue;
      }
      const { rowCount } = await db.query(
        `INSERT INTO fixture_player_stat (participant_id, person_id, metric, value)
         SELECT $1::uuid, $2::uuid, $3::text, $4::numeric
          WHERE NOT EXISTS (
                  SELECT 1 FROM fixture_player_stat
                   WHERE participant_id = $1::uuid AND person_id = $2::uuid
                     AND metric = $3::text AND value IS NOT DISTINCT FROM $4::numeric)
         ON CONFLICT (participant_id, person_id, metric) DO UPDATE SET value = EXCLUDED.value
          WHERE fixture_player_stat.value IS DISTINCT FROM EXCLUDED.value`,
        [participantId, personId, stat.metric, stat.value],
      );
      changed += rowCount ?? 0;
    }
    // Rows the answer filed under the other side follow the line-ups (T-1628).
    for (const [sideOf, ruleIds] of applied) {
      await this.noteApplied(db, participants.get(sideOf) ?? null, ruleIds);
    }
    const aligned = await this.alignedSides(fixtureId, db);
    changed += aligned.moved;
    return { changed, unresolved: [...unresolved], statRows: aligned.statRows };
  }

  /**
   * Scheduled fixtures of one competition kicking off in `[fromIso, toIso)`
   * whose availability was never asked for, or last asked before
   * `staleBeforeIso` (T-103). Soonest first: the next match's team news is
   * the one a reader is waiting for.
   */
  async availabilityDue(
    provider: Provider,
    competitionId: string,
    fromIso: string,
    toIso: string,
    staleBeforeIso: string,
    limit: number,
  ): Promise<{ externalId: string; fixtureId: string; seasonId: string; seasonLabel: string }[]> {
    const { rows } = await this.pool.query<{
      external_id: string;
      fixture_id: string;
      season_id: string;
      label: string;
    }>(
      `SELECT pm.external_id, f.id AS fixture_id, s.id AS season_id, s.label
         FROM fixture f
         JOIN season s ON s.id = f.season_id
         JOIN provider_mapping pm
           ON pm.internal_id = f.id AND pm.entity_type = 'fixture' AND pm.provider = $1
         LEFT JOIN fixture_availability_fetch a ON a.fixture_id = f.id
        WHERE s.competition_id = $2 AND f.status = 'scheduled'
          AND f.kickoff_at >= $3 AND f.kickoff_at < $4
          AND (a.fetched_at IS NULL OR a.fetched_at < $5)
        ORDER BY f.kickoff_at
        LIMIT $6`,
      [provider, competitionId, fromIso, toIso, staleBeforeIso, limit],
    );
    return rows.map((r) => ({
      externalId: r.external_id,
      fixtureId: r.fixture_id,
      seasonId: r.season_id,
      seasonLabel: r.label,
    }));
  }

  /**
   * What the provider last said it covers for one season (T-1364): whether it
   * reports absences (`null` until it answered), and when it was last asked
   * and answered. `null` when it was never asked.
   */
  async seasonFeedCoverage(
    provider: Provider,
    seasonId: string,
  ): Promise<SeasonFeedCoverage | null> {
    const { rows } = await this.pool.query<{
      absences: boolean | null;
      asked_at: Date;
      answered_at: Date | null;
    }>(
      `SELECT absences, asked_at, answered_at
         FROM season_feed_coverage WHERE season_id = $1 AND provider = $2`,
      [seasonId, provider],
    );
    const row = rows[0];
    if (row === undefined) return null;
    return {
      absences: row.absences,
      askedAt: row.asked_at.toISOString(),
      answeredAt: row.answered_at?.toISOString() ?? null,
    };
  }

  /**
   * Records an ask for a season's coverage (T-1364): with the provider's
   * answer when it gave one, else only that it was asked, keeping the last
   * answer it did give.
   */
  async saveSeasonFeedCoverage(
    provider: Provider,
    seasonId: string,
    absences: boolean | null,
    atIso: string,
  ): Promise<number> {
    const { rowCount } = await this.pool.query(
      `INSERT INTO season_feed_coverage (season_id, provider, absences, asked_at, answered_at)
       VALUES ($1, $2, $3, $4, CASE WHEN $3::boolean IS NULL THEN NULL ELSE $4::timestamptz END)
       ON CONFLICT (season_id, provider) DO UPDATE
         SET asked_at = EXCLUDED.asked_at,
             absences = COALESCE(EXCLUDED.absences, season_feed_coverage.absences),
             answered_at = COALESCE(EXCLUDED.answered_at, season_feed_coverage.answered_at)`,
      [seasonId, provider, absences, atIso],
    );
    return rowCount ?? 0;
  }

  /**
   * The provider's whole answer for one fixture (T-103): each listed player
   * upserted, anyone it no longer lists deleted, and the ask recorded. A club
   * or a player the catalogue does not hold is queued and skipped, never
   * written as a blank. `reported_at` moves only when what was said changed.
   */
  async saveAvailability(
    provider: Provider,
    fixtureId: string,
    absences: NormalisedAbsence[],
  ): Promise<WriteResult> {
    const { rows: sides } = await this.pool.query<{ id: string; team_id: string }>(
      `SELECT id, team_id FROM fixture_participant WHERE fixture_id = $1`,
      [fixtureId],
    );
    const unresolved = new Set<string>();
    const listed: string[] = [];
    let changed = 0;
    for (const absence of absences) {
      const teamId = await this.resolveRef(provider, 'team', absence.team.externalId, absence.team);
      const participantId = sides.find((side) => side.team_id === teamId)?.id ?? null;
      // A side or a person a reviewer has set aside (T-1338) is skipped
      // without being reported.
      if (teamId === null) unresolved.add(`team:${absence.team.externalId}`);
      if (participantId === null) continue;
      const personId = await this.resolveRef(
        provider,
        'person',
        absence.player.externalId,
        absence.player,
      );
      if (personId === null || personId === IGNORED) {
        if (personId === null) unresolved.add(`person:${absence.player.externalId}`);
        continue;
      }
      listed.push(personId);
      const { rowCount } = await this.pool.query(
        `INSERT INTO fixture_absence (fixture_id, participant_id, person_id, status, kind, reason)
         SELECT $1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, $6::text
          WHERE NOT EXISTS (
                  SELECT 1 FROM fixture_absence
                   WHERE fixture_id = $1::uuid AND person_id = $3::uuid
                     AND (participant_id, status, kind, reason)
                         IS NOT DISTINCT FROM ($2::uuid, $4::text, $5::text, $6::text))
         ON CONFLICT (fixture_id, person_id) DO UPDATE
           SET participant_id = EXCLUDED.participant_id, status = EXCLUDED.status,
               kind = EXCLUDED.kind, reason = EXCLUDED.reason, reported_at = now()
         WHERE (fixture_absence.participant_id, fixture_absence.status, fixture_absence.kind,
                fixture_absence.reason)
               IS DISTINCT FROM
               (EXCLUDED.participant_id, EXCLUDED.status, EXCLUDED.kind, EXCLUDED.reason)`,
        [fixtureId, participantId, personId, absence.status, absence.kind, absence.reason],
      );
      changed += rowCount ?? 0;
    }
    const gone = await this.pool.query(
      `DELETE FROM fixture_absence WHERE fixture_id = $1 AND NOT (person_id = ANY($2::uuid[]))`,
      [fixtureId, listed],
    );
    changed += gone.rowCount ?? 0;
    await this.pool.query(
      `INSERT INTO fixture_availability_fetch (fixture_id, provider) VALUES ($1, $2)
       ON CONFLICT (fixture_id) DO UPDATE SET provider = EXCLUDED.provider, fetched_at = now()`,
      [fixtureId, provider],
    );
    return { changed, unresolved: [...unresolved] };
  }

  // -- The squads job (T-1324): `SquadStore` in `squad-sweep.ts`. -------------

  async squadsAskedSince(provider: Provider, sinceIso: string): Promise<number> {
    const { rows } = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM team_squad_fetch WHERE provider = $1 AND asked_at >= $2`,
      [provider, sinceIso],
    );
    return rows[0]?.n ?? 0;
  }

  /**
   * Mapped clubs with a match in any of the given seasons that are owed a
   * squad answer; none asked since `askedBeforeIso`. Owed: never answered,
   * answered with no listing recorded, or answered before
   * `answeredBeforeIso`.
   *
   * An answer with no listing (`listed` null) is one read before T-1428
   * recorded listings, when the job kept only the photos: 825 clubs on
   * production on 2026-10-28, the whole Premier League among them, whose
   * pages said "no squad on record" until their monthly ask came round in
   * November (T-1632, D-296). They are owed now, like a club never answered.
   *
   * Order: never answered, then owed a listing, then the oldest answer; in
   * each, the club whose competition stands highest on the scores page
   * (`competition.display_order`, unplaced last), so the clubs readers open
   * most are asked first when the day's allowance cannot reach every club.
   *
   * Clubs only (T-1332): a national team's squad is players called up from
   * clubs, whose photos the clubs' squads and the national matches' own
   * line-ups already bring, so asking for it would spend requests on nothing.
   */
  async squadsDue(
    provider: Provider,
    seasonIds: string[],
    answeredBeforeIso: string,
    askedBeforeIso: string,
    limit: number,
  ): Promise<SquadTeam[]> {
    if (seasonIds.length === 0 || limit <= 0) return [];
    const { rows } = await this.pool.query<{ team_id: string; external_id: string }>(
      `SELECT pm.internal_id AS team_id, ${FIRST_TEAM_ID} AS external_id
         FROM provider_mapping pm
         JOIN team t ON t.id = pm.internal_id AND t.kind = 'club'
         LEFT JOIN team_squad_fetch q ON q.provider = pm.provider AND q.team_id = pm.internal_id
         CROSS JOIN LATERAL (
           SELECT count(*) AS matches, min(c.display_order) AS placed
             FROM fixture_participant fp
             JOIN fixture f ON f.id = fp.fixture_id
             JOIN season se ON se.id = f.season_id
             JOIN competition c ON c.id = se.competition_id
            WHERE fp.team_id = pm.internal_id AND f.season_id = ANY($2::uuid[])
         ) plays
        WHERE pm.provider = $1 AND pm.entity_type = 'team'
          AND plays.matches > 0
          AND (q.answered_at IS NULL OR q.listed IS NULL OR q.answered_at < $3)
          AND (q.asked_at IS NULL OR q.asked_at < $4)
        GROUP BY pm.internal_id, q.answered_at, q.listed, plays.placed
        ORDER BY q.answered_at IS NOT NULL, q.listed IS NOT NULL, plays.placed NULLS LAST,
                 q.answered_at, pm.internal_id
        LIMIT $5`,
      [provider, seasonIds, answeredBeforeIso, askedBeforeIso, limit],
    );
    return rows.map((r) => ({ teamId: r.team_id, externalId: r.external_id }));
  }

  async markSquadAsked(provider: Provider, teamId: string, answered: boolean): Promise<void> {
    await this.pool.query(
      `INSERT INTO team_squad_fetch (provider, team_id, asked_at, answered_at)
       VALUES ($1, $2, now(), CASE WHEN $3::boolean THEN now() END)
       ON CONFLICT (provider, team_id) DO UPDATE
         SET asked_at = now(),
             answered_at = CASE WHEN $3::boolean THEN now() ELSE team_squad_fetch.answered_at END`,
      [provider, teamId, answered],
    );
  }

  /** Read only: a provider id nobody has mapped is not ours, and is not queued. */
  async mappedPersons(provider: Provider, externalIds: string[]): Promise<Map<string, string>> {
    if (externalIds.length === 0) return new Map();
    const { rows } = await this.pool.query<{ external_id: string; internal_id: string }>(
      `SELECT external_id, internal_id FROM provider_mapping
        WHERE provider = $1 AND entity_type = 'person' AND external_id = ANY($2::text[])`,
      [provider, externalIds],
    );
    return new Map(rows.map((r) => [r.external_id, r.internal_id]));
  }

  /**
   * The club-season rules (T-2189, D-533) of a club in the given seasons, by
   * provider id: what the squad listing's ids mean on this club. A match's
   * rules never apply to a squad. The person is read through a merge.
   */
  async squadOverrides(
    provider: Provider,
    teamId: string,
    seasonIds: string[],
  ): Promise<ReadonlyMap<string, Override>> {
    if (seasonIds.length === 0) return new Map();
    const { rows } = await this.pool.query<{
      id: string;
      external_id: string;
      kind: 'person' | 'drop';
      person_id: string | null;
    }>(
      `SELECT o.id, o.external_id, o.kind,
              COALESCE(person_merged_into(o.person_id), o.person_id) AS person_id
         FROM lineup_override o
        WHERE o.team_id = $2 AND o.season_id = ANY($3::uuid[]) AND o.provider = $1
          AND o.released_at IS NULL`,
      [provider, teamId, seasonIds],
    );
    return squadOverrides(
      rows.map((r) => ({
        id: r.id,
        externalId: r.external_id,
        kind: r.kind,
        personId: r.person_id,
      })),
    );
  }

  /**
   * The club's listed squad, replaced as a whole (T-1428): a player the new
   * listing leaves out is no longer in the squad. A person listed for two
   * clubs at once (a loan, a transfer read before the old club's next
   * listing) is in both until that club is asked again.
   */
  async replaceSquadListing(
    provider: Provider,
    teamId: string,
    listed: number,
    members: SquadMember[],
  ): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // An empty listing under one of a club's several ids (T-2013, D-483)
      // says nothing about the squad the other id listed: it is kept.
      await client.query(
        `DELETE FROM team_squad_member
          WHERE team_id = $1 AND ($3::int > 0 OR NOT ${holdsSeveralIds('$1', '$2')})`,
        [teamId, provider, members.length],
      );
      if (members.length > 0) {
        await client.query(
          `INSERT INTO team_squad_member (team_id, person_id, provider, shirt_number, position)
           SELECT $1, m.person_id, $2, m.shirt_number, m.position
             FROM unnest($3::uuid[], $4::smallint[], $5::text[])
                  AS m (person_id, shirt_number, position)
           ON CONFLICT (team_id, person_id) DO NOTHING`,
          [
            teamId,
            provider,
            members.map((m) => m.personId),
            members.map((m) => m.shirtNumber),
            members.map((m) => m.position),
          ],
        );
      }
      await client.query(
        `UPDATE team_squad_fetch SET listed = $3 WHERE provider = $1 AND team_id = $2`,
        [provider, teamId, listed],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
