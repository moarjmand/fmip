import type {
  SocialVideoAspect,
  SocialVideoFormat,
  SocialVideoProps,
  SocialVideoRenderResult,
} from '@fmip/contracts';

/**
 * Where a stored clip is rendered (T-1933, D-454 point 4), behind one port.
 *
 * The rest of the module knows nothing of Remotion or BullMQ: the adapter on
 * our own server is `internal/bullmq-video-renderer.ts`, and a renderer off
 * the server can replace it without touching anything else.
 *
 * A render takes minutes, so the port does not wait for it: `start` hands a
 * clip over or says why not, and `outcome` is asked later (the job's next
 * tick) for what became of it.
 */

/** One stored clip as it is rendered: its id, composition, aspect and frozen props. */
export interface VideoRenderRequest {
  /** The `social_video` row's id; the files are named by it. */
  videoId: string;
  composition: SocialVideoFormat;
  aspect: SocialVideoAspect;
  props: SocialVideoProps;
}

/**
 * Why a clip was not handed over. None of these is the clip's fault, and the
 * clip stays `queued`:
 * - `switched_off`: `SOCIAL_VIDEO` is not `on`, or the renderer is not configured;
 * - `outside_window`: a match is in play (or the live feed could not be read)
 *   and it is not the morning window;
 * - `busy`: another render is waiting or running -- never two at once;
 * - `unavailable`: the renderer could not be reached.
 */
export type VideoRenderRefusal = 'switched_off' | 'outside_window' | 'busy' | 'unavailable';

export type VideoRenderStart =
  { started: true } | { started: false; why: VideoRenderRefusal; detail: string };

/**
 * What became of a clip that was handed over:
 * - `pending`: waiting or rendering;
 * - `rendered`: the file and its poster are written; the result is the worker's;
 * - `failed`: the render failed for good (a timeout, a memory kill, refused props);
 * - `unknown`: the renderer holds no render of that id (lost, or never started).
 */
export type VideoRenderOutcome =
  | { state: 'pending' }
  | { state: 'rendered'; result: SocialVideoRenderResult }
  | { state: 'failed'; error: string }
  | { state: 'unknown' };

export interface VideoRenderer {
  /** The renderer behind the port (`remotion-bullmq`), for the logs and the health answer. */
  readonly name: string;
  /** Whether the switch is on and the renderer configured; `start` refuses `switched_off` otherwise. */
  readonly enabled: boolean;
  /**
   * Hands one clip to the renderer, at most one at a time and only in the
   * quiet window. Starting a clip the renderer already holds starts nothing
   * new: it answers `busy` while that render is pending.
   */
  start(request: VideoRenderRequest, now?: Date): Promise<VideoRenderStart>;
  outcome(videoId: string): Promise<VideoRenderOutcome>;
}

export const VIDEO_RENDERER = Symbol('VIDEO_RENDERER');

/** `SOCIAL_VIDEO=on` turns the video path on; anything else, and the default, is off. */
export function socialVideoOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.SOCIAL_VIDEO ?? 'off').trim().toLowerCase() === 'on';
}

/** The renderer while the switch is off: it starts nothing and holds nothing. */
export class DisabledVideoRenderer implements VideoRenderer {
  readonly name = 'off';
  readonly enabled = false;

  constructor(private readonly detail = 'SOCIAL_VIDEO is not on') {}

  start(): Promise<VideoRenderStart> {
    return Promise.resolve({ started: false, why: 'switched_off', detail: this.detail });
  }

  outcome(): Promise<VideoRenderOutcome> {
    return Promise.resolve({ state: 'unknown' });
  }
}
