import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WATCHED_QUEUES } from './internal/probes';

/**
 * T-2263: a queue added to the API and forgotten here fails unseen. Eight of
 * seventeen were (settlement and the social posts among them) until someone
 * counted. This spec counts: it reads every module's source for the queues
 * it names and the workers it starts.
 */

const MODULES = join(__dirname, '..');

const sources = readdirSync(MODULES, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
  .map((file) => ({ file, text: readFileSync(join(MODULES, file), 'utf8') }));

const declared = sources.flatMap(({ text }) =>
  [...text.matchAll(/\bconst \w+_QUEUE\b[^=;]*=\s*'([^']+)'/g)].map((m) => m[1] as string),
);

describe('the watchdog watches every queue the API works (T-2263)', () => {
  it('names each declared queue once, and no other', () => {
    expect(declared.length).toBeGreaterThan(10);
    expect([...WATCHED_QUEUES].sort()).toEqual([...declared].sort());
  });

  it('every worker is started in a file that names its queue by such a constant', () => {
    const workers = sources.filter(({ text }) => /new Worker\b/.test(text));
    expect(workers.length).toBeGreaterThan(10);
    const unnamed = workers.filter(({ text }) => !/\b[A-Z_]+_QUEUE\b/.test(text));
    expect(unnamed.map(({ file }) => file)).toEqual([]);
    // A second worker in such a file, its queue written as a bare string, would slip past.
    const bare = workers.filter(({ text }) => /new Worker(?:<[^(]*>)?\(\s*['"`]/.test(text));
    expect(bare.map(({ file }) => file)).toEqual([]);
  });

  it('settlement and the social posts are among them', () => {
    expect(WATCHED_QUEUES).toEqual(expect.arrayContaining(['settlement', 'social-publishing']));
  });
});
