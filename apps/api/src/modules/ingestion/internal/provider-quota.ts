import type { QuotaSignal, Transport, TransportInit, TransportResponse } from '@fmip/ingestion';

/**
 * What this process has heard from the provider about its own daily
 * allowance (T-1997): whether it has been heard since the process started,
 * since when it has refused every request for the day (null while it serves),
 * and the allowance it last reported with an answer.
 */
export interface ProviderQuotaReading {
  heard: boolean;
  refusedSince: Date | null;
  dailyLimit: number | null;
  remainingToday: number | null;
  /** When the allowance above was reported; null when it never was. */
  reportedAt: Date | null;
}

/**
 * Remembers when the provider itself began refusing for the day (T-1997), the
 * pattern of the Highlightly feeds' `DailyBudgetTransport` (T-1855, D-440),
 * for the paid provider behind every ingestion job.
 *
 * It sits inside our own budget (`BudgetedTransport`), so a request our
 * ceiling refused never reaches it, and it reads each answer only through the
 * provider's adapter (`read`), so no provider field is interpreted here. A day
 * refusal sets `refusedSince` (kept from the first); a request served clears
 * it; an answer that says neither, or a request that throws, leaves it as it
 * was. Not reset at midnight: a refusal that outlasts the provider's reset is
 * the one worth seeing. On 2026-11-21 the provider refused every request for
 * about ten hours (finding ops-2026-11-22-02) while every run still finished
 * `partial` -- so every ingestion condition stayed `ok`.
 */
export class ProviderQuotaTransport implements Transport {
  private refusingSince: Date | null = null;
  private heardFrom = false;
  private limit: number | null = null;
  private remaining: number | null = null;
  private reported: Date | null = null;

  constructor(
    private readonly inner: Transport,
    private readonly read: (response: TransportResponse) => QuotaSignal,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async request(url: string, init?: TransportInit): Promise<TransportResponse> {
    const response = await this.inner.request(url, init);
    const signal = this.read(response);
    if (signal.refusedForDay === true) {
      this.refusingSince ??= this.now();
      this.heardFrom = true;
    } else if (signal.refusedForDay === false) {
      this.refusingSince = null;
      this.heardFrom = true;
    }
    if (signal.dailyLimit !== null) {
      this.limit = signal.dailyLimit;
      this.remaining = signal.remainingToday;
      this.reported = this.now();
    }
    return response;
  }

  reading(): ProviderQuotaReading {
    return {
      heard: this.heardFrom,
      refusedSince: this.refusingSince,
      dailyLimit: this.limit,
      remainingToday: this.remaining,
      reportedAt: this.reported,
    };
  }
}
