import { readFile, statfs } from 'node:fs/promises';
import type { ServerAmount } from '@fmip/contracts';

/**
 * The host's figures as the kernel states them (T-2274, D-566). A container
 * sees its host's `/proc/stat`, `/proc/meminfo`, `/proc/loadavg`,
 * `/proc/diskstats`, `/proc/uptime` and `/proc/pressure`, so the API needs no
 * Docker socket and no agent on the machine. The parsers are pure: text in,
 * figures out, and `null` for text that does not say (rule 3). On a machine
 * without `/proc` every figure is `null`.
 */

/** The counters of `/proc/stat`'s first line, in ticks since the start. */
export interface CpuTicks {
  total: number;
  idle: number;
  steal: number;
}

export function parseCpu(text: string): (CpuTicks & { cores: number }) | null {
  const first = /^cpu\s+(.+)$/m.exec(text)?.[1];
  if (first === undefined) return null;
  const n = first.trim().split(/\s+/).map(Number);
  // user nice system idle iowait irq softirq steal; guest is already in user.
  const ticks = n.slice(0, 8);
  if (ticks.length < 5 || ticks.some((v) => !Number.isFinite(v))) return null;
  return {
    total: ticks.reduce((sum, v) => sum + v, 0),
    idle: (ticks[3] ?? 0) + (ticks[4] ?? 0),
    steal: ticks[7] ?? 0,
    cores: (text.match(/^cpu\d+\s/gm) ?? []).length,
  };
}

const share = (part: number, whole: number): number =>
  Math.round(Math.min(100, Math.max(0, (100 * part) / whole)) * 10) / 10;

/** What the processors did between two readings, in percent of all cores. */
export function cpuBetween(
  before: CpuTicks,
  after: CpuTicks,
): { used: number; steal: number } | null {
  const total = after.total - before.total;
  // No time passed, or the counters began again: nothing to say.
  if (total <= 0) return null;
  return {
    used: share(total - (after.idle - before.idle), total),
    steal: share(after.steal - before.steal, total),
  };
}

/** `/proc/meminfo`: in use is what the kernel could not give to a new process. */
export function parseMemory(
  text: string,
): { memory: ServerAmount; swap: ServerAmount | null } | null {
  const kb = (name: string): number | null => {
    const found = new RegExp(`^${name}:\\s+(\\d+) kB$`, 'm').exec(text)?.[1];
    return found === undefined ? null : Number(found) * 1024;
  };
  const total = kb('MemTotal');
  const available = kb('MemAvailable');
  if (total === null || available === null || total === 0) return null;
  const swapTotal = kb('SwapTotal');
  const swapFree = kb('SwapFree');
  return {
    memory: { used: Math.max(0, total - available), total },
    swap:
      swapTotal === null || swapFree === null
        ? null
        : { used: Math.max(0, swapTotal - swapFree), total: swapTotal },
  };
}

export function parseLoad(text: string): [number, number, number] | null {
  const n = text.trim().split(/\s+/).slice(0, 3).map(Number);
  const [a, b, c] = n;
  if (a === undefined || b === undefined || c === undefined) return null;
  return n.every(Number.isFinite) ? [a, b, c] : null;
}

const SECTOR_BYTES = 512;
/** Whole disks only: a partition's traffic is already in its disk's. */
const WHOLE_DISK = /^(sd[a-z]+|vd[a-z]+|xvd[a-z]+|nvme\d+n\d+|mmcblk\d+)$/;

/** Bytes read and written by the machine's disks since it started. */
export function parseDiskTraffic(text: string): { read: number; written: number } | null {
  let found = false;
  let read = 0;
  let written = 0;
  for (const line of text.split('\n')) {
    const f = line.trim().split(/\s+/);
    if (!WHOLE_DISK.test(f[2] ?? '')) continue;
    const r = Number(f[5]);
    const w = Number(f[9]);
    if (!Number.isFinite(r) || !Number.isFinite(w)) continue;
    found = true;
    read += r * SECTOR_BYTES;
    written += w * SECTOR_BYTES;
  }
  return found ? { read, written } : null;
}

