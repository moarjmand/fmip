// A short signed-in path after each deploy (T-2023, readiness item 8d86a46b).
//
// The daily QA walk reads public pages only, so a deploy that breaks sign-in,
// predicting or chat is not seen until a member reports it. This walks the
// three with one fixed internal account, against the api inside its own
// container (deploy/smoke-signed-in.sh runs it there), and writes nothing a
// member can see or that any count reads:
//
// - predicting is exercised on a match that has already kicked off, where the
//   only right answer is 409 `locked`: sign-in, the route, validation and the
//   lock all run, and no prediction is stored -- so no community consensus,
//   rating or leaderboard ever counts the smoke (review rev-2026-12-06-04);
// - the account's own prediction history is read back;
// - the chat message goes to a private conversation of the account and is
//   removed straight after; a chat paused by an administrator (503, T-2016)
//   is a skip, not a failure.
//
// Every request has a 15 s limit (review rev-2026-12-06-05), and the session
// is signed out whatever failed. Credentials come only from the environment
// (SMOKE_IDENTIFIER, SMOKE_PASSWORD, SMOKE_CONVERSATION); nothing here prints
// them. Exit 0 when every step passed or was skipped, 1 when one failed, 3
// when the account is not configured.

export const STEPS = ['login', 'me', 'pick', 'predict_locked', 'history', 'message', 'unsend'];

export const REQUEST_TIMEOUT_MS = 15_000;

/** The session cookie out of a Set-Cookie header, or null. Pure. */
export function sessionCookie(setCookie, name = 'fmip_session') {
  if (typeof setCookie !== 'string') return null;
  for (const part of setCookie.split(/,(?=\s*[A-Za-z0-9_\-]+=)/)) {
    const first = part.trim().split(';')[0];
    const eq = first.indexOf('=');
    if (eq > 0 && first.slice(0, eq) === name && first.length > eq + 1) {
      return `${name}=${first.slice(eq + 1)}`;
    }
  }
  return null;
}

/** Every card of a /scores response, pinned and grouped. Pure. */
export function cardsOf(scores) {
  const out = [];
  for (const card of scores?.pinned ?? []) out.push(card);
  for (const group of scores?.groups ?? []) {
    for (const card of group.cards ?? group.fixtures ?? []) out.push(card);
  }
  return out;
}

/**
 * The match to try a prediction on: one that kicked off at least `minutes`
 * before `now` and is live or over, so the lock must refuse it -- the most
 * recent such. `null` when there is none. Pure.
 */
export function pickLockedFixture(cards, now, minutes = 15) {
  const latest = now.getTime() - minutes * 60_000;
  return (
    cards
      .filter(
        (c) =>
          c &&
          (c.status === 'live' || c.status === 'finished') &&
          Date.parse(c.kickoff_at) <= latest,
      )
      .sort((a, b) => Date.parse(b.kickoff_at) - Date.parse(a.kickoff_at))[0] ?? null
  );
}

