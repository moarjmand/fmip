import { Injectable } from '@nestjs/common';
import type { LocaleHoldRecord } from '@fmip/contracts';
import type { PoolClient } from 'pg';
import {
  PostgresLocaleHoldStore,
  type ReleaseOutcome,
  holdLocale,
  releaseLocale,
} from './internal/locale-hold-store';

/**
 * The language holds' public surface (T-2302, D-591), for the agents console:
 * the holds there are and were, and the two changes inside its transaction.
 */
@Injectable()
export class LocaleHoldsService {
  constructor(private readonly store: PostgresLocaleHoldStore) {}

  /** Newest first, those in force and those released. */
  records(): Promise<LocaleHoldRecord[]> {
    return this.store.list();
  }

  holdWithin(
    client: PoolClient,
    locale: string,
    actorId: string,
    reason: string,
  ): Promise<'held' | 'already'> {
    return holdLocale(client, locale, actorId, reason);
  }

  releaseWithin(
    client: PoolClient,
    locale: string,
    actorId: string,
    reason: string,
    seen: string,
  ): Promise<ReleaseOutcome> {
    return releaseLocale(client, locale, actorId, reason, seen);
  }
}
