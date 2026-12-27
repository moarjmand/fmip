import { Inject, Injectable } from '@nestjs/common';
import type { AdminCompetition, ConsoleSiteMark, ConsoleSiteNamed } from '@fmip/contracts';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';

export const ORDER_ACTION = 'catalog.competition_order_set';

/** The last change of one order, whoever made it: the site, the console or the server's script. */
export interface LastOrderChange extends ConsoleSiteMark {
  /** What moved: each competition's place before, null when it had none; undefined when nobody recorded it. */
  moved: { id: string; previous: number | null | undefined }[];
}

export type ListedCompetition = AdminCompetition & {
  country_id: string | null;
  /** Where it comes by country and name alone, which is what decides between two of one place. */
  by_name: number;
};

export type OrderSaved =
  /** `previous` is the list it replaced; `moved` counts the competitions whose place changed. */
  | { kind: 'saved'; previous: string[]; moved: number }
  /** Not the list the caller saw any more. */
  | { kind: 'stale' }
  | { kind: 'unchanged' }
  /** A competition that is not there. */
  | { kind: 'unknown' };

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/**
 * The competitions' order in the console (T-1162, D-154): the same write
 * `catalog.mjs --set-order` makes (T-504) -- `competition.display_order` and
 * an `audit_log` row `catalog.competition_order_set` on the competition --
 * with the administrator's reason and the place it had before (rule 10), in
 * one statement so the change and its record cannot part.
 *
 * With a language (T-1391, D-207), the same for that language's own order: a
 * row in `competition_display_order`, written or removed, and the audit row
 * carries the language beside the place, as `catalog.mjs --set-order
 * --locale` records it.
 */
