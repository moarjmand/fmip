import { createHash } from 'node:crypto';
import { type SecretBox, credentialAad } from './secret-box';

/**
 * How this product asks Buffer anything (T-2330, D-600; taken out of
 * `buffer-publisher.ts`, D-427 point 10): one GraphQL endpoint, the key read
 * from `social_credential` and opened here and nowhere else, one request at a
 * time and at most one every two seconds whoever asks, and the pause a 429
 * names kept for every asker, since Buffer counts the whole account.
 *
 * What an answer means is its asker's to say: `buffer-publisher.ts` for the
 * posts we send, `buffer-insights.ts` for how they were received. A key the
 * readings are refused with is never held against publishing.
 *
 * `fetch` only, a redirect refused, an answer read to 2 MB and no further and
 * held to the shape `GraphAnswer` says, and the key never in an error, a log
 * line or an answer: every message from below is scrubbed of it and cut short.
 */

export const BUFFER_ENDPOINT = 'https://api.buffer.com';
export const BUFFER_TIMEOUT_MS = 15_000;
export const BUFFER_MIN_GAP_MS = 2_000;
/** A 429 that names no pause: wait out Buffer's shortest window. */
export const BUFFER_DEFAULT_PAUSE_MS = 15 * 60 * 1000;
/** No pause is kept longer than this, whatever a 429 names: past it Buffer is asked again. */
export const BUFFER_MAX_PAUSE_MS = 24 * 60 * 60 * 1000;
/** Far more than any answer we ask for; a longer one is no answer. */
export const BUFFER_ANSWER_MAX_BYTES = 2_000_000;
export const BUFFER_PROVIDER = 'buffer';

/** The encrypted key as stored; opened only here. */
export interface StoredCredential {
  id: string;
  iv: Buffer;
  tag: Buffer;
  ciphertext: Buffer;
}

export interface SocialCredentialReader {
  credential(provider: string): Promise<StoredCredential | null>;
}

export interface BufferClientOptions {
  endpoint?: string;
  timeoutMs?: number;
  minGapMs?: number;
  /** The clock and the wait, for the tests. */
  clock?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface GraphAnswer {
  status: number;
  headers: Headers;
  body: {
    data?: Record<string, unknown> | null;
    errors?: { message?: string; extensions?: { code?: string } }[];
  } | null;
}

export type OpenedKey = { state: 'set'; key: string } | { state: 'not_set' | 'unreadable' };

export class BufferClient {
  readonly clock: () => number;
  private readonly endpoint: string;
  private readonly timeoutMs: number;
  private readonly minGapMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  /** Every request runs after the one before it, a publication's or a reading's. */
  private serial: Promise<unknown> = Promise.resolve();
  private lastRequestAt = Number.NEGATIVE_INFINITY;
  private pausedTill: number | null = null;

