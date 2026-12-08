import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LITE_POLL_MS } from './lite';
import {
  FALLBACK_FIRST_POLL_MS,
  POLL_BACKOFF_MAX_MS,
  STREAM_RETRY_MS,
  openLiveSource,
  pollUrl,
} from './live-source';

/** An EventSource with the three states, driven by hand. */
class FakeSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static opened: FakeSource[] = [];
  readyState = FakeSource.CONNECTING;
  closed = false;
  listeners = new Map<string, ((event: unknown) => void)[]>();
  constructor(readonly url: string) {
    FakeSource.opened.push(this);
  }
  addEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  emit(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener({ data: '{}' });
  }
  /** What the browser does with a 503: no reconnect, then `error`. */
  refuse(): void {
    this.readyState = FakeSource.CLOSED;
    this.emit('error');
  }
  close(): void {
    this.closed = true;
    this.readyState = FakeSource.CLOSED;
  }
}

describe('a refused stream falls back to the minute poll (T-2045, D-494)', () => {
  beforeEach(() => {
    FakeSource.opened = [];
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', FakeSource);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('adds the poll flag to the address with or without a query', () => {
    expect(pollUrl('/api/fixtures/x/stream')).toBe('/api/fixtures/x/stream?poll=1');
    expect(pollUrl('/api/scores/stream?live=1&locale=fa')).toBe(
      '/api/scores/stream?live=1&locale=fa&poll=1',
    );
  });

  it('polls after a short random wait, then every minute, and says so once', () => {
    const onMode = vi.fn();
    const seen: string[] = [];
    const stop = openLiveSource(
      '/api/scores/stream?live=1',
      false,
      (source) => source.addEventListener('snapshot', () => seen.push(source.url)),
      onMode,
      () => 0.5,
    );
    const held = FakeSource.opened[0]!;
    expect(held.url).toBe('/api/scores/stream?live=1');
    expect(onMode.mock.calls).toEqual([[false]]);
    held.refuse();
    expect(onMode.mock.calls).toEqual([[false], [true]]);

    const wait =
      FALLBACK_FIRST_POLL_MS.min +
      Math.floor(0.5 * (FALLBACK_FIRST_POLL_MS.max - FALLBACK_FIRST_POLL_MS.min));
    vi.advanceTimersByTime(wait - 1);
    expect(FakeSource.opened).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSource.opened).toHaveLength(2);
    const poll = FakeSource.opened[1]!;
    expect(poll.url).toBe('/api/scores/stream?live=1&poll=1');
    poll.emit('snapshot');
    expect(seen).toEqual(['/api/scores/stream?live=1&poll=1']);
    expect(poll.closed).toBe(true);

    vi.advanceTimersByTime(LITE_POLL_MS);
    expect(FakeSource.opened).toHaveLength(3);
    expect(onMode.mock.calls).toEqual([[false], [true]]);
    stop();
    vi.advanceTimersByTime(LITE_POLL_MS * 3);
    expect(FakeSource.opened).toHaveLength(3);
  });

  it('refused polls in a row back off to the cap, and a snapshot puts the poll back on its minute', () => {
    const stop = openLiveSource('/api/fixtures/x/stream', true, () => undefined);
    const waits: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const count = FakeSource.opened.length;
      FakeSource.opened[count - 1]!.refuse();
      let waited = 0;
      while (FakeSource.opened.length === count) {
        vi.advanceTimersByTime(LITE_POLL_MS / 4);
        waited += LITE_POLL_MS / 4;
      }
      waits.push(waited / LITE_POLL_MS);
    }
    expect(waits).toEqual([1, 2, 4, 8, 8, 8]);
    expect(POLL_BACKOFF_MAX_MS).toBe(8 * LITE_POLL_MS);

    FakeSource.opened.at(-1)!.emit('snapshot');
    const count = FakeSource.opened.length;
    vi.advanceTimersByTime(LITE_POLL_MS);
    expect(FakeSource.opened).toHaveLength(count + 1);
    // A refusal after a snapshot starts the back-off from a minute again.
    FakeSource.opened.at(-1)!.refuse();
    vi.advanceTimersByTime(LITE_POLL_MS);
    expect(FakeSource.opened).toHaveLength(count + 2);
    stop();
  });

  it('a poll answered stale (a match gone) backs off like a refused one (rev-2026-12-07-12)', () => {
    const stop = openLiveSource('/api/fixtures/x/stream', true, () => undefined);
    const first = FakeSource.opened[0]!;
    first.emit('stale');
    expect(first.closed).toBe(true);
    vi.advanceTimersByTime(LITE_POLL_MS);
    expect(FakeSource.opened).toHaveLength(2);
    FakeSource.opened[1]!.emit('stale');
    vi.advanceTimersByTime(LITE_POLL_MS);
    expect(FakeSource.opened).toHaveLength(2);
    vi.advanceTimersByTime(LITE_POLL_MS);
    expect(FakeSource.opened).toHaveLength(3);
    stop();
  });

  it('tries the held stream again about ten minutes after a refusal, and is judged as a stream once it opens', () => {
    const onMode = vi.fn();
    const stop = openLiveSource(
      '/api/scores/stream',
      false,
      () => undefined,
      onMode,
      () => 0,
    );
    FakeSource.opened[0]!.refuse();
    expect(onMode.mock.calls).toEqual([[false], [true]]);
    // Polls every minute until the retry time, each answered.
    const deadline = Date.now() + STREAM_RETRY_MS + LITE_POLL_MS;
    while (Date.now() < deadline) {
      vi.advanceTimersByTime(1_000);
      const last = FakeSource.opened.at(-1)!;
      if (last.url.endsWith('poll=1') && !last.closed) last.emit('snapshot');
    }
    const retry = FakeSource.opened.find((s, i) => i > 0 && !s.url.endsWith('poll=1'));
    expect(retry?.url).toBe('/api/scores/stream');
    retry!.emit('open');
    expect(onMode.mock.calls).toEqual([[false], [true], [false]]);

    // Refused again: back to the poll.
    retry!.refuse();
    expect(onMode.mock.calls.at(-1)).toEqual([true]);
    vi.advanceTimersByTime(FALLBACK_FIRST_POLL_MS.min);
    expect(FakeSource.opened.at(-1)!.url).toBe('/api/scores/stream?poll=1');
    stop();
  });

  it('leaves a dropped connection to the browser’s own reconnect', () => {
    const onMode = vi.fn();
    const stop = openLiveSource('/api/scores/stream', false, () => undefined, onMode);
    const held = FakeSource.opened[0]!;
    held.readyState = FakeSource.CONNECTING;
    held.emit('error');
    vi.advanceTimersByTime(LITE_POLL_MS * 2);
    expect(onMode.mock.calls).toEqual([[false]]);
    expect(FakeSource.opened).toHaveLength(1);
    stop();
  });
});
