import type { Pool } from 'pg';

/**
 * Takes away the news sources a spec made, with the articles that go with them,
 * and the stories nothing is left in. Those alone: a spec that deleted every
 * story without an article took away the one another spec, beside it on the same
 * database, had just made and not yet put its article in (T-2485).
 */
export async function deleteNewsSources(pool: Pool, sources: readonly string[]): Promise<void> {
  const { rows } = await pool.query<{ story_id: string }>(
    `SELECT DISTINCT a.story_id FROM article a JOIN news_source n ON n.id = a.source_id
      WHERE n.id = ANY ($1::uuid[]) OR n.via_source_id = ANY ($1::uuid[])`,
    [sources],
  );
  await pool.query('DELETE FROM news_source WHERE id = ANY ($1::uuid[])', [sources]);
  await pool.query(
    `DELETE FROM story s WHERE s.id = ANY ($1::uuid[])
        AND NOT EXISTS (SELECT 1 FROM article a WHERE a.story_id = s.id)`,
    [rows.map((row) => row.story_id)],
  );
}
