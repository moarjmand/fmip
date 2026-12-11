import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { FailureCountsService } from '../failure-counts/failure-counts.service';
import { HighlightFeedService } from './highlight-feed.service';
import { type OfferedClip, PostgresHighlightFeedStore } from './internal/highlight-feed-store';
import { type LinkFetch, checkLink } from './internal/highlight-link';
import { clipProblem } from './internal/highlight-vetting';

export const HIGHLIGHT_LINK_CHECK_QUEUE = 'highlight-link-check';
export const HIGHLIGHT_LINK_CHECK_JOB = 'highlight-link-check-run';
/** Daily, in the quiet hours. */
export const HIGHLIGHT_LINK_CHECK_SCHEDULE = '41 4 * * *';
/** How a link's video is asked about: `HIGHLIGHT_LINK_FETCH` in tests. */
export const HIGHLIGHT_LINK_FETCH = Symbol('HIGHLIGHT_LINK_FETCH');
/** Each link is asked about once in this many days (`HIGHLIGHT_LINK_CHECK_DAYS`); a new one daily. */
export const HIGHLIGHT_LINK_CHECK_DAYS = Symbol('HIGHLIGHT_LINK_CHECK_DAYS');
export const DEFAULT_LINK_CHECK_DAYS = 7;
/** A pause between two asks to YouTube, so a run is a trickle, not a burst. */
const ASK_SPACING_MS = 500;
const ASK_TIMEOUT_MS = 10_000;
/** A clip stored within this long is asked about on every run. */
const NEW_CLIP_MS = 3 * 86_400_000;
/**
 * More links gone in one run than this share of those asked (with at least
 * `SUSPICIOUS_MINIMUM`) reads as a fault on the way to YouTube, not as videos
 * removed: the run withdraws none of them and says so.
 */
const SUSPICIOUS_SHARE = 0.25;
const SUSPICIOUS_MINIMUM = 10;

export function linkCheckDays(env: NodeJS.ProcessEnv): number {
  const raw = Number((env.HIGHLIGHT_LINK_CHECK_DAYS ?? '').trim());
  return Number.isInteger(raw) && raw >= 1 && raw <= 28 ? raw : DEFAULT_LINK_CHECK_DAYS;
}

/** One GET, following redirects, under a deadline; the body read only when it is JSON. */
export const fetchLink: LinkFetch = async (url) => {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; link-check)' },
  });
  if (response.ok && (response.headers.get('content-type') ?? '').includes('json')) {
    return { status: response.status, json: await response.json() };
  }
  await response.body?.cancel();
  return { status: response.status };
};

/**
 * Whether a clip is asked about at `now`: one stored in the last three days
 * always, the others a stable share a day, each once in `days`.
 */
export function dueAt(
  clip: Pick<OfferedClip, 'id' | 'createdAt'>,
  now: Date,
  days: number,
): boolean {
  if (now.getTime() - clip.createdAt.getTime() < NEW_CLIP_MS) return true;
  const day = Math.floor(now.getTime() / 86_400_000);
  return parseInt(clip.id.replace(/-/g, '').slice(0, 8), 16) % days === day % days;
}

export interface LinkCheckRun {
  started_at: string;
  finished_at: string;
  offered: number;
  refused_by_title: number;
  asked: number;
  gone: number;
  unknown: number;
  withdrawn: number;
  /** True when the run held back the links it found gone (see `SUSPICIOUS_SHARE`). */
  held_back: boolean;
}

/**
 * The highlight link check (T-2085): once a day, every clip the feed still
 * offers is read again by the title rules the feed now applies before storing
 * (`clipProblem`), and a share of them (all in `HIGHLIGHT_LINK_CHECK_DAYS`,
 * a clip stored in the last three days on every run) is asked about at
 * YouTube's public oEmbed endpoint, no key; the video's own title then goes
 * through the same rules. A clip that is not its match's highlights, or whose
 * video is gone, is withdrawn with its reason, as an editor's removal would;
 * an unknown answer hides nothing.
 * Scheduled only where `INGESTION_SCHEDULE=on`.
 */
