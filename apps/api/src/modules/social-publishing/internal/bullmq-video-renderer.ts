import type {
  SocialVideoMeasure,
  SocialVideoRenderJob,
  SocialVideoRenderResult,
} from '@fmip/contracts';
import { SOCIAL_VIDEO_QUEUE } from '@fmip/contracts/console';
import { Queue, type ConnectionOptions } from 'bullmq';
import type {
  VideoRenderOutcome,
  VideoRenderRequest,
  VideoRenderStart,
  VideoRenderer,
} from '../video-renderer.port';
import { renderWindow } from './render-window';

/**
 * The renderer on our own server (T-1933, D-454 point 3): the `renderer`
 * container consumes `social-video-render` at concurrency 1 (T-1932); this
 * adapter is the queue's only producer. It adds one job at a time, named by
 * the clip's id, and only in the quiet window. It never waits for a render:
 * `outcome` reads the job later.
 */

/** A render is tried twice: the worker cannot set it, so the producer does (T-1932's "retried once"). */
export const RENDER_ATTEMPTS = 2;
/** A finished job is kept this long, so its outcome can still be read after a restart. */
export const RENDER_JOB_KEPT_SECONDS = 24 * 60 * 60;
export const RENDER_JOB_NAME = 'render';

/** What the adapter needs of a queue; BullMQ's `Queue` behind it, a stand-in in the specs. */
export interface RenderQueue {
  /** Jobs waiting, delayed or running. */
  pending(): Promise<number>;
  add(data: SocialVideoRenderJob): Promise<void>;
  /** A job's state as BullMQ names it, with its answer or its failure; null when there is none. */
  read(
    videoId: string,
  ): Promise<{ state: string; returnValue: unknown; failedReason: string | null } | null>;
  close(): Promise<void>;
}

/** BullMQ's queue as the adapter uses it. */
export function bullmqRenderQueue(url: string): RenderQueue {
  const connection: ConnectionOptions = { url, maxRetriesPerRequest: null };
  const queue = new Queue<SocialVideoRenderJob, SocialVideoRenderResult>(SOCIAL_VIDEO_QUEUE, {
    connection,
  });
  return {
    async pending() {
      const counts = await queue.getJobCounts(
        'waiting',
        'active',
        'delayed',
        'prioritized',
        'waiting-children',
      );
      return Object.values(counts).reduce((sum, count) => sum + count, 0);
    },
    async add(data) {
      await queue.add(RENDER_JOB_NAME, data, {
        jobId: data.video_id,
        attempts: RENDER_ATTEMPTS,
        removeOnComplete: { age: RENDER_JOB_KEPT_SECONDS },
        removeOnFail: { age: RENDER_JOB_KEPT_SECONDS },
      });
    },
    async read(videoId) {
      const job = await queue.getJob(videoId);
      if (job === undefined || job === null) return null;
      return {
        state: await job.getState(),
        returnValue: job.returnvalue as unknown,
        failedReason: job.failedReason ?? null,
      };
    },
    close: () => queue.close(),
  };
}

const text = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** The worker's answer, checked: a queue is outside text, and the database would refuse less clearly. */
export function readRenderResult(value: unknown): SocialVideoRenderResult | null {
  if (typeof value !== 'object' || value === null) return null;
  const answer = value as Record<string, unknown>;
  const versions = answer['versions'];
  if (typeof versions !== 'object' || versions === null) return null;
  const { remotion, browser, template } = versions as Record<string, unknown>;
  const { sha256, bytes, duration_ms: duration } = answer;
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) return null;
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes <= 0) return null;
  if (typeof duration !== 'number' || !Number.isSafeInteger(duration) || duration <= 0) return null;
  if (!text(remotion) || !text(browser) || !text(template)) return null;
  const result: SocialVideoRenderResult = {
    sha256,
    bytes,
    duration_ms: duration,
    versions: { remotion, browser, template },
  };
  const measure = readMeasure(answer['measure']);
  return measure === null ? result : { ...result, measure };
}

const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/**
 * The render's measure (T-2146), when the worker sent one whole; else null,
 * and the clip is simply not measured -- a bad measure never fails a render.
 */
export function readMeasure(value: unknown): SocialVideoMeasure | null {
  if (typeof value !== 'object' || value === null) return null;
  const { render_ms, cpu_ms, peak_memory_bytes } = value as Record<string, unknown>;
  if (!count(render_ms)) return null;
  if (cpu_ms !== null && !count(cpu_ms)) return null;
  if (peak_memory_bytes !== null && !count(peak_memory_bytes)) return null;
  return { render_ms, cpu_ms, peak_memory_bytes };
}

export class BullmqVideoRenderer implements VideoRenderer {
  readonly name = 'remotion-bullmq';
  readonly enabled = true;
  /** Held while a `start` is between its count and its add, so two calls here never both add. */
  private starting = false;

  constructor(
    private readonly queue: RenderQueue,
    /** The live feed's count of matches in play, or null when it cannot be read. */
    private readonly matchesInPlay: () => Promise<number | null>,
  ) {}

  async start(request: VideoRenderRequest, now: Date = new Date()): Promise<VideoRenderStart> {
    if (this.starting) {
      return { started: false, why: 'busy', detail: 'another render is being started' };
    }
    this.starting = true;
    try {
      const inPlay = await this.matchesInPlay().catch(() => null);
      const window = renderWindow(now, inPlay);
      if (!window.open) return { started: false, why: 'outside_window', detail: window.why };
      let pending: number;
      try {
        pending = await this.queue.pending();
      } catch (error) {
        return { started: false, why: 'unavailable', detail: message(error) };
      }
      if (pending > 0) {
        return { started: false, why: 'busy', detail: `${pending} render waiting or running` };
      }
      try {
        await this.queue.add({
          video_id: request.videoId,
          composition: request.composition,
          aspect: request.aspect,
          props: request.props,
        });
      } catch (error) {
        return { started: false, why: 'unavailable', detail: message(error) };
      }
      return { started: true };
    } finally {
      this.starting = false;
    }
  }

  async outcome(videoId: string): Promise<VideoRenderOutcome> {
    const job = await this.queue.read(videoId);
    if (job === null) return { state: 'unknown' };
    if (job.state === 'completed') {
      const result = readRenderResult(job.returnValue);
      return result === null
        ? { state: 'failed', error: 'the renderer answered a result that cannot be read' }
        : { state: 'rendered', result };
    }
    if (job.state === 'failed') {
      return { state: 'failed', error: job.failedReason ?? 'the render failed' };
    }
    return job.state === 'unknown' ? { state: 'unknown' } : { state: 'pending' };
  }

  /** Nest calls this on shutdown; the queue's connection is this adapter's to close. */
  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }
}

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
