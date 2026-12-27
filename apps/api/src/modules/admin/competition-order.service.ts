import { Injectable } from '@nestjs/common';
import type { ConsoleSiteOrderSummary } from '@fmip/contracts';
import { PostgresCompetitionOrderStore } from './internal/competition-order-store';

/** The competitions named in one line about an order. */
const NAMED_FIRST = 3;

/**
 * The competitions' order for other boundaries (T-2303, D-591): what the
 * agents console says of it. `null` is the order of every language without
 * one of its own (D-154, D-207).
 */
@Injectable()
export class CompetitionOrderService {
  constructor(private readonly store: PostgresCompetitionOrderStore) {}

  async summary(locale: string | null): Promise<ConsoleSiteOrderSummary> {
    const [order, last] = await Promise.all([
      this.store.summary(locale, NAMED_FIRST),
      this.store.last(locale),
    ]);
    return {
      locale,
      own: locale === null || order.placed > 0,
      ...order,
      changed: last === null ? null : { by: last.by, at: last.at, reason: last.reason },
    };
  }
}