  constructor(
    private readonly credentials: SocialCredentialReader,
    private readonly box: SecretBox | null,
    private readonly fetchImpl: typeof fetch = fetch,
    options: BufferClientOptions = {},
  ) {
    this.endpoint = options.endpoint ?? BUFFER_ENDPOINT;
    this.timeoutMs = options.timeoutMs ?? BUFFER_TIMEOUT_MS;
    this.minGapMs = options.minGapMs ?? BUFFER_MIN_GAP_MS;
    this.clock = options.clock ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  pausedUntil(now: Date = new Date(this.clock())): Date | null {
    return this.pausedTill !== null && this.pausedTill > now.getTime()
      ? new Date(this.pausedTill)
      : null;
  }

  /** Whether the answer is a rate limit's, and the pause it names, kept from now on (null: it is not one). */
  pauseIfLimited(answer: GraphAnswer): number | null {
    if (answer.status !== 429 && !hasCode(answer, 'RATE_LIMIT_EXCEEDED')) return null;
    const pause = pauseOf(answer.headers, this.clock());
    this.pausedTill = this.clock() + pause;
    return pause;
  }

  async readKey(): Promise<OpenedKey> {
    const row = await this.credentials.credential(BUFFER_PROVIDER);
    if (row === null) return { state: 'not_set' };
    if (this.box === null) return { state: 'unreadable' };
    try {
      const key = this.box.open(row, credentialAad(BUFFER_PROVIDER, row.id));
      return key.trim() === '' ? { state: 'unreadable' } : { state: 'set', key };
    } catch {
      return { state: 'unreadable' };
    }
  }

  request(
    key: string,
    query: string,
    variables: Record<string, unknown>,
    timeoutMs: number = this.timeoutMs,
  ): Promise<GraphAnswer> {
    const run = this.serial.then(() => this.requestNow(key, query, variables, timeoutMs));
    this.serial = run.catch(() => undefined);
    return run;
  }

  private async requestNow(
    key: string,
    query: string,
    variables: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<GraphAnswer> {
    const wait = this.lastRequestAt + this.minGapMs - this.clock();
    if (wait > 0) await this.sleep(wait);
    this.lastRequestAt = this.clock();
    const response = await this.fetchImpl(this.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ query, variables }),
      // The key goes to Buffer's own address or nowhere.
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    let text: string | null = null;
    try {
      text = await textOf(response);
    } catch (error) {
      // A body that never came: a 4xx or 5xx has said enough, a 200 has said nothing.
      if (response.ok) throw error;
    }
    return { status: response.status, headers: response.headers, body: bodyOf(text) };
  }
}

/** The answer's text; null when it is longer than any answer of ours. */
async function textOf(response: Response): Promise<string | null> {
  if (response.body === null) return null;
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString('utf8');
    length += value.byteLength;
    if (length > BUFFER_ANSWER_MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(Buffer.from(value));
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** GraphQL's answer, whatever came: an error we cannot read is still an error. */
function bodyOf(text: string | null): GraphAnswer['body'] {
  if (text === null) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(raw)) return null;
  const { data, errors } = raw;
  const listed =
    errors === undefined || errors === null ? [] : Array.isArray(errors) ? errors : [errors];
  return {
    data: isObject(data) ? data : null,
    errors: listed.map((error: unknown) => {
      if (!isObject(error)) return {};
      const code = isObject(error.extensions) ? error.extensions.code : undefined;
      return {
        ...(typeof error.message === 'string' ? { message: error.message } : {}),
        ...(typeof code === 'string' ? { extensions: { code } } : {}),
      };
    }),
  };
}

/** Whether any of the answer's errors carries GraphQL's code. */
export const hasCode = (answer: GraphAnswer, code: string): boolean =>
  (answer.body?.errors ?? []).some((e) => e.extensions?.code === code);

/** Buffer refused the key itself: a 401, or GraphQL's `UNAUTHORIZED`. */
export const refusesKey = (answer: GraphAnswer): boolean =>
  answer.status === 401 || hasCode(answer, 'UNAUTHORIZED');

export function messageOf(answer: GraphAnswer, key: string): string {
  const messages = (answer.body?.errors ?? [])
    .map((e) => e.message ?? e.extensions?.code ?? '')
    .filter((m) => m !== '');
  return scrub(messages.length > 0 ? messages.join('; ') : 'no message', key);
}

/** The key out of any text from below, and the text cut short. */
export function scrub(text: string, key: string): string {
  const clean = key === '' ? text : text.split(key).join('<key>');
  return clean.length > 300 ? `${clean.slice(0, 300)}...` : clean;
}

/**
 * The pause a 429 names: `Retry-After` (seconds or a date), else `RateLimit`'s
 * `t`, else 15 minutes; never more than `BUFFER_MAX_PAUSE_MS`.
 */
export function pauseOf(headers: Headers, now: number = Date.now()): number {
  return Math.min(namedPause(headers, now), BUFFER_MAX_PAUSE_MS);
}

function namedPause(headers: Headers, now: number): number {
  const retry = headers.get('retry-after');
  if (retry !== null) {
    if (/^\d+$/.test(retry.trim())) return Number(retry.trim()) * 1000;
    const at = Date.parse(retry);
    if (!Number.isNaN(at) && at > now) return at - now;
  }
  const limit = headers.get('ratelimit');
  const t = limit === null ? null : /(?:^|[;,\s])t=(\d+)/.exec(limit);
  if (t !== null && t !== undefined) return Number(t[1]) * 1000;
  return BUFFER_DEFAULT_PAUSE_MS;
}

/** A key's fingerprint, to tell keys apart without keeping one. */
export const fingerprintOf = (key: string): string =>
  createHash('sha256').update(key).digest('hex');
