import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';

/**
 * What one render cost the container (T-2146, D-522): its wall time, the CPU
 * time the whole container used meanwhile (`cpu.stat`'s `usage_usec`, so the
 * browser's processes count too), and the most memory it held (`memory.current`
 * sampled while it ran). Read from cgroup v2, which Docker gives a container;
 * a figure that cannot be read is null, never a guess (CLAUDE.md rule 3). The
 * worker renders one clip at a time, so the container's figures are the clip's.
 */
export type RenderMeasure = {
  render_ms: number;
  cpu_ms: number | null;
  peak_memory_bytes: number | null;
};

export const CGROUP_DIR = '/sys/fs/cgroup';

/** `usage_usec` from a cgroup v2 `cpu.stat`, or null. */
export function usageUsec(cpuStat: string): number | null {
  const match = /^usage_usec (\d+)$/m.exec(cpuStat);
  return match === null ? null : Number(match[1]);
}

/** A cgroup file holding one byte count (`memory.current`), or null. */
export function byteCount(text: string): number | null {
  const value = text.trim();
  return /^\d+$/.test(value) ? Number(value) : null;
}

const read = async <T>(path: string, parse: (text: string) => T | null): Promise<T | null> => {
  try {
    return parse(await readFile(path, 'utf8'));
  } catch {
    return null;
  }
};

/**
 * Starts measuring; `stop` answers the figures. Memory is sampled every
 * `everyMs`; the sampling timer never keeps the process alive.
 */
export async function startMeasure(
  dir: string = CGROUP_DIR,
  everyMs = 500,
): Promise<{ stop(): Promise<RenderMeasure> }> {
  const started = performance.now();
  const cpuBefore = await read(`${dir}/cpu.stat`, usageUsec);
  let peak = await read(`${dir}/memory.current`, byteCount);
  const sample = async () => {
    const now = await read(`${dir}/memory.current`, byteCount);
    if (now !== null) peak = peak === null ? now : Math.max(peak, now);
  };
  const timer = setInterval(() => void sample(), everyMs);
  timer.unref();
  return {
    async stop() {
      clearInterval(timer);
      await sample();
      const cpuAfter = await read(`${dir}/cpu.stat`, usageUsec);
      return {
        render_ms: Math.round(performance.now() - started),
        cpu_ms:
          cpuBefore === null || cpuAfter === null || cpuAfter < cpuBefore
            ? null
            : Math.round((cpuAfter - cpuBefore) / 1000),
        peak_memory_bytes: peak,
      };
    },
  };
}
