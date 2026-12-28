/**
 * What `LIKE` is given for "starts with this query" (T-2406): the query's own
 * `%`, `_` and `\` mean themselves. Unescaped, two percent signs start every
 * headline there is, and each of those stories is then resolved and scored.
 *
 * Escaped after `search_key`, not before: the key folds full-width forms, so a
 * full-width percent sign becomes a plain one there. `key` is SQL: written out
 * with its parameter it stays a constant to the planner, which the trigram
 * indexes need.
 */
export const prefixOf = (key: string): string =>
  `regexp_replace(${key}, '([\\\\%_])', '\\\\\\1', 'g') || '%'`;