/** `/proc/pressure/io`: the share of the last 60 s something waited for the disk. */
export function parsePressure(text: string): number | null {
  const found = /^some .*avg60=([\d.]+)/m.exec(text)?.[1];
  return found === undefined ? null : Number(found);
}

export function parseUptime(text: string): number | null {
  const seconds = Number(text.trim().split(/\s+/)[0]);
  return text.trim() !== '' && Number.isFinite(seconds) ? Math.round(seconds) : null;
}

/** A cgroup's own memory; no limit (`max`) is not a share, so not an amount. */
export function parseCgroupMemory(current: string, max: string): ServerAmount | null {
  const used = Number(current.trim());
  const total = Number(max.trim());
  if (current.trim() === '' || max.trim() === '') return null;
  return Number.isFinite(used) && Number.isFinite(total) && total > 0 ? { used, total } : null;
}

/** The counters whose change between two readings is a figure. */
export interface HostCounters {
  /** Milliseconds, of a clock that only goes forward. */
  at: number;
  cpu: (CpuTicks & { cores: number }) | null;
  disk: { read: number; written: number } | null;
}

export interface HostReading {
  counters: HostCounters;
  load: [number, number, number] | null;
  memory: ServerAmount | null;
  swap: ServerAmount | null;
  disk: ServerAmount | null;
  ioWaitPercent: number | null;
  uptimeSeconds: number | null;
  apiMemory: ServerAmount | null;
}

const text = (path: string): Promise<string> => readFile(path, 'utf8').catch(() => '');

/** The file system `path` is on, as `df` counts it: what root keeps back is not free. */
export async function diskOf(path: string): Promise<ServerAmount | null> {
  try {
    const s = await statfs(path);
    const used = (s.blocks - s.bfree) * s.bsize;
    return s.blocks === 0 ? null : { used, total: used + s.bavail * s.bsize };
  } catch {
    return null;
  }
}

export async function readHost(diskPath: string): Promise<HostReading> {
  const [stat, meminfo, loadavg, diskstats, pressure, uptime, current, max, disk] =
    await Promise.all([
      text('/proc/stat'),
      text('/proc/meminfo'),
      text('/proc/loadavg'),
      text('/proc/diskstats'),
      text('/proc/pressure/io'),
      text('/proc/uptime'),
      text('/sys/fs/cgroup/memory.current'),
      text('/sys/fs/cgroup/memory.max'),
      diskOf(diskPath),
    ]);
  const memory = parseMemory(meminfo);
  return {
    counters: { at: performance.now(), cpu: parseCpu(stat), disk: parseDiskTraffic(diskstats) },
    load: parseLoad(loadavg),
    memory: memory?.memory ?? null,
    swap: memory?.swap ?? null,
    disk,
    ioWaitPercent: parsePressure(pressure),
    uptimeSeconds: parseUptime(uptime),
    apiMemory: parseCgroupMemory(current, max),
  };
}

export interface HostRates {
  cpuPercent: number | null;
  stealPercent: number | null;
  readPerSecond: number | null;
  writtenPerSecond: number | null;
}

/** The figures that exist only between two readings. */
export function ratesBetween(before: HostCounters | null, after: HostCounters): HostRates {
  const cpu = before?.cpu == null || after.cpu === null ? null : cpuBetween(before.cpu, after.cpu);
  const seconds = before === null ? 0 : (after.at - before.at) / 1000;
  const rate = (pick: (d: { read: number; written: number }) => number): number | null => {
    if (before?.disk == null || after.disk === null || seconds <= 0) return null;
    const change = pick(after.disk) - pick(before.disk);
    return change < 0 ? null : Math.round(change / seconds);
  };
  return {
    cpuPercent: cpu?.used ?? null,
    stealPercent: cpu?.steal ?? null,
    readPerSecond: rate((d) => d.read),
    writtenPerSecond: rate((d) => d.written),
  };
}
