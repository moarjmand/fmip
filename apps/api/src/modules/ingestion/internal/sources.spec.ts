import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Transport, TransportResponse } from '@fmip/ingestion';
import { withBudgetTier } from './budget-tier';
import { withRequestTally } from './request-meter';
import { BudgetedTransport, HIGHLIGHTLY_DEFAULT_BUDGET, resolveSources } from './sources';

const RECORDINGS = join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  '..',
  '..',
  'packages',
  'ingestion',
  'src',
  'adapters',
  '_fixtures',
);

function counting(): { transport: Transport; calls: () => number } {
  let calls = 0;
  return {
    transport: {
      async request(): Promise<TransportResponse> {
        calls += 1;
        return { status: 200, body: {}, receivedAt: new Date().toISOString() };
      },
    },
    calls: () => calls,
  };
}

describe('which provider answers which job (D-049)', () => {
  it('defaults to replay, which needs no key', () => {
    const sources = resolveSources({}, { recordingsRoot: RECORDINGS });
    expect(sources.kind).toBe('replay');
    expect(sources.reason).toBeNull();
    for (const job of ['fixtures', 'live', 'lineups', 'standings', 'post_match'] as const) {
      expect(sources.forJob(job)?.provider).toBe('api_football');
    }
  });

  it('splits the live profile by module and never blends the two providers', () => {
    const sources = resolveSources({
      INGESTION_SOURCE: 'live',
      FOOTBALL_DATA_ORG_KEY: 'spine',
      HIGHLIGHTLY_KEY: 'detail',
    });
    expect(sources.kind).toBe('live');
    expect(sources.reason).toBeNull();
    expect(sources.forJob('fixtures')?.provider).toBe('football_data_org');
    expect(sources.forJob('live')?.provider).toBe('football_data_org');
    expect(sources.forJob('standings')?.provider).toBe('football_data_org');
    expect(sources.forJob('lineups')?.provider).toBe('highlightly');
    expect(sources.forJob('post_match')?.provider).toBe('highlightly');
  });

  it('says which half is missing when only one key is set', () => {
    const spineOnly = resolveSources({
      INGESTION_SOURCE: 'live',
      FOOTBALL_DATA_ORG_KEY: 'spine',
    });
    expect(spineOnly.kind).toBe('live');
    expect(spineOnly.reason).toContain('lineups and incidents have no source');
    expect(spineOnly.forJob('lineups')).toBeNull();
    expect(spineOnly.forJob('fixtures')).not.toBeNull();

    const detailOnly = resolveSources({ INGESTION_SOURCE: 'live', HIGHLIGHTLY_KEY: 'detail' });
    expect(detailOnly.reason).toContain('fixtures, live and standings have no source');
    expect(detailOnly.forJob('fixtures')).toBeNull();
  });

  it('is off, with a reason, when nothing is configured or the name is wrong', () => {
    expect(resolveSources({ INGESTION_SOURCE: 'off' })).toMatchObject({ kind: 'off' });
    expect(resolveSources({ INGESTION_SOURCE: 'live' }).reason).toContain('neither');
    expect(resolveSources({ INGESTION_SOURCE: 'espn' }).reason).toContain(
      'is not one of replay, live, api_football, off',
    );
    const noRecordings = resolveSources(
      { INGESTION_SOURCE: 'replay' },
      { recordingsRoot: join(RECORDINGS, 'nowhere') },
    );
    expect(noRecordings.kind).toBe('off');
    expect(noRecordings.reason).toContain('no recordings are present');
  });
});

