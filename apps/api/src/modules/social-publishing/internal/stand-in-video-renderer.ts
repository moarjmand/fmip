import type { SocialVideoRenderResult } from '@fmip/contracts';
import type {
  VideoRenderOutcome,
  VideoRenderRequest,
  VideoRenderStart,
  VideoRenderer,
} from '../video-renderer.port';
import { renderWindow } from './render-window';

/**
 * A renderer with no queue and no Remotion behind it (T-1933): it keeps the
 * port's rules -- the quiet window, one render at a time -- and a spec decides
 * what each render becomes. It shows that nothing outside the adapter knows
 * BullMQ (D-454 point 4), and stands in for the renderer in the API's specs.
 */
export class StandInVideoRenderer implements VideoRenderer {
  readonly name = 'stand-in';
  readonly enabled = true;
  /** Every clip handed over, in order. */
  readonly started: VideoRenderRequest[] = [];
  private readonly outcomes = new Map<string, VideoRenderOutcome>();

  constructor(private readonly matchesInPlay: () => Promise<number | null>) {}

  async start(request: VideoRenderRequest, now: Date = new Date()): Promise<VideoRenderStart> {
    const window = renderWindow(now, await this.matchesInPlay().catch(() => null));
    if (!window.open) return { started: false, why: 'outside_window', detail: window.why };
    const pending = [...this.outcomes.values()].filter((o) => o.state === 'pending').length;
    if (pending > 0) {
      return { started: false, why: 'busy', detail: `${pending} render waiting or running` };
    }
    if (!this.outcomes.has(request.videoId)) {
      this.started.push(request);
      this.outcomes.set(request.videoId, { state: 'pending' });
    }
    return { started: true };
  }

  outcome(videoId: string): Promise<VideoRenderOutcome> {
    return Promise.resolve(this.outcomes.get(videoId) ?? { state: 'unknown' });
  }

  /** The pending render finishes with this result. */
  finish(videoId: string, result: SocialVideoRenderResult): void {
    this.outcomes.set(videoId, { state: 'rendered', result });
  }

  /** The pending render fails for good. */
  fail(videoId: string, error: string): void {
    this.outcomes.set(videoId, { state: 'failed', error });
  }
}
