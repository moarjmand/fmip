import { randomUUID } from 'node:crypto';
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { ApiError } from '@fmip/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { JsonLogger } from './json-logger';

/**
 * Tracing and error tracking over HTTP (T-071, D-044).
 *
 * Every request carries an id: the caller's `x-request-id` when it sends
 * one (the web app does, per page render), else a fresh UUID. The id is on
 * the response, in every access-log line and in every error record, so a
 * failure a member reports can be found in the log by the id on their page.
 */
export const REQUEST_ID_HEADER = 'x-request-id';

/** Fastify's `genReqId`: the caller's id when it is sane, else a UUID. */
export function requestIdFrom(header: string | string[] | undefined): string {
  const raw = Array.isArray(header) ? header[0] : header;
  return raw !== undefined && /^[A-Za-z0-9._-]{8,128}$/.test(raw) ? raw : randomUUID();
}

/** A 5xx as T-803 counts it: the route template, never the URL, and the request id. */
export interface ServerErrorSeen {
  method: string;
  route: string | undefined;
  status: number;
  requestId: string;
}

/**
 * Access log after every response, with method, route, status, duration and
 * the id. `onServerError` is told about every 5xx (T-803's counts) and
 * `onAnswer` about every status (T-2070's share of 5xx); neither may throw,
 * and nothing they do delays the response, which is already sent.
 */
export function registerAccessLog(
  fastify: FastifyInstance,
  logger: JsonLogger,
  onServerError?: (seen: ServerErrorSeen) => void,
  onAnswer?: (status: number) => void,
): void {
  fastify.addHook('onRequest', (request, reply, done) => {
    void reply.header(REQUEST_ID_HEADER, request.id);
    done();
  });
  fastify.addHook('onResponse', (request, reply, done) => {
    const status = reply.statusCode;
    logger.event(status >= 500 ? 'error' : 'log', 'Http', `${request.method} ${request.url}`, {
      event: 'http.request',
      request_id: request.id,
      method: request.method,
      url: request.url,
      status,
      duration_ms: Math.round(reply.elapsedTime),
    });
    onAnswer?.(status);
    if (status >= 500 && onServerError !== undefined) {
      onServerError({
        method: request.method,
        route: request.routeOptions.url,
        status,
        requestId: request.id,
      });
    }
    done();
  });
}

/** Seconds a client is asked to wait after a `busy` 503 (T-2063, D-501). */
export const BUSY_RETRY_AFTER_SECONDS = 5;

/**
 * True when `pg` could not hand out a connection in time: the pool's own
 * "timeout exceeded when trying to connect" (every connection busy for
 * `DATABASE_POOL_WAIT_MS`), or a new connection that took longer than that to
 * open. Looks through `cause` too, in case a store wrapped the error.
 */
export function isConnectionWaitTimeout(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    if (isConnectionWaitMessage(current.message)) return true;
    current = current.cause;
  }
  return false;
}

/**
 * True when Postgres ended the statement for running past its limit (T-2269,
 * D-562): SQLSTATE 57014. The code is also a cancel by hand, which is answered
 * the same way. Looks through `cause`, as above.
 */
export function isStatementTimeout(error: unknown): boolean {
  return hasSqlState(error, '57014');
}

/**
 * What the database said when it refused a row that puts one of the site's
 * robots where only a person may be (T-2351, D-610), or null: SQLSTATE PL026,
 * raised by `refuse_robot_row()` on every such table, which it names.
 */
export function robotRefusal(error: unknown): string | null {
  return withSqlState(error, 'PL026')?.message ?? null;
}

const hasSqlState = (error: unknown, state: string): boolean => withSqlState(error, state) !== null;

function withSqlState(error: unknown, state: string): Error | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    if ((current as { code?: unknown }).code === state) return current;
    current = current.cause;
  }
  return null;
}