describe('the paid single-provider profile (T-028)', () => {
  it('puts one provider behind all five jobs', () => {
    const sources = resolveSources({ INGESTION_SOURCE: 'api_football', API_FOOTBALL_KEY: 'paid' });

    expect(sources.kind).toBe('api_football');
    expect(sources.reason).toBeNull();
    for (const job of ['fixtures', 'live', 'lineups', 'standings', 'post_match'] as const) {
      expect(sources.forJob(job)?.provider).toBe('api_football');
    }
  });

  it('refuses without the key rather than running with none', () => {
    const sources = resolveSources({ INGESTION_SOURCE: 'api_football' });

    expect(sources.kind).toBe('off');
    expect(sources.reason).toContain('API_FOOTBALL_KEY is not set');
    expect(sources.forJob('fixtures')).toBeNull();
  });

  it('leaves the plan its own limit when no ceiling is given', async () => {
    const inner = counting();
    const sources = resolveSources(
      { INGESTION_SOURCE: 'api_football', API_FOOTBALL_KEY: 'paid' },
      { transport: () => inner.transport },
    );

    await sources.forJob('lineups')?.adapter.getLineup('1');
    await sources.forJob('lineups')?.adapter.getLineup('2');

    expect(inner.calls()).toBe(2);
  });

  it('stops asking the provider once the ceiling given is spent', async () => {
    const inner = counting();
    const sources = resolveSources(
      {
        INGESTION_SOURCE: 'api_football',
        API_FOOTBALL_KEY: 'paid',
        API_FOOTBALL_DAILY_BUDGET: '1',
      },
      { transport: () => inner.transport },
    );

    // Line-ups are critical (T-1365), so the whole ceiling is theirs.
    await withBudgetTier('critical', async () => {
      await sources.forJob('lineups')?.adapter.getLineup('1');
      await sources.forJob('lineups')?.adapter.getLineup('2');
    });

    // The second call was answered 429 here; a paid plan's quota is not spent
    // finding out that it is spent.
    expect(inner.calls()).toBe(1);
  });

  it('says its ceiling, and says nothing when there is none (T-501)', () => {
    const env = { INGESTION_SOURCE: 'api_football', API_FOOTBALL_KEY: 'paid' };
    expect(resolveSources({ ...env, API_FOOTBALL_DAILY_BUDGET: '6500' }).dailyBudget).toBe(6500);
    expect(resolveSources(env).dailyBudget).toBeUndefined();
  });

  it('counts what a run sends, and not what its own ceiling refused (T-501)', async () => {
    const inner = counting();
    const sources = resolveSources(
      {
        INGESTION_SOURCE: 'api_football',
        API_FOOTBALL_KEY: 'paid',
        API_FOOTBALL_DAILY_BUDGET: '2',
      },
      { transport: () => inner.transport },
    );
    const adapter = sources.forJob('lineups')!.adapter;
    const tally = { requests: 0 };

    await withRequestTally(tally, () =>
      withBudgetTier('critical', async () => {
        for (const id of ['1', '2', '3']) await adapter.getLineup(id);
      }),
    );

    expect(inner.calls()).toBe(2);
    expect(tally.requests).toBe(2);
  });

  it('hears the provider’s own day refusal, and never its own ceiling’s (T-1997)', async () => {
    let answer: TransportResponse = {
      status: 200,
      body: { errors: [], response: [] },
      receivedAt: new Date().toISOString(),
      headers: { 'x-ratelimit-requests-limit': '75000', 'x-ratelimit-requests-remaining': '9' },
    };
    let sent = 0;
    const network: Transport = {
      request: () => {
        sent += 1;
        return Promise.resolve(answer);
      },
    };
    const sources = resolveSources(
      {
        INGESTION_SOURCE: 'api_football',
        API_FOOTBALL_KEY: 'paid',
        API_FOOTBALL_DAILY_BUDGET: '2',
      },
      { transport: () => network },
    );
    const quota = sources.providerQuota!;
    expect(quota()).toMatchObject({ heard: false, refusedSince: null, dailyLimit: null });

    const adapter = sources.forJob('lineups')!.adapter;
    await withBudgetTier('critical', () => adapter.getLineup('1'));
    expect(quota()).toMatchObject({
      heard: true,
      refusedSince: null,
      dailyLimit: 75000,
      remainingToday: 9,
    });

    answer = {
      status: 200,
      body: {
        errors: { requests: 'You have reached the request limit for the day' },
        response: [],
      },
      receivedAt: new Date().toISOString(),
    };
    await withBudgetTier('critical', () => adapter.getLineup('2'));
    const refused = quota().refusedSince;
    expect(refused).toBeInstanceOf(Date);
    // The allowance last reported stays; an answer without it says nothing new.
    expect(quota().dailyLimit).toBe(75000);

    // Our own ceiling's 429 is answered before the provider is asked: neither
    // its refusal nor the end of one.
    const ours = await withBudgetTier('critical', () => adapter.getLineup('3'));
    expect(ours).toMatchObject({ ok: false, error: { kind: 'quota', message: 'HTTP 429' } });
    expect(sent).toBe(2);
    expect(quota().refusedSince).toBe(refused);
  });

  it('reads no provider quota outside the paid profile', () => {
    expect(resolveSources({}, { recordingsRoot: RECORDINGS }).providerQuota).toBeUndefined();
  });

  it('refuses a ceiling that is not a positive whole number', () => {
    for (const ceiling of ['0', '-5', '7.5', 'many']) {
      const sources = resolveSources({
        INGESTION_SOURCE: 'api_football',
        API_FOOTBALL_KEY: 'paid',
        API_FOOTBALL_DAILY_BUDGET: ceiling,
      });

      expect(sources.kind).toBe('off');
      expect(sources.reason).toContain('is not a positive number of requests');
    }
  });
});

describe('the Highlightly daily budget', () => {
  it('spends up to the ceiling, then answers 429 instead of calling the provider', async () => {
    const inner = counting();
    const transport = new BudgetedTransport(inner.transport, 3);

    for (let i = 0; i < 3; i += 1) {
      expect((await transport.request('https://example.test')).status).toBe(200);
    }
    expect(transport.remaining).toBe(0);

    const refused = await transport.request('https://example.test');
    expect(refused.status).toBe(429);
    expect(JSON.stringify(refused.body)).toContain('daily request budget of 3 spent');
    // The provider was never asked: the ceiling is enforced here, not there.
    expect(inner.calls()).toBe(3);
  });

  it('resets at the UTC day boundary, which is when the free plans reset', async () => {
    const inner = counting();
    let now = new Date('2026-09-12T23:59:00Z');
    const transport = new BudgetedTransport(inner.transport, 1, () => now);

    expect((await transport.request('https://example.test')).status).toBe(200);
    expect((await transport.request('https://example.test')).status).toBe(429);

    now = new Date('2026-09-13T00:01:00Z');
    expect(transport.remaining).toBe(1);
    expect((await transport.request('https://example.test')).status).toBe(200);
    expect(inner.calls()).toBe(2);
  });

  it("defaults to a share that, with the highlights feed's 5,000, stays under the Pro plan's 7,500", () => {
    expect(HIGHLIGHTLY_DEFAULT_BUDGET).toBe(2000);
    expect(HIGHLIGHTLY_DEFAULT_BUDGET + 5000).toBeLessThan(7500);
  });
});
