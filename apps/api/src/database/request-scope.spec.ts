import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inRequestScope, registerRequestScope, runAsJob, runAsRequest } from './request-scope';

/**
 * T-2077 (D-508): the request scope must reach the route handler on every
 * path a request takes, or its queries fall to the jobs pool and a page burst
 * can take the connections the live run needs again.
 */
describe('the request scope', () => {
  const app = Fastify();

  beforeAll(async () => {
    registerRequestScope(app);
    app.get('/plain', async () => ({ scoped: inRequestScope() }));
    app.post('/body', async (request) => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      return { scoped: inRequestScope(), echo: request.body };
    });
    app.addHook('preHandler', async (request) => {
      (request as unknown as { seen: boolean }).seen = inRequestScope();
    });
    app.get('/hook', async (request) => ({
      scoped: inRequestScope(),
      preHandler: (request as unknown as { seen: boolean }).seen,
    }));
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('is open in a handler with no body', async () => {
    const response = await app.inject({ method: 'GET', url: '/plain' });
    expect(response.json()).toEqual({ scoped: true });
  });

  it('survives body parsing and awaits', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/body',
      payload: { a: 1 },
    });
    expect(response.json()).toEqual({ scoped: true, echo: { a: 1 } });
  });

  it('is open in a preHandler and the handler after it', async () => {
    const response = await app.inject({ method: 'GET', url: '/hook' });
    expect(response.json()).toEqual({ scoped: true, preHandler: true });
  });

  it('is closed outside a request, and runAsJob closes it inside one', async () => {
    expect(inRequestScope()).toBe(false);
    await runAsRequest(async () => {
      await Promise.resolve();
      expect(inRequestScope()).toBe(true);
      expect(runAsJob(() => inRequestScope())).toBe(false);
    });
    expect(inRequestScope()).toBe(false);
  });
});
