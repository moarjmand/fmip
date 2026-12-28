import { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { OWNER_TURN_MS, holdConsoleOwner } from './console-owner';

const DATABASE_URL = process.env['DATABASE_URL'];

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the console owner', () => {
  it(
    'is one spec file’s at a time',
    async () => {
      const pool = new Pool({ connectionString: DATABASE_URL });
      const order: string[] = [];
      try {
        const giveBack = await holdConsoleOwner(pool);
        const next = holdConsoleOwner(pool).then((end) => {
          order.push('the next one has it');
          return end;
        });
        await new Promise((resolve) => setTimeout(resolve, 200));
        order.push('the first gives it back');
        await giveBack();
        await (
          await next
        )();
        expect(order).toEqual(['the first gives it back', 'the next one has it']);
      } finally {
        await pool.end();
      }
    },
    OWNER_TURN_MS,
  );
});
