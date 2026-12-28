import { Injectable } from '@nestjs/common';
import type { ConsoleMe, ConsoleRequestCreate } from '@fmip/contracts';
import type { PoolClient } from 'pg';
import { ConsoleRequestEvents, type FiledRequest } from './console-request-events.service';
import { PostgresRequestStore } from './internal/request-store';

export type RequestFiled =
  | { kind: 'filed'; request: FiledRequest }
  | { kind: 'limited'; ceiling: string; retryAfterSeconds: number };

/**
 * A teammate request made from another page of the console (T-2376, D-620):
 * the same row, history, audit and hourly ceiling as one written on the
 * requests page.
 */
@Injectable()
export class ConsoleRequests {
  constructor(
    private readonly store: PostgresRequestStore,
    private readonly events: ConsoleRequestEvents,
  ) {}

  /** In the caller's own transaction, so the request and what names it are saved together. */
  file(
    client: PoolClient,
    input: Required<ConsoleRequestCreate>,
    filer: ConsoleMe,
  ): Promise<RequestFiled> {
    return this.store.fileOn(client, input, filer);
  }

  /** The others' browsers are told once the caller has committed; nobody waits for it. */
  told(request: FiledRequest): void {
    void this.events.filed(request);
  }
}
