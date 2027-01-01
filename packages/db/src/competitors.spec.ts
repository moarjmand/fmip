import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * The page of competitors in the database (T-2371, D-620): what holds whoever
 * writes the next query, and what the page starts with.
 */
const DATABASE_URL = process.env['DATABASE_URL'];

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('competitors', () => {
  let client: Client;
  let person: string;
  let page: string;

  beforeAll(async () => {
    client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
  });
  afterAll(async () => {
    await client.end();
  });
  beforeEach(async () => {
    await client.query('BEGIN');
    person = await one(
      `INSERT INTO console_user (username, display_name, password_hash)
       VALUES ('competitor_spec', 'Spec', 'x') RETURNING id`,
    );
    const competitor = await one(
      `INSERT INTO competitor (name, field) VALUES ('Spec rival', 'scores') RETURNING id`,
    );
    page = await one(
      `INSERT INTO competitor_page (competitor_id, kind, topic, url)
       VALUES ($1, 'site', 'home', 'https://rival.example.com/') RETURNING id`,
      [competitor],
    );
  });
  afterEach(async () => {
    await client.query('ROLLBACK');
  });

  async function one(sql: string, values: unknown[] = []): Promise<string> {
    const { rows } = await client.query<{ id: string }>(sql, values);
    return rows[0]!.id;
  }
  /** A picture seen today, its columns changed as asked. */
  const picture = (changed: Record<string, unknown> = {}): Promise<string> => {
    const row = {
      page_id: page,
      device: 'phone',
      seen_on: new Date(),
      note: 'The first screen',
      added_by: person,
      expires_on: new Date(Date.now() + 90 * 86_400_000),
      byte_size: 1000,
      width: 1080,
      height: 7000,
      sha256: 'a'.repeat(64),
      thumb_byte_size: 100,
      thumb_width: 480,
      thumb_height: 600,
      ...changed,
    };
    const names = Object.keys(row);
    return one(
      `INSERT INTO competitor_picture (${names.join(', ')})
       VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      Object.values(row),
    );
  };
  /** The constraint that refuses, the transaction kept. */
  async function refusal(work: () => Promise<unknown>): Promise<string | undefined> {
    await client.query('SAVEPOINT s');
    try {
      await work();
      return 'nothing refused';
    } catch (error) {
      return (error as { constraint?: string }).constraint;
    } finally {
      await client.query('ROLLBACK TO SAVEPOINT s');
    }
  }

  it('takes no picture of a page that is a link only, and makes none a link while it holds one', async () => {
    const id = await picture();
    const linkOnly = () =>
      client.query(`UPDATE competitor_page SET mode = 'link_only' WHERE id = $1`, [page]);
    expect(await refusal(linkOnly)).toBe('competitor_page_link_only');
    await client.query(
      `UPDATE competitor_picture SET removed_at = now(), removed_by = $2, removed_why = 'x'
        WHERE id = $1`,
      [id, person],
    );
    await linkOnly();
    expect(await refusal(() => picture({ sha256: 'b'.repeat(64) }))).toBe(
      'competitor_picture_link_only',
    );
  });

  it('keeps no picture past 180 days, none of a day to come, and one of a kind', async () => {
    const days = (count: number) => new Date(Date.now() + count * 86_400_000);
    await picture();
    expect(await refusal(() => picture())).toBe('competitor_picture_once');
    expect(await refusal(() => picture({ sha256: 'b'.repeat(64), expires_on: days(182) }))).toBe(
      'competitor_picture_expires',
    );
    expect(
      await refusal(() =>
        picture({ sha256: 'b'.repeat(64), seen_on: days(3), expires_on: days(5) }),
      ),
    ).toBe('competitor_picture_seen');
  });

  it('says who took a picture away and why, or that its day came', async () => {
    const id = await picture();
    const end = (by: string | null, why: string | null) =>
      client.query(
        `UPDATE competitor_picture SET removed_at = now(), removed_by = $2, removed_why = $3
          WHERE id = $1`,
        [id, by, why],
      );
    expect(await refusal(() => end(person, null))).toBe('competitor_picture_removed');
    expect(await refusal(() => end(person, ' '))).toBe('competitor_picture_removed');
    await end(null, 'expired');
  });

  it('opens only a named https host', async () => {
    const url = (value: string) =>
      refusal(() =>
        client.query(`UPDATE competitor_page SET url = $2 WHERE id = $1`, [page, value]),
      );
    for (const bad of [
      'http://rival.example.com/',
      'javascript:alert(1)',
      'https://127.0.0.1/',
      'https://localhost/',
      'https://a@rival.example.com/',
      'https://rival.example.com:8080/',
      'https://rival.example.com/a b',
    ])
      expect(await url(bad), bad).toBe('competitor_page_url_check');
  });

  it('starts with us and our rivals; every page may hold pictures, and one whose terms limit a copy says so', async () => {
    const { rows } = await client.query<{ name: string; is_us: boolean; pages: number }>(
      `SELECT c.name, c.is_us, count(p.*)::int AS pages
         FROM competitor c JOIN competitor_page p ON p.competitor_id = c.id AND p.created_by IS NULL
        WHERE c.created_by IS NULL AND c.name <> 'Spec rival' GROUP BY c.id`,
    );
    expect(rows).toHaveLength(19);
    expect(rows.filter((row) => row.is_us).map((row) => row.name)).toEqual(['Stadiomind']);
    const seeded = `p.created_by IS NULL AND EXISTS (SELECT 1 FROM competitor c
      WHERE c.id = p.competitor_id AND c.created_by IS NULL AND c.name <> 'Spec rival')`;
    // The maintainer's decision (D-663): none of the first pages is a link alone.
    const links = await client.query(
      `SELECT p.url FROM competitor_page p WHERE p.mode = 'link_only' AND ${seeded}`,
    );
    expect(links.rows).toEqual([]);
    // What the terms say stays, with who decided beside it, on exactly the pages they limit.
    const wrong = await client.query(
      `SELECT p.url FROM competitor_page p JOIN competitor c ON c.id = p.competitor_id
        WHERE ${seeded}
          AND (p.terms_note LIKE '%مسئولیت%') IS DISTINCT FROM
              (CASE WHEN p.kind = 'x' OR p.url LIKE 'https://apps.apple.com/%'
                      OR (p.kind = 'site' AND c.name IN
                          ('FotMob', 'OneFootball', 'BBC Sport', 'ESPN', 'Flashscore', 'Superbru',
                           'Sports Mole', 'GOAL', '365Scores', 'Forebet', 'WhoScored'))
                    THEN true END)`,
    );
    expect(wrong.rows).toEqual([]);
    const said = await client.query<{ pages: number; audited: number; kept: number }>(
      `SELECT count(DISTINCT p.id)::int AS pages, count(a.id)::int AS audited,
              count(*) FILTER (WHERE starts_with(p.terms_note, a.previous->>'terms_note'))::int AS kept
         FROM competitor_page p
         LEFT JOIN console_audit a ON a.target_type = 'competitor_page' AND a.target_id = p.id::text
              AND a.action = 'competitor.page_changed' AND a.next->>'mode' = 'by_hand'
              AND a.previous->>'mode' = 'link_only' AND a.reason LIKE '%D-663%'
        WHERE p.terms_note LIKE '%مسئولیت%' AND ${seeded}`,
    );
    // The other eight of the thirty said "a link alone", which is no longer so.
    expect(said.rows).toEqual([{ pages: 65, audited: 65, kept: 22 }]);
    const untrue = await client.query(
      `SELECT 1 FROM competitor_page WHERE terms_note LIKE '%فقط لینک%'`,
    );
    expect(untrue.rowCount).toBe(0);
  });
});
