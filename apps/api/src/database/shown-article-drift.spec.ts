import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { shownArticleSql } from './shown-article';

/**
 * `shownArticleSql` is `story_shown_article()`'s body written out (T-2068), and
 * nothing ties the two but this test (T-2071): it reads the newest definition
 * of the function in `packages/db/migrations` (each file's up part, in the
 * order the migrations run) and compares its body with the expression, with
 * comments, whitespace and the expression's own table aliases normalised. A
 * migration that changes the function fails CI here until the expression
 * follows it; `shown-article.spec.ts` checks the two agree on rows.
 */
const MIGRATIONS = join(__dirname, '..', '..', '..', '..', 'packages', 'db', 'migrations');
const DEFINITION =
  /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+story_shown_article\s*\([^)]*\)[\s\S]*?AS\s+\$\$([\s\S]*?)\$\$/gi;

/** The body of the last `CREATE OR REPLACE FUNCTION story_shown_article` the migrations run. */
function newestBody(): { file: string; body: string } {
  let newest: { file: string; body: string } | null = null;
  for (const file of readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    const up =
      readFileSync(join(MIGRATIONS, file), 'utf8').split(/^--\s*Down Migration/im)[0] ?? '';
    for (const match of up.matchAll(DEFINITION)) newest = { file, body: match[1] ?? '' };
  }
  if (newest === null) throw new Error('no migration defines story_shown_article');
  return newest;
}

/** Comments dropped, whitespace collapsed and trimmed around brackets and commas. */
function normalise(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*([(),])\s*/g, '$1')
    .trim()
    .toLowerCase();
}

/** The expression's aliases, chosen not to clash with the outer query's, back to the function's. */
function functionAliases(sql: string): string {
  return sql
    .replace(/\bshown_h\b/g, 'h')
    .replace(/\bshown_a\b/g, 'a')
    .replace(/\bshown_src\b/g, 'src');
}

describe('story_shown_article and shownArticleSql stay the same rule (T-2071)', () => {
  it('the newest migration body is the expression, aliases and whitespace aside', () => {
    const { file, body } = newestBody();
    const fromMigration = normalise(body).replace(/^select /, '');
    const fromCode = normalise(
      functionAliases(shownArticleSql('p_story', 'p_promoted', 'p_locale')),
    );
    expect(
      fromCode,
      `${file} defines story_shown_article differently from apps/api/src/database/shown-article.ts: change the expression to follow it`,
    ).toBe(fromMigration);
  });

  it('notices a change: a body with one more condition does not compare equal', () => {
    const { body } = newestBody();
    const changed = body.replace('LIMIT 1', 'AND a.retracted_at IS NULL LIMIT 1');
    expect(normalise(changed).replace(/^select /, '')).not.toBe(
      normalise(functionAliases(shownArticleSql('p_story', 'p_promoted', 'p_locale'))),
    );
  });
});
