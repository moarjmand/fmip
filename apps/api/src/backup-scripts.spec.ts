import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The restore drill's readiness wait (T-2084). The `postgres` image's
 * entrypoint first runs a temporary init server on the Unix socket only; a
 * `pg_isready` over the socket calls it ready, and the restore then meets the
 * server stopping for its real start. Only the real server listens on TCP, so
 * every readiness ask names `-h 127.0.0.1`, the wait is long enough for a busy
 * machine, and a server that never answers ends the drill through `die`, which
 * records the reason, rather than through `set -e` with no verdict.
 */
const DRILL = readFileSync(
  join(__dirname, '..', '..', '..', 'scripts', 'backup', 'restore-drill.sh'),
  'utf8',
);

describe('scripts/backup/restore-drill.sh: the throwaway postgres is ready over TCP (T-2084)', () => {
  const asks = DRILL.split('\n').filter(
    (line) => /\bpg_isready\b/.test(line) && !/^\s*#/.test(line),
  );

  it('asks pg_isready over TCP on 127.0.0.1 every time', () => {
    expect(asks.length).toBeGreaterThanOrEqual(2);
    for (const line of asks) expect(line).toContain('pg_isready -h 127.0.0.1 ');
  });

  it('waits up to 180 seconds and dies with a reason when the server never answers', () => {
    expect(DRILL).toMatch(
      /for _ in \$\(seq 1 180\); do\n\s+if docker exec "\$CONTAINER" pg_isready -h 127\.0\.0\.1/,
    );
    expect(DRILL).toMatch(
      /docker exec "\$CONTAINER" pg_isready -h 127\.0\.0\.1 -U drill -d drill > \/dev\/null \|\|\n\s+die "/,
    );
  });
});