@Injectable()
export class PostgresCompetitionOrderStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Every competition, in the order the scores page meets them: stated places first, then by country (international first) and name, as `fixtures/internal/arrange.ts` groups them. */
  async competitions(locale: string | null = null): Promise<AdminCompetition[]> {
    const all = await this.listed(locale);
    return all.map(({ country_id: _, by_name: __, ...competition }) => competition);
  }

  /** The same with the country's id, which is what a name is found by in another language. */
  async listed(
    locale: string | null,
    runner: Pick<PoolClient, 'query'> = this.pool,
  ): Promise<ListedCompetition[]> {
    const { rows } = await runner.query<ListedCompetition>(
      `SELECT c.id, c.name, c.short_name, co.id AS country_id, co.name AS country,
              CASE WHEN $1::text IS NULL THEN c.display_order ELSE o.position END AS display_order,
              c.is_active,
              (row_number() OVER (ORDER BY COALESCE(co.name, ''), c.name, c.id))::int AS by_name
         FROM competition c
         LEFT JOIN country co ON co.id = c.country_id
         LEFT JOIN competition_display_order o ON o.competition_id = c.id AND o.locale = $1
        ORDER BY 6 NULLS LAST, 8`,
      [locale],
    );
    return rows;
  }

  /** How many have a place in this order, of how many, and the first few by name. */
  async summary(
    locale: string | null,
    first: number,
  ): Promise<{ placed: number; total: number; first: ConsoleSiteNamed[] }> {
    const all = await this.listed(locale);
    const placed = all.filter((c) => c.display_order !== null);
    return {
      placed: placed.length,
      total: all.length,
      first: placed.slice(0, first).map(({ id, name }) => ({ id, name })),
    };
  }

  /** The newest change of this order; the rows of one save have one author and one instant. */
  async last(locale: string | null): Promise<LastOrderChange | null> {
    const { rows } = await this.pool.query<{
      id: string;
      by: string;
      at: Date;
      reason: string;
      recorded: boolean;
      previous: number | null;
    }>(
      `WITH newest AS (
         SELECT actor_id, created_at FROM audit_log
          WHERE action = '${ORDER_ACTION}' AND next ->> 'locale' IS NOT DISTINCT FROM $1
          ORDER BY created_at DESC, id DESC LIMIT 1
       )
       SELECT a.target_id AS id, u.username AS by, a.created_at AS at, a.reason,
              COALESCE(a.previous ? 'display_order', false) AS recorded,
              (a.previous ->> 'display_order')::int AS previous
         FROM newest n
         JOIN audit_log a ON a.actor_id = n.actor_id AND a.created_at = n.created_at
          AND a.action = '${ORDER_ACTION}' AND a.next ->> 'locale' IS NOT DISTINCT FROM $1
         JOIN user_account u ON u.id = a.actor_id`,
      [locale],
    );
    const one = rows[0];
    if (one === undefined) return null;
    return {
      by: one.by,
      at: one.at.toISOString(),
      reason: one.reason,
      moved: rows.map((row) => ({ id: row.id, previous: row.recorded ? row.previous : undefined })),
    };
  }

  /**
   * The whole order at once (T-2305): the list becomes places 1 to n and every
   * other competition loses its place, each change with its own audit row, on
   * the caller's client. Every competition is locked first, as `setOrder`
   * locks its one, so what is compared with `seen` is what is replaced.
   */
  async saveWithin(
    client: PoolClient,
    change: {
      locale: string | null;
      order: readonly string[];
      seen: readonly string[];
      actorId: string;
      reason: string;
    },
  ): Promise<OrderSaved> {
    await client.query(`SELECT 1 FROM competition ORDER BY id FOR NO KEY UPDATE`);
    const all = await this.listed(change.locale, client);
    const known = new Set(all.map((c) => c.id));
    if (change.order.some((id) => !known.has(id))) return { kind: 'unknown' };
    const previous = all.filter((c) => c.display_order !== null).map((c) => c.id);
    if (!sameList(previous, change.seen)) return { kind: 'stale' };
    if (sameList(previous, change.order)) return { kind: 'unchanged' };
    const next = new Map(change.order.map((id, index) => [id, index + 1]));
    const moved = all.filter((c) => (next.get(c.id) ?? null) !== c.display_order);
    const write =
      change.locale === null
        ? `written AS (
             UPDATE competition c SET display_order = m.next FROM moved m WHERE c.id = m.id
           )`
        : `removed AS (
             DELETE FROM competition_display_order o USING moved m
              WHERE m.next IS NULL AND o.competition_id = m.id AND o.locale = $6
           ), written AS (
             INSERT INTO competition_display_order (competition_id, locale, position)
             SELECT m.id, $6, m.next FROM moved m WHERE m.next IS NOT NULL
             ON CONFLICT (competition_id, locale)
             DO UPDATE SET position = EXCLUDED.position, updated_at = now()
           )`;
    await client.query(
      `WITH moved AS (
         SELECT * FROM unnest($1::uuid[], $2::smallint[], $3::smallint[]) AS m (id, previous, next)
       ), scope AS (
         SELECT CASE WHEN $6::text IS NULL THEN '{}'::jsonb
                     ELSE jsonb_build_object('locale', $6::text) END AS locale
       ), ${write}
       INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
       SELECT $4, '${ORDER_ACTION}', 'competition', m.id::text, $5,
              s.locale || jsonb_build_object('display_order', m.previous),
              s.locale || jsonb_build_object('display_order', m.next)
         FROM moved m, scope s`,
      [
        moved.map((c) => c.id),
        moved.map((c) => c.display_order),
        moved.map((c) => next.get(c.id) ?? null),
        change.actorId,
        change.reason,
        change.locale,
      ],
    );
    return { kind: 'saved', previous, moved: moved.length };
  }

  /**
   * Sets the place (or clears it with `null`) and records it. `null` when no
   * such competition exists. The previous place is read under the row's lock
   * in the same statement.
   */
  async setOrder(
    actorId: string,
    competitionId: string,
    order: number | null,
    reason: string,
    locale: string | null = null,
  ): Promise<{ previous: number | null; auditId: string } | null> {
    if (locale !== null) return this.setLocaleOrder(actorId, competitionId, order, reason, locale);
    const { rows } = await this.pool.query<{ previous: number | null; audit_id: string }>(
      `WITH before AS (
         SELECT id, display_order FROM competition WHERE id = $2 FOR UPDATE
       ), changed AS (
         UPDATE competition c SET display_order = $3
           FROM before b WHERE c.id = b.id
         RETURNING c.id
       ), recorded AS (
         INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
         SELECT $1, 'catalog.competition_order_set', 'competition', b.id::text, $4,
                jsonb_build_object('display_order', b.display_order),
                jsonb_build_object('display_order', $3::smallint)
           FROM before b JOIN changed ch ON ch.id = b.id
         RETURNING id
       )
       SELECT b.display_order AS previous, r.id AS audit_id FROM before b, recorded r`,
      [actorId, competitionId, order, reason],
    );
    const row = rows[0];
    return row === undefined ? null : { previous: row.previous, auditId: row.audit_id };
  }

  /**
   * A language's own place (D-207): the row written or removed and the audit
   * row, in one statement. The competition is locked by a statement before it:
   * the place is another table's row, and one read by the statement that
   * waited would be the place before the change it waited for.
   */
  private async setLocaleOrder(
    actorId: string,
    competitionId: string,
    order: number | null,
    reason: string,
    locale: string,
  ): Promise<{ previous: number | null; auditId: string } | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT 1 FROM competition WHERE id = $1 FOR NO KEY UPDATE`, [
        competitionId,
      ]);
      const { rows } = await client.query<{ previous: number | null; audit_id: string }>(
        `WITH before AS (
         SELECT c.id,
                (SELECT o.position FROM competition_display_order o
                  WHERE o.competition_id = c.id AND o.locale = $5) AS position
           FROM competition c WHERE c.id = $2
       ), removed AS (
         DELETE FROM competition_display_order o
          USING before b
          WHERE $3::smallint IS NULL AND o.competition_id = b.id AND o.locale = $5
         RETURNING o.competition_id
       ), written AS (
         INSERT INTO competition_display_order (competition_id, locale, position)
         SELECT b.id, $5, $3::smallint FROM before b WHERE $3::smallint IS NOT NULL
         ON CONFLICT (competition_id, locale)
         DO UPDATE SET position = EXCLUDED.position, updated_at = now()
         RETURNING competition_id
       ), recorded AS (
         INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
         SELECT $1, 'catalog.competition_order_set', 'competition', b.id::text, $4,
                jsonb_build_object('locale', $5::text, 'display_order', b.position),
                jsonb_build_object('locale', $5::text, 'display_order', $3::smallint)
           FROM before b
         RETURNING id
       )
       SELECT b.position AS previous, r.id AS audit_id FROM before b, recorded r`,
        [actorId, competitionId, order, reason, locale],
      );
      await client.query('COMMIT');
      const row = rows[0];
      return row === undefined ? null : { previous: row.previous, auditId: row.audit_id };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
