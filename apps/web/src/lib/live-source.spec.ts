import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LITE_POLL_MS } from './lite';
import { FALLBACK_FIRST_POLL_MS, openLiveSource, pollUrl } from './live-source';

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
    const onPolling = vi.fn();
    const seen: string[] = [];
    const stop = openLiveSource(
      '/api/scores/stream?live=1',
      false,
      (source) => source.addEventListener('snapshot', () => seen.push(source.url)),
      onPolling,
      () => 0.5,
    );
    const held = FakeSource.opened[0]!;
    expect(held.url).toBe('/api/scores/stream?live=1');
    held.refuse();
    expect(onPolling).toHaveBeenCalledTimes(1);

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
    expect(onPolling).toHaveBeenCalledTimes(1);
    stop();
    vi.advanceTimersByTime(LITE_POLL_MS * 3);
    expect(FakeSource.opened).toHaveLength(3);
  });

  it('a refused poll asks again a minute later', () => {
    const stop = openLiveSource('/api/scores/stream', true, () => undefined);
    FakeSource.opened[0]!.refuse();
    vi.advanceTimersByTime(LITE_POLL_MS - 1);
    expect(FakeSource.opened).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSource.opened).toHaveLength(2);
    stop();
  });

  it('leaves a dropped connection to the browser’s own reconnect', () => {
    const onPolling = vi.fn();
    const stop = openLiveSource('/api/scores/stream', false, () => undefined, onPolling);
    const held = FakeSource.opened[0]!;
    held.readyState = FakeSource.CONNECTING;
    held.emit('error');
    vi.advanceTimersByTime(LITE_POLL_MS * 2);
    expect(onPolling).not.toHaveBeenCalled();
    expect(FakeSource.opened).toHaveLength(1);
    stop();
  });
});
