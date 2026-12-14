import type { SocialVideoRenderJob } from '@fmip/contracts';
import {
  SOCIAL_VIDEO_EXAMPLE_JOB,
  SOCIAL_VIDEO_EXAMPLE_RESULT,
  SOCIAL_VIDEO_QUEUE,
} from '@fmip/contracts/console';
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { describe, expect, it } from 'vitest';
import {
  BullmqVideoRenderer,
  RENDER_ATTEMPTS,
  type RenderQueue,
  bullmqRenderQueue,
  readMeasure,
  readRenderResult,
} from './internal/bullmq-video-renderer';
import { StandInVideoRenderer } from './internal/stand-in-video-renderer';
import {
  DisabledVideoRenderer,
  type VideoRenderRequest,
  type VideoRenderer,
  socialVideoOn,
} from './video-renderer.port';

/**
 * The `VideoRenderer` port (T-1933, D-454 points 3 and 4): one spec, run
 * against the queue adapter (over a queue held in memory, so no Redis) and
 * against a stand-in with no queue at all. Both must keep the same rules:
 * nothing starts while a match is in play outside the morning window, never
 * two renders at once, and an outcome is read later.
 */
const EVENING = new Date('2026-12-12T20:00:00Z');
const MORNING = new Date('2026-12-12T07:00:00Z');

const request = (videoId: string): VideoRenderRequest => ({
  videoId,
  composition: SOCIAL_VIDEO_EXAMPLE_JOB.composition,
  aspect: SOCIAL_VIDEO_EXAMPLE_JOB.aspect,
  props: SOCIAL_VIDEO_EXAMPLE_JOB.props,
});
const A = '0d9c8b7a-6f5e-4d3c-9b2a-1f0e9d8c7b6a';
const B = '1e0d9c8b-7a6f-4e5d-8c3b-2a1f0e9d8c7b';

/** A queue in memory, with the worker's side driven by the spec. */
class MemoryQueue implements RenderQueue {
  readonly jobs = new Map<
    string,
    { data: SocialVideoRenderJob; state: string; returnValue: unknown; failedReason: string | null }
  >();
  down = false;
  closed = false;

  pending(): Promise<number> {
    if (this.down) return Promise.reject(new Error('connect ECONNREFUSED'));
    return Promise.resolve(
      [...this.jobs.values()].filter((j) => j.state === 'waiting' || j.state === 'active').length,
    );
  }
  add(data: SocialVideoRenderJob): Promise<void> {
    if (this.down) return Promise.reject(new Error('connect ECONNREFUSED'));
    // BullMQ ignores an add whose job id it already holds.
    if (!this.jobs.has(data.video_id))
      this.jobs.set(data.video_id, {
        data,
        state: 'waiting',
        returnValue: null,
        failedReason: null,
      });
    return Promise.resolve();
  }
  read(videoId: string) {
    return Promise.resolve(this.jobs.get(videoId) ?? null);
  }
  close(): Promise<void> {
    this.closed = true;
    return Promise.resolve();
  }
}

interface Harness {
  renderer: VideoRenderer;
  /** The live feed's answer for the next call. */
  live: { inPlay: number | null; throws: boolean };
  started(): string[];
  finish(videoId: string): void;
  fail(videoId: string, error: string): void;
}

function harnesses(): [string, () => Harness][] {
  const feed = () => {
    const live = { inPlay: 0 as number | null, throws: false };
    const read = (): Promise<number | null> =>
      live.throws ? Promise.reject(new Error('feed down')) : Promise.resolve(live.inPlay);
    return { live, read };
  };
  return [
    [
      'the queue adapter',
      () => {
        const { live, read } = feed();
        const queue = new MemoryQueue();
        return {
          renderer: new BullmqVideoRenderer(queue, read),
          live,
          started: () => [...queue.jobs.keys()],
          finish: (id) =>
            Object.assign(queue.jobs.get(id)!, {
              state: 'completed',
              returnValue: SOCIAL_VIDEO_EXAMPLE_RESULT,
            }),
          fail: (id, error) =>
            Object.assign(queue.jobs.get(id)!, { state: 'failed', failedReason: error }),
        };
      },
    ],
    [
      'a stand-in with no queue',
      () => {
        const { live, read } = feed();
        const renderer = new StandInVideoRenderer(read);
        return {
          renderer,
          live,
          started: () => renderer.started.map((r) => r.videoId),
          finish: (id) => renderer.finish(id, SOCIAL_VIDEO_EXAMPLE_RESULT),
          fail: (id, error) => renderer.fail(id, error),
        };
      },
    ],
  ];
}

