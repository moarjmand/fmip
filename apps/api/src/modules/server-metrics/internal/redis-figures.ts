import type { ConsoleServerRedis } from '@fmip/contracts';
import Redis from 'ioredis';

/** Redis's own account of itself (`INFO`), and how long it took to answer. */
export function parseRedisInfo(info: string, answeredInMs: number): ConsoleServerRedis {
  const figure = (name: string): number | null => {
    const found = new RegExp(`^${name}:(\\d+)\\r?$`, 'm').exec(info)?.[1];
    return found === undefined ? null : Number(found);
  };
  const max = figure('maxmemory');
  return {
    answered_in_ms: answeredInMs,
    used_bytes: figure('used_memory'),
    // Zero is Redis's word for "no limit".
    max_bytes: max === 0 ? null : max,
    clients: figure('connected_clients'),
    evicted_keys: figure('evicted_keys'),
  };
}

const TIMEOUT_MS = 2000;

/**
 * One connection of its own, opened at the first question: a full or dead
 * Redis is what this measures, so it must answer "no" within two seconds and
 * never queue behind a reconnect.
 */
export class RedisFigures {
  private client: Redis | null = null;

  constructor(private readonly url: string | undefined = process.env.REDIS_URL) {}

  async read(): Promise<ConsoleServerRedis | null> {
    if (this.url === undefined || this.url === '') return null;
    if (this.client === null) {
      this.client = new Redis(this.url, {
        lazyConnect: true,
        connectTimeout: TIMEOUT_MS,
        commandTimeout: TIMEOUT_MS,
        maxRetriesPerRequest: 0,
      });
      // Each read says for itself that it failed; ioredis throws without a listener.
      this.client.on('error', () => undefined);
    }
    try {
      const began = performance.now();
      const info = await this.client.info();
      return parseRedisInfo(info, Math.round((performance.now() - began) * 10) / 10);
    } catch {
      return null;
    }
  }

  close(): void {
    this.client?.disconnect();
    this.client = null;
  }
}
