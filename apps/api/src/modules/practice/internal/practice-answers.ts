import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ApiError } from '@fmip/contracts';
import type { Checked } from '../../console-acting/console-reasons';

/** The refusals the practice page's routes share. */
export function checked<T>(answer: Checked<T>): T {
  if (!answer.ok)
    throw new BadRequestException({
      error: 'validation',
      message: Object.values(answer.fields)[0] ?? 'The request is not valid.',
      fields: answer.fields,
    } satisfies ApiError);
  return answer.value;
}

export const signedOut = (): UnauthorizedException =>
  new UnauthorizedException({
    error: 'unauthenticated',
    message: 'Sign in to the console.',
  } satisfies ApiError);

export const conflict = (message: string): ConflictException =>
  new ConflictException({ error: 'conflict', message } satisfies ApiError);

export const absent = (what: 'run' | 'setting'): NotFoundException =>
  new NotFoundException({
    error: 'not_found',
    message: what === 'run' ? 'No such run here.' : 'No such setting here.',
  } satisfies ApiError);
