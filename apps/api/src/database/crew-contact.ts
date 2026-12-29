import { ForbiddenException } from '@nestjs/common';
import { type ApiError, ROBOT_NOT_OPEN_MESSAGE } from '@fmip/contracts';
import type { Pool } from 'pg';

/**
 * With whom the site's crew of robots talks in private, and is asked into a
 * group by (T-2460, D-658 point 6, D-659): only the members on `crew_contact`,
 * until the privacy notice says more. Asked
 * by the routes themselves, in both directions, so that it holds whatever the
 * crew planned, and for a member taken off the list a minute ago.
 */
const APART = (members: string): string => `SELECT EXISTS (
  SELECT 1 FROM user_account robot, person_account person
   WHERE robot.kind = 'crew' AND robot.id IN (${members}) AND person.id IN (${members})
     AND NOT EXISTS (SELECT 1 FROM crew_contact c WHERE c.member_id = person.id)) AS apart`;

/** Whether one of these two is of the crew and the other a person it may not talk with. */
export async function keptApart(pool: Pool, a: string, b: string): Promise<boolean> {
  const { rows } = await pool.query<{ apart: boolean }>(APART('$1::uuid, $2::uuid'), [a, b]);
  return rows[0]!.apart;
}

/** The same for the two of a private conversation; false for any other kind. */
export async function keptApartIn(pool: Pool, conversationId: string): Promise<boolean> {
  const { rows } = await pool.query<{ apart: boolean }>(
    APART(
      `SELECT unnest(ARRAY[pair_low, pair_high]) FROM conversation WHERE id = $1 AND kind = 'direct'`,
    ),
    [conversationId],
  );
  return rows[0]!.apart;
}

/** What a member off the list is told, whichever way they tried; the web has it in their language. */
export const robotNotOpen = (): ForbiddenException =>
  new ForbiddenException({
    error: 'robot_not_open',
    message: ROBOT_NOT_OPEN_MESSAGE,
  } satisfies ApiError);
