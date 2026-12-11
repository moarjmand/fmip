import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * T-2100: every key a condition writes must pass the database's
 * `watchdog_condition_key` check, or every tick throws before it records
 * anything. That happened twice (T-1165's `candidate:<version>`, T-2070's
 * `http_5xx`), each time unnoticed for days, because the specs never write
 * through the real constraint. This spec reads the newest form of the check
 * from the migrations and every key from `internal/conditions.ts`.
 */

const MIGRATIONS = join(__dirname, '..', '..', '..', '..', '..', 'packages', 'db', 'migrations');
const CONDITIONS = join(__dirname, 'internal', 'conditions.ts');

/** Sample values for the part of a templated key after its colon. */
const SUFFIXES: Record<string, string> = {
  ingest: 'post_match',
  jobs: 'ingestion-live',
  backlog: 'box-score-feed',
  candidate: 'dixon-coles-elo@0.8.0',
  delivery: 'email',
};

function newestKeyCheck(): RegExp {
  const files = readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  let found: string | null = null;
  for (const file of files) {
    const up = readFileSync(join(MIGRATIONS, file), 'utf8').split('-- Down Migration')[0] ?? '';
    const match = /watchdog_condition_key CHECK \(key ~ '([^']+)'\)/.exec(up);
    if (match?.[1] !== undefined) found = match[1];
  }
  if (found === null) throw new Error('no migration defines watchdog_condition_key');
  return new RegExp(found);
}

function conditionKeys(): string[] {
  const source = readFileSync(CONDITIONS, 'utf8');
  const keys = new Set<string>();
  for (const m of source.matchAll(/key(?: =|:) '([^']+)'/g)) keys.add(m[1] as string);
  for (const m of source.matchAll(/key(?: =|:) `([a-z0-9_]+):\$\{/g)) {
    const prefix = m[1] as string;
    const suffix = SUFFIXES[prefix];
    if (suffix === undefined) throw new Error(`no sample suffix for the key ${prefix}:<...>`);
    keys.add(`${prefix}:${suffix}`);
  }
  return [...keys].sort();
}

describe('watchdog condition keys and the database check (T-2100)', () => {
  const check = newestKeyCheck();
  const keys = conditionKeys();

  it('finds the keys, including the one with a digit', () => {
    expect(keys).toContain('http_5xx');
    expect(keys).toContain('candidate:dixon-coles-elo@0.8.0');
    expect(keys.length).toBeGreaterThan(15);
  });

  it.each(keys)('%s passes watchdog_condition_key', (key) => {
    expect(check.test(key)).toBe(true);
  });
});
