import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ApiError, ConsoleMe } from '@fmip/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ConsoleSessions } from '../agents-console/console-sessions.service';
import { refuseOverRate } from '../rate-limits/rate-limits.service';
import type { ActOutcome, NoSiteRight } from './console-acting.service';

export const SIGNED_OUT: ApiError = {
  error: 'unauthenticated',
  message: 'Sign in to the console.',
};

export function invalid(fields: Record<string, string>): BadRequestException {
  return new BadRequestException({
    error: 'validation',
    message: 'The request is not valid.',
    fields,
  } satisfies ApiError);
}

/** Asked for before anything typed is judged, so a stranger learns nothing from a refusal. */
export async function consolePerson(
  sessions: ConsoleSessions,
  request: FastifyRequest,
): Promise<ConsoleMe> {
  const person = await sessions.person(request);
  if (person === null) throw new UnauthorizedException(SIGNED_OUT);
  return person;
}

const NO_RIGHT: Record<NoSiteRight, string> = {
  not_linked: 'No site account is behind this console account.',
  link_closed: 'The site account behind this console account is not an active administrator.',
};

/** What a change answers: its value, or the refusal the page puts into words. */
export function answerAct<T, R extends string = never>(
  reply: FastifyReply,
  outcome: ActOutcome<T, R>,
  refusals: Record<R, string>,
): T {
  switch (outcome.kind) {
    case 'done':
      return outcome.value;
    case 'refused':
      throw new ForbiddenException({
        error: 'forbidden',
        message: ({ ...NO_RIGHT, ...refusals } as Record<string, string>)[outcome.why]!,
      } satisfies ApiError);
    case 'conflict':
      throw new ConflictException({
        error: 'conflict',
        message: outcome.message,
      } satisfies ApiError);
    case 'limited':
      return refuseOverRate(
        reply,
        { ok: false, retryAfterSeconds: outcome.retryAfterSeconds },
        'That is the most of these an hour allows.',
      );
  }
}
