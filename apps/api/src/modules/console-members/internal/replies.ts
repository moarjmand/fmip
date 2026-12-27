import { NotFoundException } from '@nestjs/common';
import type { ApiError } from '@fmip/contracts';

/** The same answer for an unknown id and for one that is no id. */
export const noSuchMember = (): NotFoundException =>
  new NotFoundException({ error: 'not_found', message: 'No such member.' } satisfies ApiError);
