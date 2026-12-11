/**
 * The article a reader is shown for a story, as `story_shown_article()`
 * picks it (D-178, T-1457; a hidden story shows none), written out as an SQL
 * expression (T-2068).
 *
 * The function has subqueries in its body, so Postgres never inlines it: a
 * list that joins its articles by the function calls it once per story as a
 * separate statement. On a team's news (about 2,700 stories) that cost
 * 1.3 s; written out, the planner runs the same subqueries inside the query,
 * about 80 ms. The text is the function's body with its parameters
 * replaced; `shown-article.spec.ts` checks the two agree on every case.
 *
 * `story`, `promoted` and `locale` are SQL expressions (a column, or a
 * placeholder such as `$1::text`); each may be repeated.
 */
export function shownArticleSql(story: string, promoted: string, locale: string): string {
  return `CASE
      WHEN EXISTS (SELECT 1 FROM story_hidden shown_h WHERE shown_h.story_id = ${story}) THEN NULL
      WHEN ${locale} IS NULL THEN ${promoted}
      ELSE (
        SELECT shown_a.id
          FROM article shown_a
          JOIN news_source shown_src ON shown_src.id = shown_a.source_id
         WHERE shown_a.story_id = ${story}
           AND news_visible_to(shown_src.same_language_only, shown_src.language, ${locale})
           AND (shown_a.id = ${promoted} OR shown_src.dropped_at IS NULL)
         ORDER BY (shown_a.id = ${promoted}) DESC, shown_a.fetched_at DESC, shown_a.id
         LIMIT 1)
    END`;
}
