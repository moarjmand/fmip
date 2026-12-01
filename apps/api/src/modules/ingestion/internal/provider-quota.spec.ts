import { describe, expect, it } from 'vitest';
import type { QuotaSignal, Transport, TransportResponse } from '@fmip/ingestion';
import { ProviderQuotaTransport } from './provider-quota';

// The provider's own day refusal, remembered for the watchdog (T-1997).

const reply = (signal: QuotaSignal): TransportResponse => ({
  status: 200,
  body: signal,
  receivedAt: '2026-11-21T10:30:00Z',
});
const read = (response: TransportResponse): QuotaSignal => response.body as QuotaSignal;
const REFUSED: QuotaSignal = { refusedForDay: true, dailyLimit: null, remainingToday: null };
const SERVED: QuotaSignal = { refusedForDay: false, dailyLimit: 7500, remainingToday: 12 };
const SILENT: QuotaSignal = { refusedForDay: null, dailyLimit: null, remainingToday: null };

function scripted(...answers: (QuotaSignal | Error)[]): Transport {
  let next = 0;
  return {
    request: () => {
      const answer = answers[Math.min(next++, answers.length - 1)]!;
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(reply(answer));
    },
  };
}

describe('ProviderQuotaTransport', () => {
  it('dates a refusal from the first one, and a request served ends it', async () => {
    let clock = new Date('2026-11-21T10:30:00Z');
    const quota = new ProviderQuotaTransport(
      scripted(REFUSED, REFUSED, SILENT, SERVED),
      read,
      () => clock,
    );
    expect(quota.reading()).toMatchObject({ heard: false, refusedSince: null });
    await quota.request('u');
    clock = new Date('2026-11-21T11:30:00Z');
    await quota.request('u');
    await quota.request('u');
    expect(quota.reading()).toMatchObject({
      heard: true,
      refusedSince: new Date('2026-11-21T10:30:00Z'),
      dailyLimit: null,
    });
    await quota.request('u');
    expect(quota.reading()).toEqual({
      heard: true,
      refusedSince: null,
      dailyLimit: 7500,
      remainingToday: 12,
      reportedAt: clock,
    });
  });

  it('leaves everything as it was when the request throws, and says the provider is unheard', async () => {
    const quota = new ProviderQuotaTransport(scripted(new Error('timeout')), read);
    await expect(quota.request('u')).rejects.toThrow('timeout');
    expect(quota.reading()).toEqual({
      heard: false,
      refusedSince: null,
      dailyLimit: null,
      remainingToday: null,
      reportedAt: null,
    });
  });
});
