import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import type { FeedCandidate } from './highlight-feed';
import type { FixtureFacts } from './highlight-vetting';

/** The feed's `viewing_source` row, fixed by id in migration `1765843000000` (rule 1). */
export const HIGHLIGHTLY_FEED_SOURCE = '00000000-0000-4000-8000-000000000902';

export interface FeedClip {
  url: string;
  title: string;
  publisher: string | null;
  allowed: string[];
  blocked: string[];
}

/** A finished match the feed may place a clip on, with what its title is checked against (T-2085). */
export interface HighlightCandidate extends FeedCandidate {
  facts: FixtureFacts;
}

/** Every withdrawal by the link check gives a reason that starts so (T-2085). */
export const LINK_CHECK_PREFIX = 'link check: ';

/** A stored clip still offered, and its match's facts: what the link check reads (T-2085). */
export interface OfferedClip {
  id: string;
  fixtureId: string;
  url: string;
  title: string;
  createdAt: Date;
  /** Null while offered; the reason when the link check withdrew it. */
  withdrawnByCheck: string | null;
  facts: FixtureFacts;
}

/**
 * The results a title may quote. Half time, penalties and the aggregate are
 * left out: a title's first score is the match's.
 */
const FACTS_SQL = `c.gender, c.age_group,
              COALESCE((SELECT json_agg(json_build_object('home', fs.home, 'away', fs.away))
                          FROM fixture_score fs
                         WHERE fs.fixture_id = f.id
                           AND fs.kind IN ('current', 'full_time', 'extra_time')), '[]'::json) AS scores`;

interface FactsRow {
  gender: string;
  age_group: string;
  scores: { home: number; away: number }[];
}

const factsOf = (row: FactsRow): FixtureFacts => ({
  gender: row.gender,
  ageGroup: row.age_group,
  scores: row.scores,
});

/**
 * The highlights feed's SQL (T-1366, D-184): the finished matches inside the
 * window with what the feed would need to place a clip on them, and the one
 * write -- a clip for a match, once. A match that already has a row (kept or
 * withdrawn by an editor) is never written again, so a removal stays removed.
 */
@Injectable()
export class PostgresHighlightFeedStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async candidates(now: Date, windowHours: number): Promise<HighlightCandidate[]> {
    const { rows } = await this.pool.query<
      FactsRow & {
        fixture_id: string;
        kickoff_at: Date;
        competition_id: string;
        league_external_id: string | null;
        home_team_id: string | null;
        away_team_id: string | null;
        held: boolean;
      }
    >(
      `SELECT f.id AS fixture_id, f.kickoff_at, s.competition_id,
              m.external_id AS league_external_id,
              h.team_id AS home_team_id, a.team_id AS away_team_id,
              EXISTS (SELECT 1 FROM highlight_feed hf WHERE hf.fixture_id = f.id) AS held,
              ${FACTS_SQL}
         FROM fixture f
         JOIN season s ON s.id = f.season_id
         JOIN competition c ON c.id = s.competition_id
         LEFT JOIN LATERAL (
           SELECT pm.external_id FROM provider_mapping pm
            WHERE pm.provider = 'highlightly' AND pm.entity_type = 'competition'
              AND pm.internal_id = s.competition_id
            ORDER BY pm.external_id LIMIT 1
         ) m ON true
         LEFT JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
         LEFT JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
        WHERE f.status = 'finished'
          AND f.kickoff_at <= $1
          AND f.kickoff_at >= $1::timestamptz - make_interval(hours => $2)
        ORDER BY f.kickoff_at, f.id`,
      [now, windowHours],
    );
    return rows.map((row) => ({
      fixtureId: row.fixture_id,
      held: row.held,
      kickoffAt: row.kickoff_at,
      competitionId: row.competition_id,
      leagueExternalId: row.league_external_id,
      homeTeamId: row.home_team_id,
      awayTeamId: row.away_team_id,
      facts: factsOf(row),
    }));
  }

  /**
   * What the link check reads (T-2085): every clip of this feed still offered,
   * and those it withdrew itself (`withdrawnByCheck`, its reason), never one
   * an editor removed; oldest first.
   */
  async checked(): Promise<OfferedClip[]> {
    const { rows } = await this.pool.query<
      FactsRow & {
        id: string;
        fixture_id: string;
        url: string;
        title: string;
        created_at: Date;
        withdrawn_reason: string | null;
      }
    >(
      `SELECT hf.id, hf.fixture_id, hf.url, hf.title, hf.created_at, hf.withdrawn_reason,
              ${FACTS_SQL}
         FROM highlight_feed hf
         JOIN fixture f ON f.id = hf.fixture_id
         JOIN season s ON s.id = f.season_id
         JOIN competition c ON c.id = s.competition_id
        WHERE hf.source_id = $1
          AND (hf.withdrawn_at IS NULL OR starts_with(hf.withdrawn_reason, $2))
        ORDER BY hf.created_at, hf.id`,
      [HIGHLIGHTLY_FEED_SOURCE, LINK_CHECK_PREFIX],
    );
    return rows.map((row) => ({
      id: row.id,
      fixtureId: row.fixture_id,
      url: row.url,
      title: row.title,
      createdAt: row.created_at,
      withdrawnByCheck: row.withdrawn_reason,
      facts: factsOf(row),
    }));
  }

  /**
   * Hides a clip the link check found gone or not the match's (T-2085): the
   * row stays withdrawn with its reason (starting `link check: `), so the
   * feed does not store it again and the read path drops it, as after an
   * editor's removal. Not the editor's path: no member acted, so no
   * `audit_log` row (its actor is a member); the reason, the address and the
   * title go to the log. True when this call withdrew it.
   */
  async withdraw(id: string, reason: string): Promise<boolean> {
    if (!reason.startsWith(LINK_CHECK_PREFIX)) throw new Error('a link check reason is expected');
    const { rowCount } = await this.pool.query(
      `UPDATE highlight_feed SET withdrawn_at = now(), withdrawn_reason = $2
        WHERE id = $1 AND withdrawn_at IS NULL`,
      [id, reason],
    );
    return (rowCount ?? 0) > 0;
  }

  /** Offers again a clip the link check withdrew, and only such a clip; true when it did. */
  async restore(id: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE highlight_feed SET withdrawn_at = NULL, withdrawn_reason = NULL
        WHERE id = $1 AND starts_with(withdrawn_reason, $2)`,
      [id, LINK_CHECK_PREFIX],
    );
    return (rowCount ?? 0) > 0;
  }

  /** Stores the match's clip unless it already has one; true when written. */
  async store(fixtureId: string, clip: FeedClip): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `INSERT INTO highlight_feed
         (fixture_id, source_id, url, title, publisher, allowed_territories, blocked_territories)
       VALUES ($1, $2, $3, $4, $5, $6::text[], $7::text[])
       ON CONFLICT (fixture_id) DO NOTHING`,
      [
        fixtureId,
        HIGHLIGHTLY_FEED_SOURCE,
        clip.url,
        clip.title,
        clip.publisher,
        clip.allowed,
        clip.blocked,
      ],
    );
    return (rowCount ?? 0) > 0;
  }
}
