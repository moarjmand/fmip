import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

// The signed-in smoke after a deploy (T-2023): its pure helpers, and the
// promises the wrapper and the rollout make about credentials and failure.

const ROOT = join(__dirname, '..', '..', '..');
const wrapper = readFileSync(join(ROOT, 'deploy', 'smoke-signed-in.sh'), 'utf8');
const rollout = readFileSync(join(ROOT, 'deploy', 'rollout.sh'), 'utf8');
const script = readFileSync(join(ROOT, 'deploy', 'smoke-signed-in.mjs'), 'utf8');

interface Card {
  id: string;
  status: string;
  kickoff_at: string;
}
interface Smoke {
  STEPS: string[];
  REQUEST_TIMEOUT_MS: number;
  sessionCookie(setCookie: unknown, name?: string): string | null;
  cardsOf(scores: unknown): Card[];
  pickLockedFixture(cards: Card[], now: Date, minutes?: number): Card | null;
  utcDate(now: Date, days: number): string;
  verdict(results: { state: string }[]): 'PASS' | 'FAIL';
}

async function load(): Promise<Smoke> {
  const url = pathToFileURL(join(ROOT, 'deploy', 'smoke-signed-in.mjs')).href;
  return (await import(url)) as Smoke;
}

describe('deploy/smoke-signed-in.mjs helpers', () => {
  it('takes the session cookie out of a Set-Cookie header, attributes dropped', async () => {
    const { sessionCookie } = await load();
    expect(sessionCookie('fmip_session=abc.def; Path=/; HttpOnly; SameSite=Lax')).toBe(
      'fmip_session=abc.def',
    );
    expect(
      sessionCookie('fmip_theme=dark; Path=/, fmip_session=xyz; Path=/; Expires=Wed, 09 Dec 2026'),
    ).toBe('fmip_session=xyz');
    expect(sessionCookie('fmip_session=; Max-Age=0')).toBeNull();
    expect(sessionCookie(null)).toBeNull();
  });

  it('reads pinned and grouped cards', async () => {
    const { cardsOf } = await load();
    const cards = cardsOf({
      pinned: [{ id: 'a' }],
      groups: [{ cards: [{ id: 'b' }] }, { fixtures: [{ id: 'c' }] }, {}],
    });
    expect(cards.map((c) => c.id)).toEqual(['a', 'b', 'c']);
    expect(cardsOf(null)).toEqual([]);
  });

  it('tries the prediction on the latest match already kicked off, so nothing is stored', async () => {
    const { pickLockedFixture } = await load();
    const now = new Date('2026-12-06T12:00:00Z');
    const cards = [
      { id: 'later', status: 'scheduled', kickoff_at: '2026-12-06T18:00:00Z' },
      { id: 'old', status: 'finished', kickoff_at: '2026-12-05T15:00:00Z' },
      { id: 'live', status: 'live', kickoff_at: '2026-12-06T11:30:00Z' },
      { id: 'just', status: 'live', kickoff_at: '2026-12-06T11:55:00Z' },
      { id: 'off', status: 'postponed', kickoff_at: '2026-12-06T10:00:00Z' },
    ];
    expect(pickLockedFixture(cards, now)?.id).toBe('live');
    expect(pickLockedFixture([cards[0]!, cards[4]!], now)).toBeNull();
  });

  it('passes only when every step ran and none failed; a skip is not a failure', async () => {
    const { STEPS, verdict } = await load();
    const all = STEPS.map(() => ({ state: 'pass' }));
    expect(verdict(all)).toBe('PASS');
    expect(verdict(all.map((r, i) => (i === 5 ? { state: 'skip' } : r)))).toBe('PASS');
    expect(verdict(all.map((r, i) => (i === 3 ? { state: 'fail' } : r)))).toBe('FAIL');
    expect(verdict(all.slice(0, 2))).toBe('FAIL');
  });

  it('limits every request', async () => {
    const { REQUEST_TIMEOUT_MS } = await load();
    expect(REQUEST_TIMEOUT_MS).toBeLessThanOrEqual(15_000);
    expect(script).toMatch(/signal: AbortSignal\.timeout\(REQUEST_TIMEOUT_MS\)/);
    expect(wrapper).toMatch(/timeout 150 docker compose exec/);
  });

  it('dates in UTC', async () => {
    const { utcDate } = await load();
    expect(utcDate(new Date('2026-12-31T23:30:00Z'), 1)).toBe('2027-01-01');
  });

  it('walks sign-in, a refused prediction, history and chat, and always signs out', async () => {
    const { STEPS } = await load();
    expect(STEPS).toEqual([
      'login',
      'me',
      'pick',
      'predict_locked',
      'history',
      'message',
      'unsend',
    ]);
    expect(script).toMatch(/r\.status === 409 && r\.json\?\.error === 'locked'/);
    expect(script).toMatch(/Signed out whatever happened/);
  });
});

describe('the smoke keeps credentials off command lines and output', () => {
  it('passes them to the container by name only', () => {
    expect(wrapper).toMatch(/-e SMOKE_IDENTIFIER -e SMOKE_PASSWORD -e SMOKE_CONVERSATION/);
    expect(wrapper).not.toMatch(/-e SMOKE_PASSWORD=/);
    expect(wrapper).not.toMatch(/echo[^\n]*\$SMOKE_PASSWORD/);
  });

  it('refuses a credentials file others can read, and is never traced', () => {
    expect(wrapper).toMatch(/must be mode 600/);
    expect(wrapper).toMatch(/^set \+x$/m);
  });

  it('never logs the password or the identifier', () => {
    expect(script).not.toMatch(/console\.log\([^)]*password/);
    expect(script).not.toMatch(/console\.log\([^)]*identifier/);
  });

  it('runs after a rollout only when configured, and a failure does not undo it', () => {
    expect(rollout).toMatch(/-f "\$\{FMIP_SMOKE_FILE:-\$HOME\/\.fmip-smoke\}"/);
    expect(script).toMatch(/r\.status === 503 && r\.json\?\.error === 'posting_paused'/);
    expect(rollout).toMatch(/bash deploy\/smoke-signed-in\.sh \|\| smoke=\$\?/);
    expect(rollout).toMatch(/3\) log "signed-in smoke skipped/);
  });
});
