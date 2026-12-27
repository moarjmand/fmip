import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ApiError, ConsoleMe } from '@fmip/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ConsoleSessions } from '../../agents-console/console-sessions.service';
import { refuseOverRate } from '../../rate-limits/rate-limits.service';
import type { Checked } from './competitor-rules';
import { type Outcome, PICTURE_CEILING } from './competitor-writes';

/** Asked for before anything sent is judged, so a stranger learns nothing from a refusal. */
export async function consolePerson(
  sessions: ConsoleSessions,
  request: FastifyRequest,
): Promise<ConsoleMe> {
  const person = await sessions.person(request);
  if (person === null)
    throw new UnauthorizedException({
      error: 'unauthenticated',
      message: 'Sign in to the console.',
    } satisfies ApiError);
  return person;
}

export function invalid(fields: Record<string, string>): BadRequestException {
  return new BadRequestException({
    error: 'validation',
    message: Object.values(fields)[0] ?? 'The request is not valid.',
    fields,
  } satisfies ApiError);
}

export function checked<T>(answer: Checked<T>): T {
  if (!answer.ok) throw invalid(answer.fields);
  return answer.value;
}

/** The same answer for an unknown id and for one that is no id. */
export const nothingThere = (): NotFoundException =>
  new NotFoundException({ error: 'not_found', message: 'No such thing here.' } satisfies ApiError);

const CEILING_WORDS: Record<string, string> = {
  [PICTURE_CEILING]: 'That is the most pictures an hour allows.',
  // The requests page's own sentence: an idea that becomes a request counts there too.
  console_request: 'That is the most changes to the requests an hour allows.',
};

/** A write's outcome as the route's answer: its value, or 404, 409 or 429. */
export function settled<T>(outcome: Outcome<T>, reply: FastifyReply): T {
  switch (outcome.kind) {
    case 'done':
      return outcome.value;
    case 'missing':
      throw nothingThere();
    case 'refused':
      throw new ConflictException({
        error: 'conflict',
        message: outcome.reason,
      } satisfies ApiError);
    case 'limited':
      return refuseOverRate(
        reply,
        { ok: false, retryAfterSeconds: outcome.retryAfterSeconds },
        CEILING_WORDS[outcome.ceiling] ?? 'That is the most changes an hour allows.',
      );
  }
}
