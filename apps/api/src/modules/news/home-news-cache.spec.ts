import type { FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';
import { NewsController } from './news.controller';

/**
 * The homepage's two news boxes are kept briefly and shared (T-2186, D-503):
 * the unfiltered first page of `latest` and the breaking strip. Anything a
 * reader narrows, pages or personalises is read fresh every time.
 */
function controller(): { news: NewsController; reads: { latest: number; breaking: number } } {
  const reads = { latest: 0, breaking: 0 };
  const store = {
    lastFetchedAt: async () => '2026-12-19T10:00:00.000Z',
    untyped: async () => 0,
    anyPersonLinked: async () => true,
    personNow: async (id: string) => id,
    latest: async () => {
      reads.latest += 1;
      return { cards: [], nextBefore: null };
    },
    breaking: async () => {
      reads.breaking += 1;
      return { cards: [], nextBefore: null };
    },
  };
  const before = process.env.API_READ_CACHE;
  process.env.API_READ_CACHE = 'on';
  try {
    const news = new NewsController(
      ...([store, null, null, null] as unknown as ConstructorParameters<typeof NewsController>),
    );
    return { news, reads };
  } finally {
    if (before === undefined) delete process.env.API_READ_CACHE;
    else process.env.API_READ_CACHE = before;
  }
}

const request = { headers: {} } as FastifyRequest;

describe('the homepage news boxes’ read cache (T-2186)', () => {
  it('shares the unfiltered first page of latest, keyed by locale and limit', async () => {
    const { news, reads } = controller();
    const first = await news.section({ limit: '6', locale: 'en' }, request);
    await news.section({ limit: '6', locale: 'en' }, request);
    expect(reads.latest).toBe(1);
    // The stored fetch time is what the kept answer carries (rule 4).
    expect(first.stories.last_updated_at).toBe('2026-12-19T10:00:00.000Z');

    await news.section({ limit: '6', locale: 'fa' }, request);
    await news.section({ limit: '12', locale: 'en' }, request);
    expect(reads.latest).toBe(3);
  });

  it('reads a filtered or later page fresh every time', async () => {
    const { news, reads } = controller();
    const filtered = { limit: '6', language: 'en' };
    await news.section(filtered, request);
    await news.section(filtered, request);
    expect(reads.latest).toBe(2);
  });

  it('shares the breaking strip per locale', async () => {
    const { news, reads } = controller();
    await news.breaking('en');
    await news.breaking('en');
    expect(reads.breaking).toBe(1);
    await news.breaking('fa');
    expect(reads.breaking).toBe(2);
  });
});

describe('what the homepage cache leaves alone (T-2186)', () => {
  it('reads a later page, another time zone and another section on their own', async () => {
    const { news, reads } = controller();
    await news.section({ limit: '6', locale: 'en' }, request);
    await news.section({ limit: '6', locale: 'en', tz: 'Asia/Tehran' }, request);
    expect(reads.latest).toBe(2);
    const paged = { limit: '6', locale: 'en', before: '2026-12-19T09:00:00.000Z' };
    await news.section(paged, request);
    await news.section(paged, request);
    expect(reads.latest).toBe(4);
  });
});
