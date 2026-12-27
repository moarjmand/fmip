import { Injectable } from '@nestjs/common';
import type {
  ConsoleSiteCompetition,
  ConsoleSiteOrderResponse,
  ConsoleSiteOrderSummary,
} from '@fmip/contracts';
import {
  type LastOrderChange,
  type ListedCompetition,
  type OrderSaved,
  PostgresCompetitionOrderStore,
} from './internal/competition-order-store';

/** The competitions named in one line about an order. */
const NAMED_FIRST = 3;

/**
 * The competitions' order for other boundaries (T-2303, T-2305, D-591): what
 * the agents console says of it, and the whole list saved at once. `null` is
 * the order of every language without one of its own (D-154, D-207).
 */
@Injectable()
export class CompetitionOrderService {
  constructor(private readonly store: PostgresCompetitionOrderStore) {}

  /** Everything the console's editor shows: the list, the rest, and the list before the last change. */
  async order(locale: string | null): Promise<Omit<ConsoleSiteOrderResponse, 'generated_at'>> {
    const [all, last] = await Promise.all([this.store.listed(locale), this.store.last(locale)]);
    const placed = all.filter((c) => c.display_order !== null);
    return {
      locale,
      own: locale === null || placed.length > 0,
      placed: placed.map(shown),
      unplaced: all.filter((c) => c.display_order === null).map(shown),
      last:
        last === null
          ? null
          : {
              by: last.by,
              at: last.at,
              reason: last.reason,
              count: last.moved.length,
              before: listBefore(all, last),
            },
    };
  }

  /** Saves the whole list on the caller's client, with an audit row for each place that changed. */
  saveWithin(
    ...args: Parameters<PostgresCompetitionOrderStore['saveWithin']>
  ): Promise<OrderSaved> {
    return this.store.saveWithin(...args);
  }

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

const shown = (c: ListedCompetition): ConsoleSiteCompetition => ({
  id: c.id,
  name: c.name,
  country: c.country_id === null ? null : { id: c.country_id, name: c.country ?? '' },
  inactive: !c.is_active,
});

/**
 * The list as it was before its last change: today's places with that change's
 * own put back. Null when one of them was not recorded, because a guess would
 * be offered as "the order before". Two of one place come by country and name,
 * as they did on the site.
 */
export function listBefore(
  all: readonly Pick<ListedCompetition, 'id' | 'display_order' | 'by_name'>[],
  last: LastOrderChange,
): string[] | null {
  const places = new Map(all.map((c) => [c.id, c.display_order]));
  const byName = new Map(all.map((c) => [c.id, c.by_name]));
  for (const { id, previous } of last.moved) {
    if (previous === undefined) return null;
    if (places.has(id)) places.set(id, previous);
  }
  return [...places]
    .filter((one): one is [string, number] => one[1] !== null)
    .sort((a, b) => a[1] - b[1] || byName.get(a[0])! - byName.get(b[0])!)
    .map(([id]) => id);
}
