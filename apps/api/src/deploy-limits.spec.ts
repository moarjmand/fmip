import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Container limits and log rotation in the production compose file (T-2021,
// D-490). Read line by line, like deploy-env.spec.ts, so no YAML parser is
// needed: a service is a two-space `name:` line under `services:`, its keys
// are four-space lines, and the Postgres settings are `- name=value` lines.

const ROOT = join(__dirname, '..', '..', '..');
const text = readFileSync(join(ROOT, 'deploy', 'docker-compose.prod.yml'), 'utf8');

/** Each service's own lines, by name. */
function services(): Map<string, string[]> {
  const lines = text.split('\n');
  const start = lines.indexOf('services:');
  const end = lines.findIndex((line, i) => i > start && /^[a-z]/.test(line));
  const found = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of lines.slice(start + 1, end === -1 ? undefined : end)) {
    const m = /^ {2}([a-z][a-z0-9-]*):\s*$/.exec(line);
    if (m) found.set(m[1]!, (current = []));
    else current?.push(line);
  }
  return found;
}

/** A service's four-space key, e.g. `mem_limit`. */
function key(block: string[], name: string): string | undefined {
  const line = block.find((l) => l.startsWith(`    ${name}:`));
  return line?.slice(`    ${name}:`.length).trim();
}

/** A size such as `512MB`, `256mb`, `1536m` or `${X:-768m}`, in MB. */
function mb(value: string | undefined): number {
  const m = /(\d+)\s*([mg])b?\}?$/i.exec(value ?? '');
  if (!m) throw new Error(`not a size: ${value}`);
  return Number(m[1]) * (m[2]!.toLowerCase() === 'g' ? 1024 : 1);
}

/** A Postgres `-c name=value` setting from the postgres service's command. */
function pg(name: string): number {
  const line = services()
    .get('postgres')!
    .find((l) => l.trim().startsWith(`- ${name}=`));
  return mb(line?.split('=')[1]);
}

const LONG_RUNNING = ['caddy', 'postgres', 'redis', 'model', 'api', 'web'];

describe('the production compose file: limits and log rotation (T-2021)', () => {
  it('rotates the logs of every service, 5 files of 10 MB', () => {
    expect(text).toMatch(
      /x-logging: &logging\n {2}driver: json-file\n {2}options:\n {4}max-size: '10m'\n {4}max-file: '5'/,
    );
    for (const [name, block] of services()) {
      expect(key(block, 'logging'), name).toBe('*logging');
    }
  });

  it('gives every long-running service a memory limit', () => {
    const all = services();
    for (const name of LONG_RUNNING) {
      expect(key(all.get(name)!, 'mem_limit'), name).toBeDefined();
    }
  });

  it('caps the CPU of api, web and model only, so half a core is always left', () => {
    const all = services();
    expect(Number(key(all.get('api')!, 'cpus'))).toBeLessThanOrEqual(1.5);
    expect(Number(key(all.get('web')!, 'cpus'))).toBeLessThanOrEqual(1.5);
    expect(Number(key(all.get('model')!, 'cpus'))).toBeLessThanOrEqual(1.5);
    for (const name of ['postgres', 'caddy', 'redis']) {
      expect(key(all.get(name)!, 'cpus'), name).toBeUndefined();
    }
  });

  it("holds Postgres's own peak inside its limit", () => {
    const postgres = services().get('postgres')!;
    const limit = mb(key(postgres, 'mem_limit'));
    const shm = mb(key(postgres, 'shm_size'));
    // Thirty backends (two api pools of ten during a rollout, the model,
    // backups, psql) each sorting or hashing at twice work_mem; three
    // autovacuum workers.
    const peak =
      pg('shared_buffers') + shm + 3 * pg('autovacuum_work_mem') + 30 * 2 * pg('work_mem');
    expect(peak).toBe(1440);
    expect(limit).toBeGreaterThan(peak);
  });

  it("keeps Redis's maxmemory at half its limit, never evicting a key", () => {
    const redis = services().get('redis')!;
    const command = redis.join('\n');
    expect(command).toContain("'noeviction'");
    const max = /'--maxmemory',\s*'(\d+mb)'/.exec(command)?.[1];
    expect(mb(max) * 2).toBeLessThanOrEqual(mb(key(redis, 'mem_limit')));
  });

  it("lets a lab run name the model's limit, 768 MB unless it does", () => {
    expect(key(services().get('model')!, 'mem_limit')).toBe('${MODEL_MEM_LIMIT:-768m}');
  });
});