/**
 * The same test on a bare message, for where only the text survived: a BullMQ
 * job's `failedReason` (T-2087, D-508 point 7), which the watchdog reads to
 * count a pool wait apart from a real failure. Exact matches only, so a
 * provider's error that merely mentions a timeout is not taken for one.
 */
export function isConnectionWaitMessage(message: string | null | undefined): boolean {
  return (
    message === 'timeout exceeded when trying to connect' ||
    message === 'Connection terminated due to connection timeout' ||
    // The client's own timer, when it fires before the pool's on a new connection.
    message === 'timeout expired'
  );
}

/**
 * The one place unhandled errors become responses. An `HttpException` keeps
 * its own body (the boundaries already answer with `ApiError`); a request
 * that could not get a database connection within the wait is a 503 `busy`
 * with `Retry-After` (T-2063), and so is one whose statement ran past its
 * limit (T-2269); a write that names a robot where only a person may be is a
 * 409 in words (T-2357), said here once for every table that refuses it;
 * anything else is a 500 with the request id, and the stack goes to the log,
 * never to the client.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: JsonLogger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const reply = ctx.getResponse<FastifyReply>();
    const request = ctx.getRequest<FastifyRequest>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (status >= 500) {
        this.logger.event('error', 'Http', 'request failed', {
          event: 'http.error',
          request_id: request.id,
          status,
          err: { name: exception.name, message: exception.message, stack: exception.stack },
        });
      }
      void reply.status(status).send(typeof body === 'string' ? { message: body } : body);
      return;
    }

    const error = exception instanceof Error ? exception : new Error(String(exception));
    const robotIn = robotRefusal(error);
    if (robotIn !== null) {
      const refused: ApiError = {
        error: 'conflict',
        message: 'That account is one of the site’s robots. A robot only predicts.',
        request_id: request.id,
      };
      // Named by somebody, or by a batch of our own that forgot the robots: only
      // the database's words say where, so they are kept.
      this.logger.event('warn', 'Http', 'a robot was named where it has no place', {
        event: 'http.robot_refused',
        request_id: request.id,
        method: request.method,
        url: request.url,
        status: HttpStatus.CONFLICT,
        reason: robotIn,
      });
      void reply.status(HttpStatus.CONFLICT).send(refused);
      return;
    }
    const statementTimeout = isStatementTimeout(error);
    if (statementTimeout || isConnectionWaitTimeout(error)) {
      const seen = {
        request_id: request.id,
        method: request.method,
        url: request.url,
        status: HttpStatus.SERVICE_UNAVAILABLE,
      };
      if (statementTimeout) {
        // A statement this slow is a fault to look at, so its stack is kept.
        this.logger.event('error', 'Http', 'a database statement ran past its limit', {
          event: 'http.statement_timeout',
          ...seen,
          err: { name: error.name, message: error.message, stack: error.stack },
        });
      } else {
        // Expected under a burst, and there can be hundreds a minute: one line
        // each without the stack, so the log says what happened and stays small.
        this.logger.event('warn', 'Http', 'no database connection within the wait', {
          event: 'http.busy',
          ...seen,
        });
      }
      const busy: ApiError = {
        error: 'busy',
        message: 'The service is busy; try again in a few seconds.',
        request_id: request.id,
      };
      void reply
        .status(HttpStatus.SERVICE_UNAVAILABLE)
        .header('retry-after', String(BUSY_RETRY_AFTER_SECONDS))
        .header('cache-control', 'no-store')
        .send(busy);
      return;
    }
    this.logger.event('error', 'Http', 'unhandled error', {
      event: 'http.error',
      request_id: request.id,
      method: request.method,
      url: request.url,
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      err: { name: error.name, message: error.message, stack: error.stack },
    });
    const body: ApiError = {
      error: 'internal',
      message: 'Something went wrong on our side. Quote the request id when reporting it.',
      request_id: request.id,
    };
    void reply.status(HttpStatus.INTERNAL_SERVER_ERROR).send(body);
  }
}
