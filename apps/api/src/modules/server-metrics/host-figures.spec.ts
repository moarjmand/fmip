import { describe, expect, it } from 'vitest';
import {
  cpuBetween,
  parseCgroupMemory,
  parseCpu,
  parseDiskTraffic,
  parseLoad,
  parseMemory,
  parsePressure,
  parseUptime,
  ratesBetween,
} from './internal/host-figures';
import { parseRedisInfo } from './internal/redis-figures';
import { daysLeft } from './server-metrics.service';

// The kernel's own text, as production's API container read it on 2026-12-25.
const STAT = `cpu  224453 0 88553 1300459 6738 0 5461 1200 0 0
cpu0 112000 0 44000 650000 3300 0 2700 600 0 0
cpu1 112453 0 44553 650459 3438 0 2761 600 0 0
intr 1 2 3`;
const MEMINFO = `MemTotal:        3905904 kB
MemFree:          126128 kB
MemAvailable:    2077564 kB
SwapTotal:       2097148 kB
SwapFree:        1897148 kB
`;
const DISKSTATS = `   7       0 loop0 11 0 28 0 0 0 0 0 0 0 0 0 0 0 0 0 0
   8       0 sda 1000 0 2000 5 500 0 4000 9 0 0 0 0 0 0 0 0 0
   8       1 sda1 900 0 1900 5 500 0 4000 9 0 0 0 0 0 0 0 0 0`;

describe('the host figures (T-2274)', () => {
  it('reads the processors, their steal and their number', () => {
    expect(parseCpu(STAT)).toEqual({ total: 1626864, idle: 1307197, steal: 1200, cores: 2 });
  });

  it('counts a waiting processor as idle, and gives the share between two readings', () => {
    const before = { total: 1000, idle: 800, steal: 0 };
    expect(cpuBetween(before, { total: 1200, idle: 950, steal: 4 })).toEqual({
      used: 25,
      steal: 2,
    });
    // No time passed, or the counters began again after a restart.
    expect(cpuBetween(before, before)).toBeNull();
    expect(cpuBetween(before, { total: 10, idle: 5, steal: 0 })).toBeNull();
  });

  it('calls in use what the kernel could not give back, not what is not free', () => {
    const read = parseMemory(MEMINFO);
    expect(read?.memory).toEqual({ used: (3905904 - 2077564) * 1024, total: 3905904 * 1024 });
    expect(read?.swap).toEqual({ used: 200000 * 1024, total: 2097148 * 1024 });
  });

  it('counts whole disks only, once', () => {
    expect(parseDiskTraffic(DISKSTATS)).toEqual({ read: 2000 * 512, written: 4000 * 512 });
  });

  it('reads the load, the disk wait, the uptime and the container’s memory', () => {
    expect(parseLoad('0.46 0.86 0.94 1/374 10486\n')).toEqual([0.46, 0.86, 0.94]);
    expect(parsePressure('some avg10=0.00 avg60=1.25 avg300=0.10 total=15\nfull avg10=0')).toBe(
      1.25,
    );
    expect(parseUptime('8208.10 13004.59\n')).toBe(8208);
    expect(parseCgroupMemory('247472128\n', '838860800\n')).toEqual({
      used: 247472128,
      total: 838860800,
    });
  });

  it('says null, never zero, where the text is missing or names no limit', () => {
    expect([
      parseCpu(''),
      parseMemory(''),
      parseLoad(''),
      parseDiskTraffic(''),
      parsePressure(''),
      parseUptime(''),
      parseCgroupMemory('', ''),
      parseCgroupMemory('5', 'max'),
    ]).toEqual([null, null, null, null, null, null, null, null]);
  });

  it('gives a rate only between two readings that moved forward', () => {
    const after = { at: 62_000, cpu: null, disk: { read: 6000, written: 12_000 } };
    expect(ratesBetween(null, after)).toEqual({
      cpuPercent: null,
      stealPercent: null,
      readPerSecond: null,
      writtenPerSecond: null,
    });
    const before = { at: 2000, cpu: null, disk: { read: 0, written: 12_000 } };
    expect(ratesBetween(before, after)).toMatchObject({ readPerSecond: 100, writtenPerSecond: 0 });
    expect(ratesBetween({ ...before, disk: { read: 9000, written: 0 } }, after)).toMatchObject({
      readPerSecond: null,
      writtenPerSecond: 200,
    });
  });

  it('reads Redis’s account, and no limit as no limit', () => {
    const info =
      'used_memory:31457280\r\nmaxmemory:0\r\nconnected_clients:41\r\nevicted_keys:0\r\n';
    expect(parseRedisInfo(info, 0.4)).toEqual({
      answered_in_ms: 0.4,
      used_bytes: 31457280,
      max_bytes: null,
      clients: 41,
      evicted_keys: 0,
    });
  });

  it('counts the days to 90 % of the disk, and none when it is not filling', () => {
    expect(daysLeft({ used: 50, total: 100 }, 4)).toBe(10);
    expect(daysLeft({ used: 95, total: 100 }, 4)).toBe(0);
    expect(daysLeft({ used: 50, total: 100 }, -1)).toBeNull();
    expect(daysLeft(null, 4)).toBeNull();
  });
});
