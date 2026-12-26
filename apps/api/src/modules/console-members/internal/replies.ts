import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { ApiError, ConsoleMe } from '@fmip/contracts';
import type { FastifyRequest } from 'fastify';
import type { ConsoleSessions } from '../../agents-console/console-sessions.service';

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

/** The same answer for an unknown id and for one that is no id. */
export const noSuchMember = (): NotFoundException =>
  new NotFoundException({ error: 'not_found', message: 'No such member.' } satisfies ApiError);

/** Asked for before anything typed is judged, so a stranger learns nothing from a refusal. */
export async function consolePerson(
  sessions: ConsoleSessions,
  request: FastifyRequest,
): Promise<ConsoleMe> {
  const person = await sessions.person(request);
  if (person === null) throw new UnauthorizedException(SIGNED_OUT);
  return person;
}
