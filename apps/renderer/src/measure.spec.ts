import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { byteCount, startMeasure, usageUsec } from './measure.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const cgroup = (cpu: string | null, memory: string | null): string => {
  const dir = mkdtempSync(join(tmpdir(), 'measure-'));
  dirs.push(dir);
  if (cpu !== null) writeFileSync(join(dir, 'cpu.stat'), cpu);
  if (memory !== null) writeFileSync(join(dir, 'memory.current'), memory);
  return dir;
};

describe("a render's measure (T-2146)", () => {
  it('reads usage_usec and a byte count, and nothing else', () => {
    expect(usageUsec('usage_usec 123456\nuser_usec 100\nsystem_usec 23\n')).toBe(123456);
    expect(usageUsec('user_usec 100\n')).toBeNull();
    expect(byteCount('734003200\n')).toBe(734003200);
    expect(byteCount('max\n')).toBeNull();
  });

  it('counts the CPU used meanwhile and the highest memory seen', async () => {
    const dir = cgroup('usage_usec 1000000\n', '100\n');
    const measure = await startMeasure(dir, 5);
    writeFileSync(join(dir, 'memory.current'), '900\n');
    // Many short waits, not one: a sample's read needs turns of the event loop, and on a
    // loaded machine one wait of 30 ms can end before the sampler has had any (T-2337).
    for (let turn = 0; turn < 40; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    writeFileSync(join(dir, 'memory.current'), '300\n');
    writeFileSync(join(dir, 'cpu.stat'), 'usage_usec 3500000\n');
    const figures = await measure.stop();
    expect(figures.cpu_ms).toBe(2500);
    expect(figures.peak_memory_bytes).toBe(900);
    expect(figures.render_ms).toBeGreaterThanOrEqual(25);
  });

  it('says null for what the container does not expose, never a guess', async () => {
    const figures = await (await startMeasure(cgroup(null, null), 5)).stop();
    expect(figures.cpu_ms).toBeNull();
    expect(figures.peak_memory_bytes).toBeNull();
    expect(figures.render_ms).toBeGreaterThanOrEqual(0);
  });
});
