import { Injectable, Logger } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { FastifyInstance } from 'fastify';
import { CREW_USER_AGENT, IdentityService, SESSION_COOKIE } from '../../identity/identity.service';
import { CrewJournalStore } from './journal-store';

/** Longer than any member would wait. */
const PATIENCE_MS = 15_000;

/** How long an unanswered request may still go on before its act is given up. */
const SETTLE_MS = 60_000;

/** Where none of the crew has any business, whatever an act asks (D-658 point 2). */
const CLOSED = /^\/(?:auth|admin|console)(?:\/|$)/;

/** One request to the site's own routes, by the template the site knows it by. */
export interface CrewRequest {
  /** `PUT /fixtures/:id/prediction` */
  route: string;
  params?: Readonly<Record<string, string>>;
  query?: Readonly<Record<string, string>>;
  body?: object;
}

export interface CrewAnswer {
  status: number;
  /** The answer read as JSON, or null when it is none. */
  body: unknown;
  took_ms: number;
}

export type Ask = (request: CrewRequest) => Promise<CrewAnswer>;

/** It was stopped, or its account is not to be used: nothing more is asked of the site. */
export class CrewStoppedError extends Error {}

/** No answer in the time a member would give it. */
export class CrewUnansweredError extends Error {
  constructor(readonly route: string) {
    super(`no answer to ${route}`);
  }
}

/** The address of a request, each value written as one part of it. */
export function urlOf({ route, params = {}, query = {} }: CrewRequest): string {
  const path = route.slice(route.indexOf(' ') + 1).replace(/:([a-z_]+)/gi, (_, name: string) => {
    const value = params[name];
    if (value === undefined || value === '') throw new Error(`${route} without its ${name}`);
    // The one part of an address that is not itself: it would lead to another route.
    if (/^\.{1,2}$/.test(value)) throw new Error(`${route} with "${value}" for its ${name}`);
    return encodeURIComponent(value);
  });
  if (CLOSED.test(path)) throw new Error(`${route} is closed to the crew`);
  const search = new URLSearchParams(query).toString();
  return search === '' ? path : `${path}?${search}`;
}

/**
 * Asks the site what a member's browser would, as one of the crew (T-2454,
 * D-658 point 4): through the server's own `inject`, so with every check, limit
 * and log a member's request meets, and without a network.
 *
 * The session is made for the act and ended with it, and before every request
 * it is asked again whether that one still acts.
 */
@Injectable()
export class CrewCaller {
  private readonly logger = new Logger(CrewCaller.name);

  constructor(
    private readonly host: HttpAdapterHost,
    private readonly identity: IdentityService,
    private readonly journal: CrewJournalStore,
  ) {}

  /** Runs `work` with the means to ask as this one, whose requests carry `id` in the log. */
  async as<T>(
    member: { id: string; name: string; user_id: string },
    work: (ask: Ask) => Promise<T>,
  ): Promise<T> {
    const session = await this.identity.startCrewSession(member.user_id);
    if (session === null) throw new CrewStoppedError(member.name);
    const asked = new Set<Promise<unknown>>();
    try {
      return await work(async (request) => {
        if (!(await this.journal.acts(member.name))) throw new CrewStoppedError(member.name);
        const answer = await this.ask(request, session, member.id, asked);
        // Stopped between the question and the request: no fault of the site's.
        if (answer.status === 401 && !(await this.journal.acts(member.name)))
          throw new CrewStoppedError(member.name);
        return answer;
      });
    } finally {
      // One that was given up on goes on in the server: the act ends after it, so
      // that nothing is written in its name once it is said to have ended.
      await settled(asked);
      // Its session ends by itself within the hour; what it did is done either way.
      await this.identity
        .logout(session)
        .catch((error: unknown) =>
          this.logger.warn(`the session of ${member.name} stays open: ${String(error)}`),
        );
    }
  }

  private async ask(
    request: CrewRequest,
    session: string,
    id: string,
    asked: Set<Promise<unknown>>,
  ): Promise<CrewAnswer> {
    const server = this.host.httpAdapter.getInstance<FastifyInstance>();
    const method = request.route.slice(0, request.route.indexOf(' ')) as 'GET';
    const started = performance.now();
    const url = urlOf(request);
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new CrewUnansweredError(request.route)), PATIENCE_MS);
    });
    try {
      const sent = server.inject({
        method,
        url,
        headers: {
          cookie: `${SESSION_COOKIE}=${encodeURIComponent(session)}`,
          'user-agent': CREW_USER_AGENT,
          'x-request-id': `crew-${id}`,
        },
        ...(request.body === undefined ? {} : { payload: request.body }),
      });
      asked.add(sent);
      const answer = await Promise.race([sent, late]);
      return {
        status: answer.statusCode,
        body: read(answer.body),
        took_ms: Math.round(performance.now() - started),
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

/** When all of these have ended, or after a minute. */
async function settled(asked: ReadonlySet<Promise<unknown>>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    Promise.allSettled(asked),
    new Promise((resolve) => {
      timer = setTimeout(resolve, SETTLE_MS);
    }),
  ]);
  clearTimeout(timer);
}

function read(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}