/** A UTC date `days` after `now`, YYYY-MM-DD. Pure. */
export function utcDate(now, days) {
  return new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

/** The run's verdict from its step results. Pure. */
export function verdict(results) {
  if (results.some((r) => r.state === 'fail')) return 'FAIL';
  return results.length === STEPS.length ? 'PASS' : 'FAIL';
}

class Skip extends Error {}

async function run() {
  const base = process.env.SMOKE_BASE ?? `http://127.0.0.1:${process.env.API_PORT ?? 3001}`;
  const identifier = process.env.SMOKE_IDENTIFIER ?? '';
  const password = process.env.SMOKE_PASSWORD ?? '';
  const conversation = process.env.SMOKE_CONVERSATION ?? '';
  if (identifier === '' || password === '' || conversation === '') {
    console.log('SMOKE SKIP: the smoke account is not configured');
    process.exit(3);
  }

  let cookie = null;
  const call = async (method, path, body) => {
    const headers = { accept: 'application/json' };
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, setCookie: res.headers.get('set-cookie') };
  };
  const expect = (cond, message) => {
    if (!cond) throw new Error(message);
  };

  const now = new Date();
  let fixture = null;
  let messageId = null;
  let chatPaused = false;

  const flow = [
    [
      'login',
      async () => {
        const r = await call('POST', '/auth/login', { identifier, password });
        expect(r.status === 200, `HTTP ${r.status} ${r.json?.error ?? ''}`);
        cookie = sessionCookie(r.setCookie);
        expect(cookie !== null, 'no session cookie');
      },
    ],
    [
      'me',
      async () => {
        const r = await call('GET', '/auth/me');
        expect(r.status === 200, `HTTP ${r.status}`);
        expect(r.json?.user?.email_verified === true, 'the account is not verified');
      },
    ],
    [
      'pick',
      async () => {
        const r = await call('GET', `/scores?from=${utcDate(now, -1)}&to=${utcDate(now, 0)}`);
        expect(r.status === 200, `HTTP ${r.status}`);
        fixture = pickLockedFixture(cardsOf(r.json), now);
        if (fixture === null) throw new Skip('no match kicked off yesterday or today');
        return fixture.id;
      },
    ],
    [
      'predict_locked',
      async () => {
        if (fixture === null) throw new Skip('no match to try');
        const r = await call('PUT', `/fixtures/${fixture.id}/prediction`, {
          outcome: 'draw',
          score: { home: 1, away: 1 },
          confidence: 1,
        });
        expect(
          r.status === 409 && r.json?.error === 'locked',
          `HTTP ${r.status} ${r.json?.error ?? ''}, not locked`,
        );
      },
    ],
    [
      'history',
      async () => {
        const r = await call('GET', '/me/predictions');
        expect(r.status === 200, `HTTP ${r.status}`);
      },
    ],
    [
      'message',
      async () => {
        const r = await call('POST', `/me/conversations/${conversation}/messages`, {
          body: `deploy smoke ${now.toISOString()}`,
        });
        if (r.status === 503 && r.json?.error === 'posting_paused') {
          chatPaused = true;
          throw new Skip('chat is paused by an administrator');
        }
        expect(r.status === 200 || r.status === 201, `HTTP ${r.status} ${r.json?.error ?? ''}`);
        messageId = r.json?.message?.id ?? null;
        expect(messageId !== null, 'no message id');
      },
    ],
    [
      'unsend',
      async () => {
        if (chatPaused) throw new Skip('chat is paused');
        expect(messageId !== null, 'nothing to remove');
        const r = await call('DELETE', `/me/conversations/${conversation}/messages/${messageId}`);
        expect(r.status === 204, `HTTP ${r.status}`);
      },
    ],
  ];

  const results = [];
  for (const [name, fn] of flow) {
    const started = Date.now();
    try {
      const detail = await fn();
      results.push({ name, state: 'pass', ms: Date.now() - started, detail: detail ?? '' });
    } catch (error) {
      const skip = error instanceof Skip;
      results.push({
        name,
        state: skip ? 'skip' : 'fail',
        ms: Date.now() - started,
        detail: String(error?.message ?? error),
      });
      // Nothing after a failed sign-in can run; anything else goes on.
      if (!skip && (name === 'login' || name === 'me')) break;
    }
  }

  // Signed out whatever happened, so no smoke session is left open.
  let signedOut = 'no session';
  if (cookie !== null) {
    try {
      const r = await call('POST', '/auth/logout');
      const after = await call('GET', '/auth/me');
      signedOut =
        r.status === 204 && after.status === 401 ? 'ok' : `HTTP ${r.status}/${after.status}`;
    } catch (error) {
      signedOut = String(error?.message ?? error);
    }
  }

  for (const r of results) {
    console.log(`${r.state.toUpperCase()} ${r.name} ${r.ms}ms${r.detail ? ` ${r.detail}` : ''}`);
  }
  console.log(
    `${signedOut === 'ok' || signedOut === 'no session' ? 'PASS' : 'FAIL'} logout ${signedOut}`,
  );
  const passed = verdict(results) === 'PASS' && (signedOut === 'ok' || signedOut === 'no session');
  console.log(passed ? 'SMOKE PASS' : 'SMOKE FAIL');
  process.exit(passed ? 0 : 1);
}

if (process.env.SMOKE_RUN === '1') {
  run().catch((error) => {
    console.log(`SMOKE FAIL ${String(error?.message ?? error)}`);
    process.exit(1);
  });
}
