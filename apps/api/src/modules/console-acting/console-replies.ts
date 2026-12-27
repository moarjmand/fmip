import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ApiError, ConsoleMe } from '@fmip/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ConsolePeople, PasswordPurpose } from '../agents-console/console-people.service';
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

/** Wrong passwords here lock the name for 15 minutes, like a sign-in's (T-2286). */
const LOCKED_SECONDS = 15 * 60;

/** The console password typed again before a change that asks for it; a refusal ends the request. */
export async function passwordAgain(
  people: ConsolePeople,
  reply: FastifyReply,
  by: ConsoleMe,
  password: string,
  purpose: PasswordPurpose,
): Promise<void> {
  switch (await people.confirmPassword(by, password, purpose)) {
    case 'right':
      return;
    case 'wrong':
      throw invalid({ password: 'That is not your console password.' });
    case 'signed_out':
      throw new UnauthorizedException(SIGNED_OUT);
    case 'locked':
      return refuseOverRate(
        reply,
        { ok: false, retryAfterSeconds: LOCKED_SECONDS },
        'Too many wrong passwords.',
      );
  }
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
