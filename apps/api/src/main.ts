import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module';
import { registerRequestScope } from './database/request-scope';
import { HTTP_APP_OPTIONS } from './http-options';
import { FailureCountsService } from './modules/failure-counts/failure-counts.service';
import {
  AllExceptionsFilter,
  registerAccessLog,
  requestIdFrom,
} from './observability/http-observability';
import { JsonLogger } from './observability/json-logger';
import { RateLimitsService } from './modules/rate-limits/rate-limits.service';
import { registerRefusalCounter } from './modules/rate-limits/refusal-counter';
import { registerConsoleHeaders } from './security/console-headers';

const DEFAULT_PORT = 3001;

export function resolvePort(raw: string | undefined): number {
  if (raw === undefined || raw === '') {
    return DEFAULT_PORT;
  }

  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    // Falling back to the default here would start a server on a port nobody
    // is pointing at, which looks healthy and serves no one.
    throw new Error(`API_PORT must be an integer between 1 and 65535, received: ${raw}`);
  }

  return port;
}

async function bootstrap(): Promise<void> {
  // Structured logs, request ids and one error filter (T-071, D-044).
  const logger = new JsonLogger();
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      genReqId: (request: { headers: Record<string, string | string[] | undefined> }) =>
        requestIdFrom(request.headers['x-request-id']),
    }),
    { ...HTTP_APP_OPTIONS, logger },
  );
  // Every query made for a request takes the request pool; every other query,
  // the workers' and the schedulers', the jobs pool (T-2077, D-508).
  registerRequestScope(app.getHttpAdapter().getInstance());
  // Every 5xx is also counted per route and hour (T-803), batched in memory
  // and written once a minute so a storm of `busy` 503s never asks the
  // exhausted pool for a connection per answer (T-2071); and every answer per
  // minute in memory for the watchdog's share of 5xx (T-2070).
  const failures = app.get(FailureCountsService);
  registerAccessLog(
    app.getHttpAdapter().getInstance(),
    logger,
    (seen) => {
      void failures.recordHttpError(seen);
    },
    (status) => {
      failures.countAnswer(status);
    },
  );
  // A refusal by a database-enforced ceiling is counted per day here, because
  // the trigger that refused it rolled its own count back (T-811).
  registerRefusalCounter(app.getHttpAdapter().getInstance(), app.get(RateLimitsService));
  // Every agents-console answer is never framed, kept, indexed or a referrer
  // (T-1881), also where the API is reached without the web app or Caddy.
  registerConsoleHeaders(app.getHttpAdapter().getInstance());
  app.useGlobalFilters(new AllExceptionsFilter(logger));

  // Lets Nest run its shutdown hooks on SIGTERM, which is how Docker stops a
  // container. Without this, in-flight requests are cut off.
  app.enableShutdownHooks();

  // 0.0.0.0 rather than the default loopback: inside a container, loopback is
  // not reachable from the host or from sibling services.
  await app.listen({ port: resolvePort(process.env.API_PORT), host: '0.0.0.0' });
}

// istanbul ignore next -- entry point, exercised by running the process
if (require.main === module) {
  void bootstrap();
}