describe.each(harnesses())('the video renderer port: %s', (_, make) => {
  it('starts nothing while a match is in play outside the morning window', async () => {
    const h = make();
    h.live.inPlay = 2;
    expect(await h.renderer.start(request(A), EVENING)).toEqual({
      started: false,
      why: 'outside_window',
      detail: 'match_in_play',
    });
    expect(h.started()).toEqual([]);
    expect(await h.renderer.outcome(A)).toEqual({ state: 'unknown' });
  });

  it('starts nothing outside the window when the live feed cannot be read', async () => {
    const h = make();
    h.live.inPlay = null;
    expect(await h.renderer.start(request(A), EVENING)).toMatchObject({
      started: false,
      why: 'outside_window',
    });
    h.live.throws = true;
    expect(await h.renderer.start(request(A), EVENING)).toMatchObject({
      started: false,
      why: 'outside_window',
    });
    expect(h.started()).toEqual([]);
  });

  it('starts in the morning window, and at any time while no match is in play', async () => {
    const morning = make();
    morning.live.inPlay = 3;
    expect(await morning.renderer.start(request(A), MORNING)).toEqual({ started: true });
    expect(morning.started()).toEqual([A]);

    const quiet = make();
    expect(await quiet.renderer.start(request(A), EVENING)).toEqual({ started: true });
    expect(await quiet.renderer.outcome(A)).toEqual({ state: 'pending' });
  });

  it('never has two renders at once', async () => {
    const h = make();
    expect(await h.renderer.start(request(A), MORNING)).toEqual({ started: true });
    expect(await h.renderer.start(request(B), MORNING)).toMatchObject({
      started: false,
      why: 'busy',
    });
    expect(await h.renderer.start(request(A), MORNING)).toMatchObject({
      started: false,
      why: 'busy',
    });
    expect(h.started()).toEqual([A]);

    // Two calls in the same instant: one starts, the other does not.
    const both = make();
    const answers = await Promise.all([
      both.renderer.start(request(A), MORNING),
      both.renderer.start(request(B), MORNING),
    ]);
    expect(answers.filter((a) => a.started)).toHaveLength(1);
    expect(both.started()).toHaveLength(1);

    // Once the first has ended, the next may start.
    h.finish(A);
    expect(await h.renderer.start(request(B), MORNING)).toEqual({ started: true });
    expect(h.started()).toEqual([A, B]);
  });

  it('answers the worker’s result once the render is done, and the error when it failed', async () => {
    const h = make();
    await h.renderer.start(request(A), MORNING);
    h.finish(A);
    expect(await h.renderer.outcome(A)).toEqual({
      state: 'rendered',
      result: SOCIAL_VIDEO_EXAMPLE_RESULT,
    });
    await h.renderer.start(request(B), MORNING);
    h.fail(B, 'Render timed out after 180 s');
    expect(await h.renderer.outcome(B)).toEqual({
      state: 'failed',
      error: 'Render timed out after 180 s',
    });
    expect(await h.renderer.outcome('2f1e0d9c-8b7a-4f6e-9d4c-3b2a1f0e9d8c')).toEqual({
      state: 'unknown',
    });
  });
});

