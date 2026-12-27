import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * What the page of competitors must never do (D-620). Every site and network
 * on it forbids copying by a program, so a picture is a person's own; and a
 * picture is another's work, so its files are in no backup and end on a day.
 */
const ROOT = join(__dirname, '..', '..', '..', '..', '..');
const read = (...path: string[]): string => readFileSync(join(ROOT, ...path), 'utf8');

const sources = (folder: string): { name: string; text: string }[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sources(join(folder, entry.name))
      : /\.ts$/.test(entry.name) && !/\.spec\.ts$/.test(entry.name)
        ? [{ name: entry.name, text: readFileSync(join(folder, entry.name), 'utf8') }]
        : [],
  );

describe('the competitors module', () => {
  it('opens no address: it has no client and starts no program', () => {
    const files = sources(__dirname);
    expect(files.length).toBeGreaterThan(8);
    for (const { name, text } of files) {
      const imports = [...text.matchAll(/from '([^']+)'/g)].map((found) => found[1]!);
      expect(
        imports.filter((from) =>
          /^(node:)?(https?|http2|net|tls|dgram|child_process|worker_threads)$|undici|axios|got\b|puppeteer|playwright|webpush|telegram/.test(
            from,
          ),
        ),
        name,
      ).toEqual([]);
      expect(text, name).not.toMatch(/\bfetch\(|\bimport\(|\brequire\(/);
    }
  });

  it('keeps its pictures on a volume of their own in both compose files', () => {
    for (const file of [['docker-compose.yml'], ['deploy', 'docker-compose.prod.yml']]) {
      const text = read(...file);
      expect(text).toContain('      COMPETITOR_DIR: /data/competitors\n');
      expect(text).toContain('      - competitor-pictures:/data/competitors\n');
      expect(text).toMatch(/^ {2}competitor-pictures:$/m);
    }
    expect(read('apps', 'api', 'Dockerfile')).toContain(
      'mkdir -p /data/competitors && chown node:node /data/competitors',
    );
  });

  it('is in no backup', () => {
    const folder = join(ROOT, 'scripts', 'backup');
    for (const name of readdirSync(folder)) {
      const text = readFileSync(join(folder, name), 'utf8');
      expect(text, name).not.toMatch(/competitor-pictures|\/data\/competitors|COMPETITOR_DIR/);
      // Nor every volume of the project at once.
      expect(text, name).not.toMatch(/docker volume ls/);
    }
  });
});
