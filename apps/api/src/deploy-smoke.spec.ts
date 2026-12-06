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
  sessionCookie(setCookie: unknown, name?: string): string | null;
  cardsOf(scores: unknown): Card[];
  pickFixture(cards: Card[], now: Date, leadHours?: number): Card | null;
  utcDate(now: Date, days: number): string;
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

  it('picks the earliest scheduled match at least three hours ahead', async () => {
    const { pickFixture } = await load();
    const now = new Date('2026-12-06T12:00:00Z');
    const cards = [
      { id: 'live', status: 'live', kickoff_at: '2026-12-07T12:00:00Z' },
      { id: 'soon', status: 'scheduled', kickoff_at: '2026-12-06T14:00:00Z' },
      { id: 'late', status: 'scheduled', kickoff_at: '2026-12-07T20:00:00Z' },
      { id: 'next', status: 'scheduled', kickoff_at: '2026-12-07T13:00:00Z' },
    ];
    expect(pickFixture(cards, now)?.id).toBe('next');
    expect(pickFixture([cards[0]!, cards[1]!], now)).toBeNull();
  });

  it('dates in UTC', async () => {
    const { utcDate } = await load();
    expect(utcDate(new Date('2026-12-31T23:30:00Z'), 1)).toBe('2027-01-01');
  });

  it('walks sign-in, predict, chat and sign-out in that order', async () => {
    const { STEPS } = await load();
    expect(STEPS).toEqual([
      'login',
      'me',
      'pick',
      'predict',
      'read_back',
      'message',
      'unsend',
      'logout',
    ]);
  });
});

describe('the smoke keeps credentials off command lines and output', () => {
  it('passes them to the container by name only', () => {
    expect(wrapper).toMatch(/-e SMOKE_IDENTIFIER -e SMOKE_PASSWORD -e SMOKE_CONVERSATION/);
    expect(wrapper).not.toMatch(/-e SMOKE_PASSWORD=/);
    expect(wrapper).not.toMatch(/echo[^\n]*\$SMOKE_PASSWORD/);
  });

  it('refuses a credentials file others can read', () => {
    expect(wrapper).toMatch(/must be mode 600/);
  });

  it('never logs the password or the identifier', () => {
    expect(script).not.toMatch(/console\.log\([^)]*password/);
    expect(script).not.toMatch(/console\.log\([^)]*identifier/);
  });

  it('runs after a rollout only when configured, and a failure does not undo it', () => {
    expect(rollout).toMatch(/-f "\$HOME\/\.fmip-smoke"/);
    expect(rollout).toMatch(/bash deploy\/smoke-signed-in\.sh \|\|/);
  });
});
