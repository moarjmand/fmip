// A short signed-in path after each deploy (T-2023, readiness item 8d86a46b).
//
// The daily QA walk reads public pages only, so a deploy that breaks sign-in,
// predicting or chat is not seen until a member reports it. This walks the
// three with one fixed internal account, against the api inside its own
// container (deploy/smoke-signed-in.sh runs it there), and leaves no trace a
// member can see: the prediction is the account's own, on a match tomorrow,
// and the chat message goes to a private conversation of the account and is
// removed straight after.
//
// Credentials come only from the environment (SMOKE_IDENTIFIER,
// SMOKE_PASSWORD, SMOKE_CONVERSATION); nothing here prints them. Exit 0 when
// every step passes, 1 when one fails, 3 when the account is not configured
// (the wrapper reports that as a skip).

export const STEPS = ['login', 'me', 'pick', 'predict', 'read_back', 'message', 'unsend', 'logout'];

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
 * The match to predict: scheduled, kicking off at least `leadHours` after
 * `now`, the earliest such, so the prediction is never near its lock. Pure.
 */
export function pickFixture(cards, now, leadHours = 3) {
  const earliest = now.getTime() + leadHours * 3_600_000;
  return (
    cards
      .filter((c) => c && c.status === 'scheduled' && Date.parse(c.kickoff_at) >= earliest)
      .sort((a, b) => Date.parse(a.kickoff_at) - Date.parse(b.kickoff_at))[0] ?? null
  );
}

/** A UTC date `days` after `now`, YYYY-MM-DD. Pure. */
export function utcDate(now, days) {
  return new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

async function run() {
  const base = process.env.SMOKE_BASE ?? `http://127.0.0.1:${process.env.API_PORT ?? 3001}`;
  const identifier = process.env.SMOKE_IDENTIFIER ?? '';
  const password = process.env.SMOKE_PASSWORD ?? '';
  const conversation = process.env.SMOKE_CONVERSATION ?? '';
  if (identifier === '' || password === '' || conversation === '') {
    console.log('SMOKE SKIP: the smoke account is not configured');
    process.exit(3);
  }

  const results = [];
  let cookie = null;
  const step = async (name, fn) => {
    const started = Date.now();
    try {
      const detail = await fn();
      results.push({ name, ok: true, ms: Date.now() - started, detail: detail ?? '' });
      return true;
    } catch (error) {
      results.push({
        name,
        ok: false,
        ms: Date.now() - started,
        detail: String(error?.message ?? error),
      });
      return false;
    }
  };
  const call = async (method, path, body) => {
    const headers = { accept: 'application/json' };
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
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
        const r = await call('GET', `/scores?from=${utcDate(now, 1)}&to=${utcDate(now, 2)}`);
        expect(r.status === 200, `HTTP ${r.status}`);
        fixture = pickFixture(cardsOf(r.json), now);
        expect(fixture !== null, 'no scheduled match tomorrow');
        return fixture.id;
      },
    ],
    [
      'predict',
      async () => {
        const r = await call('PUT', `/fixtures/${fixture.id}/prediction`, {
          outcome: 'draw',
          score: { home: 1, away: 1 },
          confidence: 1,
        });
        expect(r.status === 200, `HTTP ${r.status} ${r.json?.error ?? ''}`);
      },
    ],
    [
      'read_back',
      async () => {
        const r = await call('GET', `/fixtures/${fixture.id}/prediction`);
        expect(r.status === 200, `HTTP ${r.status}`);
        expect(r.json?.prediction?.outcome === 'draw', 'the stored prediction differs');
      },
    ],
    [
      'message',
      async () => {
        const r = await call('POST', `/me/conversations/${conversation}/messages`, {
          body: `deploy smoke ${now.toISOString()}`,
        });
        expect(r.status === 200 || r.status === 201, `HTTP ${r.status} ${r.json?.error ?? ''}`);
        messageId = r.json?.message?.id ?? null;
        expect(messageId !== null, 'no message id');
      },
    ],
    [
      'unsend',
      async () => {
        const r = await call('DELETE', `/me/conversations/${conversation}/messages/${messageId}`);
        expect(r.status === 204, `HTTP ${r.status}`);
      },
    ],
    [
      'logout',
      async () => {
        const r = await call('POST', '/auth/logout');
        expect(r.status === 204, `HTTP ${r.status}`);
        const after = await call('GET', '/auth/me');
        expect(after.status === 401, `still signed in (HTTP ${after.status})`);
      },
    ],
  ];

  for (const [name, fn] of flow) {
    const ok = await step(name, fn);
    if (!ok) break;
  }
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name} ${r.ms}ms${r.detail ? ` ${r.detail}` : ''}`);
  }
  const passed = results.length === STEPS.length && results.every((r) => r.ok);
  console.log(passed ? 'SMOKE PASS' : 'SMOKE FAIL');
  process.exit(passed ? 0 : 1);
}

if (process.env.SMOKE_RUN === '1') {
  run().catch((error) => {
    console.log(`SMOKE FAIL ${String(error?.message ?? error)}`);
    process.exit(1);
  });
}