@Injectable()
export class HighlightLinkCheckService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('HighlightLinkCheck');
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor(
    private readonly store: PostgresHighlightFeedStore,
    private readonly failures: FailureCountsService,
    @Inject(HIGHLIGHT_LINK_FETCH) private readonly fetchLink: LinkFetch,
    @Inject(HIGHLIGHT_LINK_CHECK_DAYS) private readonly days: number,
  ) {}

  /** The pause between two asks; a spec replaces it. */
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async run(now: Date = new Date()): Promise<LinkCheckRun> {
    const started = new Date();
    const offered = await this.store.offered();
    const summary: LinkCheckRun = {
      started_at: started.toISOString(),
      finished_at: started.toISOString(),
      offered: offered.length,
      refused_by_title: 0,
      asked: 0,
      gone: 0,
      unknown: 0,
      withdrawn: 0,
      held_back: false,
    };
    const gone: OfferedClip[] = [];
    for (const clip of offered) {
      const problem = clipProblem(clip.title, clip.facts);
      if (problem !== null) {
        summary.refused_by_title += 1;
        if (await this.withdraw(clip, `link check: ${problem}`)) summary.withdrawn += 1;
        continue;
      }
      if (!dueAt(clip, now, this.days)) continue;
      if (summary.asked > 0) await this.sleep(ASK_SPACING_MS);
      summary.asked += 1;
      const answer = await checkLink(clip.url, this.fetchLink);
      if (answer.state === 'gone') gone.push(clip);
      if (answer.state === 'unknown') summary.unknown += 1;
      if (answer.state !== 'available' || answer.title === null) continue;
      const named = clipProblem(answer.title, clip.facts);
      if (named !== null) {
        summary.refused_by_title += 1;
        if (await this.withdraw(clip, `link check: ${named} (${answer.title})`)) {
          summary.withdrawn += 1;
        }
      }
    }
    summary.gone = gone.length;
    if (gone.length >= SUSPICIOUS_MINIMUM && gone.length > summary.asked * SUSPICIOUS_SHARE) {
      summary.held_back = true;
      this.log.warn('too many highlight links gone at once: none withdrawn', {
        event: 'highlights.link_check_held_back',
        asked: summary.asked,
        gone: gone.length,
      });
    } else {
      for (const clip of gone) {
        if (await this.withdraw(clip, 'link check: video gone')) summary.withdrawn += 1;
      }
    }
    summary.finished_at = new Date().toISOString();
    this.log.log('highlight links checked', { event: 'highlights.link_check_ran', ...summary });
    return summary;
  }

  private async withdraw(clip: OfferedClip, reason: string): Promise<boolean> {
    const done = await this.store.withdraw(clip.id, reason);
    if (done) {
      this.log.log('highlight withdrawn by the link check', {
        event: 'highlights.link_withdrawn',
        fixture_id: clip.fixtureId,
        url: clip.url,
        reason,
      });
    }
    return done;
  }

  async onModuleInit(): Promise<void> {
    const url = process.env.REDIS_URL;
    if (!HighlightFeedService.scheduled() || url === undefined || url === '') return;
    const connection = { url, maxRetriesPerRequest: null };
    this.queue = new Queue(HIGHLIGHT_LINK_CHECK_QUEUE, { connection });
    this.worker = new Worker(HIGHLIGHT_LINK_CHECK_QUEUE, async () => this.run(), {
      connection,
      concurrency: 1,
    });
    this.worker.on('failed', (job, error) => {
      this.log.error('highlight link check threw', {
        event: 'highlights.link_check_threw',
        error: error.message,
      });
    });
    this.failures.watch(this.worker, HIGHLIGHT_LINK_CHECK_QUEUE);
    await this.queue.upsertJobScheduler(
      HIGHLIGHT_LINK_CHECK_JOB,
      { pattern: HIGHLIGHT_LINK_CHECK_SCHEDULE, tz: 'UTC' },
      { name: HIGHLIGHT_LINK_CHECK_JOB, opts: { removeOnComplete: 20, removeOnFail: 20 } },
    );
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    this.worker = null;
    this.queue = null;
  }
}
