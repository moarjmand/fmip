/** SQL: whether these two are blocked, whichever of them did it. */
export const blocked = (one: string, other: string): string =>
  `EXISTS (SELECT 1 FROM user_block b
             WHERE (b.blocker_id = ${one} AND b.blocked_id = ${other})
                OR (b.blocker_id = ${other} AND b.blocked_id = ${one}))`;
