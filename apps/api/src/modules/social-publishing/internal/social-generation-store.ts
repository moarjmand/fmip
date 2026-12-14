import { Inject, Injectable } from '@nestjs/common';
import type {
  SocialGenerationChange,
  SocialMatchChoice,
  SocialNetwork,
  SocialPostKind,
} from '@fmip/contracts';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { ConsoleAudit } from '../../agents-console/console-audit.service';

/** The `social_generation` row (T-2144, D-522). */
export interface GenerationRow {
  clips_on: boolean;
  cards_on: boolean;
  kinds_off: SocialPostKind[];
  networks_off: SocialNetwork[];
  changed_at: Date | null;
  changed_by_name: string | null;
  reason: string | null;
}

/** One `social_generation_match` row. */
export interface MatchChoiceRow {
  fixture_id: string;
  choice: SocialMatchChoice;
  set_at: Date;
  set_by_name: string;
  reason: string;
}

export interface GenerationActor {
  id: string;
  name: string;
}

export type GenerationOutcome =
  { ok: true } | { ok: false; refusal: 'reason_required' | 'no_change' | 'not_found' };

/** Everything on: what a database without the row would mean, and what the migration inserts. */
export const ALL_ON: GenerationRow = {
  clips_on: true,
  cards_on: true,
  kinds_off: [],
  networks_off: [],
  changed_at: null,
  changed_by_name: null,
  reason: null,
};

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((x) => b.includes(x));

/**
 * The generation controls' store (T-2144, D-522): one row of switches and the
 * per-match choices, each change in one transaction with its audit row
 * (`social.generation`, `social.generation_match`) holding the previous value.
 */
@Injectable()
export class PostgresSocialGenerationStore {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly audit: ConsoleAudit,
  ) {}

  async state(): Promise<GenerationRow> {
    const { rows } = await this.pool.query<GenerationRow>(
      `SELECT clips_on, cards_on, kinds_off, networks_off, changed_at, changed_by_name, reason
         FROM social_generation`,
    );
    return rows[0] ?? ALL_ON;
  }

  async choices(fixtureIds: readonly string[]): Promise<Map<string, MatchChoiceRow>> {
    if (fixtureIds.length === 0) return new Map();
    const { rows } = await this.pool.query<MatchChoiceRow>(
      `SELECT fixture_id, choice, set_at, set_by_name, reason
         FROM social_generation_match WHERE fixture_id = ANY($1::uuid[])`,
      [[...fixtureIds]],
    );
    return new Map(rows.map((r) => [r.fixture_id, r]));
  }

  async change(actor: GenerationActor, change: SocialGenerationChange): Promise<GenerationOutcome> {
    const reason = change.reason.trim();
    if (reason === '') return { ok: false, refusal: 'reason_required' };
    return this.tx(async (c) => {
      const { rows } = await c.query<GenerationRow>(
        `SELECT clips_on, cards_on, kinds_off, networks_off, changed_at, changed_by_name, reason
           FROM social_generation FOR UPDATE`,
      );
      const before = rows[0] ?? ALL_ON;
      const next = {
        clips_on: change.clips_on ?? before.clips_on,
        cards_on: change.cards_on ?? before.cards_on,
        kinds_off: [...new Set(change.kinds_off ?? before.kinds_off)].sort(),
        networks_off: [...new Set(change.networks_off ?? before.networks_off)].sort(),
      };
      if (
        next.clips_on === before.clips_on &&
        next.cards_on === before.cards_on &&
        sameSet(next.kinds_off, before.kinds_off) &&
        sameSet(next.networks_off, before.networks_off)
      ) {
        return { ok: false, refusal: 'no_change' };
      }
      await c.query(
        `UPDATE social_generation
            SET clips_on = $1, cards_on = $2, kinds_off = $3, networks_off = $4,
                changed_at = now(), changed_by = $5, changed_by_name = $6, reason = $7`,
        [
          next.clips_on,
          next.cards_on,
          next.kinds_off,
          next.networks_off,
          actor.id,
          actor.name,
          reason,
        ],
      );
      await this.audit.write(c, {
        actorId: actor.id,
        actorName: actor.name,
        action: 'social.generation',
        targetType: 'social_generation',
        targetId: 'generation',
        reason,
        previous: {
          clips_on: before.clips_on,
          cards_on: before.cards_on,
          kinds_off: before.kinds_off,
          networks_off: before.networks_off,
          changed_at: before.changed_at?.toISOString() ?? null,
          changed_by: before.changed_by_name,
          reason: before.reason,
        },
        next,
      });
      return { ok: true };
    });
  }

  /** A match's choice: `skip`, `add`, or null to follow the shortlist again. */
  async choose(
    actor: GenerationActor,
    fixtureId: string,
    choice: SocialMatchChoice | null,
    reasonIn: string,
  ): Promise<GenerationOutcome> {
    const reason = reasonIn.trim();
    if (reason === '') return { ok: false, refusal: 'reason_required' };
    return this.tx(async (c) => {
      const exists = await c.query(`SELECT 1 FROM fixture WHERE id = $1`, [fixtureId]);
      if (exists.rowCount === 0) return { ok: false, refusal: 'not_found' };
      const { rows } = await c.query<MatchChoiceRow>(
        `SELECT fixture_id, choice, set_at, set_by_name, reason
           FROM social_generation_match WHERE fixture_id = $1 FOR UPDATE`,
        [fixtureId],
      );
      const before = rows[0] ?? null;
      if ((before?.choice ?? null) === choice) return { ok: false, refusal: 'no_change' };
      if (choice === null) {
        await c.query(`DELETE FROM social_generation_match WHERE fixture_id = $1`, [fixtureId]);
      } else {
        await c.query(
          `INSERT INTO social_generation_match (fixture_id, choice, set_by, set_by_name, reason)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (fixture_id) DO UPDATE
             SET choice = EXCLUDED.choice, set_at = now(), set_by = EXCLUDED.set_by,
                 set_by_name = EXCLUDED.set_by_name, reason = EXCLUDED.reason`,
          [fixtureId, choice, actor.id, actor.name, reason],
        );
      }
      await this.audit.write(c, {
        actorId: actor.id,
        actorName: actor.name,
        action: 'social.generation_match',
        targetType: 'fixture',
        targetId: fixtureId,
        reason,
        previous:
          before === null
            ? { choice: null }
            : {
                choice: before.choice,
                set_at: before.set_at.toISOString(),
                set_by: before.set_by_name,
                reason: before.reason,
              },
        next: { choice },
      });
      return { ok: true };
    });
  }

  private async tx(
    work: (c: PoolClient) => Promise<GenerationOutcome>,
  ): Promise<GenerationOutcome> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const outcome = await work(c);
      await c.query(outcome.ok ? 'COMMIT' : 'ROLLBACK');
      return outcome;
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }
}