describe('the queue adapter alone', () => {
  it('sends the contract’s job data, named by the clip’s id', async () => {
    const queue = new MemoryQueue();
    await new BullmqVideoRenderer(queue, () => Promise.resolve(0)).start(request(A), MORNING);
    expect(queue.jobs.get(A)!.data).toEqual({ ...SOCIAL_VIDEO_EXAMPLE_JOB, video_id: A });
    expect(RENDER_ATTEMPTS).toBe(2);
  });

  it('refuses as unavailable when the queue cannot be reached, and starts nothing', async () => {
    const queue = new MemoryQueue();
    queue.down = true;
    const renderer = new BullmqVideoRenderer(queue, () => Promise.resolve(0));
    expect(await renderer.start(request(A), MORNING)).toEqual({
      started: false,
      why: 'unavailable',
      detail: 'connect ECONNREFUSED',
    });
    queue.down = false;
    expect(await renderer.start(request(A), MORNING)).toEqual({ started: true });
  });

  it('fails a render whose answer cannot be read, rather than store it', async () => {
    const queue = new MemoryQueue();
    const renderer = new BullmqVideoRenderer(queue, () => Promise.resolve(0));
    await renderer.start(request(A), MORNING);
    Object.assign(queue.jobs.get(A)!, { state: 'completed', returnValue: { sha256: 'nope' } });
    expect(await renderer.outcome(A)).toMatchObject({ state: 'failed' });
    for (const answer of [
      null,
      'x',
      { ...SOCIAL_VIDEO_EXAMPLE_RESULT, sha256: SOCIAL_VIDEO_EXAMPLE_RESULT.sha256.toUpperCase() },
      { ...SOCIAL_VIDEO_EXAMPLE_RESULT, bytes: 0 },
      { ...SOCIAL_VIDEO_EXAMPLE_RESULT, duration_ms: 1.5 },
      { ...SOCIAL_VIDEO_EXAMPLE_RESULT, versions: { remotion: '4.0.541', browser: '' } },
    ])
      expect(readRenderResult(answer)).toBeNull();
    expect(readRenderResult({ ...SOCIAL_VIDEO_EXAMPLE_RESULT, extra: 1 })).toEqual(
      SOCIAL_VIDEO_EXAMPLE_RESULT,
    );
  });

  it("keeps the worker's measure when whole, and drops it -- never the render -- when not (T-2146)", () => {
    const measure = { render_ms: 40_000, cpu_ms: null, peak_memory_bytes: 700_000_000 };
    expect(readRenderResult({ ...SOCIAL_VIDEO_EXAMPLE_RESULT, measure })).toEqual({
      ...SOCIAL_VIDEO_EXAMPLE_RESULT,
      measure,
    });
    for (const bad of [
      null,
      { render_ms: -1, cpu_ms: 1, peak_memory_bytes: 1 },
      { render_ms: 1.5, cpu_ms: 1, peak_memory_bytes: 1 },
      { render_ms: 1, cpu_ms: 'x', peak_memory_bytes: 1 },
      { render_ms: 1, cpu_ms: 1 },
    ]) {
      expect(readMeasure(bad)).toBeNull();
      expect(readRenderResult({ ...SOCIAL_VIDEO_EXAMPLE_RESULT, measure: bad })).toEqual(
        SOCIAL_VIDEO_EXAMPLE_RESULT,
      );
    }
  });

  it('closes its queue on shutdown', async () => {
    const queue = new MemoryQueue();
    await new BullmqVideoRenderer(queue, () => Promise.resolve(0)).onApplicationShutdown();
    expect(queue.closed).toBe(true);
  });
});

describe('the switch', () => {
  it('is off unless SOCIAL_VIDEO is on', () => {
    expect(socialVideoOn({})).toBe(false);
    expect(socialVideoOn({ SOCIAL_VIDEO: '' })).toBe(false);
    expect(socialVideoOn({ SOCIAL_VIDEO: 'off' })).toBe(false);
    expect(socialVideoOn({ SOCIAL_VIDEO: 'true' })).toBe(false);
    expect(socialVideoOn({ SOCIAL_VIDEO: ' ON ' })).toBe(true);
  });

  it('starts nothing while off', async () => {
    const renderer = new DisabledVideoRenderer();
    expect(renderer.enabled).toBe(false);
    expect(await renderer.start()).toEqual({
      started: false,
      why: 'switched_off',
      detail: 'SOCIAL_VIDEO is not on',
    });
    expect(await renderer.outcome()).toEqual({ state: 'unknown' });
  });
});

const REDIS_URL = process.env.REDIS_URL;

describe.skipIf(REDIS_URL === undefined || REDIS_URL === '')('the queue adapter on Redis', () => {
  it('adds one job named by the clip’s id, counts it, reads it and takes no second one', async () => {
    const connection = { url: REDIS_URL!, maxRetriesPerRequest: null };
    const raw = new Queue(SOCIAL_VIDEO_QUEUE, { connection });
    const queue = bullmqRenderQueue(REDIS_URL!);
    const id = randomUUID();
    const other = randomUUID();
    try {
      // No worker consumes the queue here, so what is added stays waiting.
      await raw.drain();
      const renderer = new BullmqVideoRenderer(queue, () => Promise.resolve(0));
      expect(await renderer.outcome(id)).toEqual({ state: 'unknown' });
      expect(await renderer.start(request(id), MORNING)).toEqual({ started: true });
      expect(await queue.pending()).toBe(1);
      expect(await renderer.outcome(id)).toEqual({ state: 'pending' });
      expect(await renderer.start(request(other), MORNING)).toMatchObject({
        started: false,
        why: 'busy',
      });
      const job = await raw.getJob(id);
      expect(job?.data).toEqual({ ...SOCIAL_VIDEO_EXAMPLE_JOB, video_id: id });
      expect(job?.opts.attempts).toBe(RENDER_ATTEMPTS);
      expect(await raw.getJob(other)).toBeUndefined();
    } finally {
      await (await raw.getJob(id))?.remove();
      await raw.close();
      await queue.close();
    }
  });
});
