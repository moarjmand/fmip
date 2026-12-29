import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * The raw reads of a table in the code, by file and line (T-2355, T-2442). Two
 * specs hold the reads they find to a list with a reason for each: who predicts
 * (`people-only-reads.spec.ts`) and what the crew does (`crew-reads.spec.ts`).
 */

export const ROOT = join(__dirname, '..', '..', '..', '..');
/** Where a query on the live database may be written: the API, its deploy, the agents' measures, the operator's tools and jobs. */
export const PLACES = [
  'apps/api/src',
  'apps/api/scripts',
  'deploy',
  '.claude/skills',
  'packages/db/scripts',
  'scripts',
];
const WRITTEN_IN = /\.(ts|mjs|js|sql|sh|py)$/;
const NOT_READ = new Set(['node_modules', 'dist', 'data', 'testing']);

/**
 * A table read after one of `words`, or after a comma where it has a letter or
 * two for a name. A `DELETE FROM` is a write.
 */
export const after = (words: string, table: string): RegExp =>
  new RegExp(
    `(?:(?<!DELETE\\s+)\\b(?:${words})\\s+\\(?(?:ONLY\\s+)?|,\\s*(?=\\S+\\s+(?:AS\\s+)?[a-z]{1,2}\\b))` +
      `(?:public\\.)?"?${table}\\b`,
    'gi',
  );
const blank = (text: string): string => text.replace(/[^\n]/g, ' ');

/** The code alone, every line where it was: a comment may quote a query. */
function code(file: string, source: string): string {
  if (file.endsWith('.sql')) return source.replace(/--[^\n]*/g, blank);
  if (/\.(sh|py)$/.test(file)) return source.replace(/^\s*#[^\n]*/gm, blank);
  return source.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/^\s*\/\/[^\n]*/gm, blank);
}

export interface Read<T extends string = string> {
  file: string;
  table: T;
  line: number;
}

export function readsOf<T extends string>(
  file: string,
  source: string,
  patterns: Readonly<Record<T, RegExp>>,
): Read<T>[] {
  const text = code(file, source);
  return (Object.keys(patterns) as T[]).flatMap((table) =>
    [...text.matchAll(patterns[table])].map((found) => ({
      file,
      table,
      line: text.slice(0, found.index).split('\n').length,
    })),
  );
}

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return NOT_READ.has(entry.name) ? [] : files(join(dir, entry.name));
    return WRITTEN_IN.test(entry.name) && !/\.(?:spec|test)\.\w+$/.test(entry.name)
      ? [join(dir, entry.name)]
      : [];
  });
}

/** Every file a query may be written in. */
export const queryFiles = (): string[] => PLACES.flatMap((place) => files(join(ROOT, place)));

/** Every read of the whole tree, each by its path from the root of the repository. */
export const allReads = <T extends string>(patterns: Readonly<Record<T, RegExp>>): Read<T>[] =>
  queryFiles().flatMap((path) =>
    readsOf(relative(ROOT, path).split(sep).join('/'), readFileSync(path, 'utf8'), patterns),
  );

/** What differs from the list, in words: the file, and the lines to look at. */
export function complaints(
  reads: Read[],
  listed: readonly (readonly [file: string, table: string, count: number, ...rest: unknown[]])[],
  instead: string,
): string[] {
  const key = (file: string, table: string) => `${file} ${table}`;
  const found = new Map<string, number[]>();
  for (const read of reads) {
    const at = key(read.file, read.table);
    found.set(at, [...(found.get(at) ?? []), read.line]);
  }
  const wrong: string[] = [];
  for (const [at, lines] of found) {
    const row = listed.find(([file, table]) => key(file, table) === at);
    if (row?.[2] === lines.length) continue;
    wrong.push(
      `${at}: ${String(lines.length)} raw reads (lines ${lines.join(', ')}), ${String(row?.[2] ?? 0)} listed. ${instead}`,
    );
  }
  for (const [file, table] of listed) {
    if (!found.has(key(file, table)))
      wrong.push(`${key(file, table)}: listed, and no longer there.`);
  }
  return wrong.sort();
}
