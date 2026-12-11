import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks';

/**
 * Which of the api's two database pools a query belongs to (T-2077, D-508).
 *
 * Work done for a caller who is waiting on a connection -- an HTTP request or
 * a chat frame -- runs inside the request scope and takes the request pool.
 * Everything else -- the BullMQ workers, the ingestion runs, the schedulers'
 * ticks (watchdog, settlement, news, media, ...), CLIs -- runs outside it and
 * takes the jobs pool. A burst of page reads can then exhaust the request pool
 * and be answered 503 `busy`, while the live feed, line-ups and settlement
 * keep their own connections.
 *
 * The scope is an `AsyncLocalStorage`, so it follows the request's awaits,
 * promises and timers without any store being told about it. A query whose
 * scope is lost falls to the jobs pool: it still runs, it just does not count
 * against the request pool.
 */
const scope = new AsyncLocalStorage<true>();

/** True while running on behalf of an HTTP request or a chat frame. */
export function inRequestScope(): boolean {
  return scope.getStore() === true;
}

/** Runs `fn` (and everything it awaits or schedules) as request work. */
export function runAsRequest<T>(fn: () => T): T {
  return scope.run(true, fn);
}

/**
 * Runs `fn` outside any request scope: for work a request starts but that
 * outlives it and belongs to the process, not the caller.
 */
export function runAsJob<T>(fn: () => T): T {
  return scope.exit(fn);
}

/** The part of Fastify's instance the hook needs; keeps this file free of Fastify's types. */
interface HookHost {
  addHook(
    name: 'onRequest' | 'preValidation',
    hook: (request: { raw: object }, reply: unknown, done: () => void) => void,
  ): unknown;
}

const RESOURCE = Symbol('fmip.requestScope');

/**
 * Puts every HTTP request in the request scope (main.ts).
 *
 * `onRequest` opens the scope. Fastify then runs `preValidation`, the
 * `preHandler`s and the route handler from the request stream's `end` event
 * when there is a body, which is a different async context, so the scope is
 * carried across by an `AsyncResource` made inside it and re-entered in
 * `preValidation` -- the way `@fastify/request-context` does it.
 */
export function registerRequestScope(fastify: HookHost): void {
  fastify.addHook('onRequest', (request, _reply, done) => {
    runAsRequest(() => {
      const resource = new AsyncResource('fmip-request-scope');
      (request.raw as Record<symbol, AsyncResource>)[RESOURCE] = resource;
      resource.runInAsyncScope(done, request.raw);
    });
  });
  fastify.addHook('preValidation', (request, _reply, done) => {
    const resource = (request.raw as Record<symbol, AsyncResource | undefined>)[RESOURCE];
    if (resource === undefined) {
      done();
      return;
    }
    resource.runInAsyncScope(done, request.raw);
  });
}
