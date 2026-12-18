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
import {
  LINK_CHECK_PREFIX,
  type OfferedClip,
  PostgresHighlightFeedStore,
} from './internal/highlight-feed-store';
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
 * More links gone in one run than this share of those YouTube answered (with
 * at least `SUSPICIOUS_MINIMUM`) reads as a fault on the way to YouTube, not
 * as videos removed: the run withdraws none of them and says so.
 */
const SUSPICIOUS_SHARE = 0.25;
const SUSPICIOUS_MINIMUM = 10;
/**
 * Title refusals withdrawn in one run, at most (rev-2026-12-11-08): the rest
 * wait for the next runs. More than `TITLE_HOLD_MINIMUM` refused at once reads
 * as a rule gone wrong, and the run withdraws none of them.
 */
export const TITLE_WITHDRAWALS_PER_RUN = 5;
const TITLE_HOLD_MINIMUM = 20;

export function linkCheckDays(env: NodeJS.ProcessEnv): number {
  const text = (env.HIGHLIGHT_LINK_CHECK_DAYS ?? '').trim();
  if (text === '') return DEFAULT_LINK_CHECK_DAYS;
  const raw = Number(text);
  if (!Number.isInteger(raw) || raw < 1 || raw > 28) {
    throw new Error(`HIGHLIGHT_LINK_CHECK_DAYS must be a whole number from 1 to 28, not "${text}"`);
  }
  return raw;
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
  /** Clips this check had withdrawn whose reason no longer holds, offered again. */
  restored: number;
  /** True when the run held back the links it found gone (see `SUSPICIOUS_SHARE`). */
  held_back: boolean;
  /** True when the run held back its title refusals (see `TITLE_HOLD_MINIMUM`). */
  titles_held_back: boolean;
}

/**
 * The highlight link check (T-2085, D-511): once a day, every clip the feed
 * still offers is read again by the title rules the feed applies before
 * storing (`clipProblem`), and a share of them (all in
 * `HIGHLIGHT_LINK_CHECK_DAYS`, a clip stored in the last three days on every
 * run) is asked about at YouTube's public oEmbed endpoint, no key; the
 * video's own title then goes through the same rules. A clip that is not its
 * match's highlights, or whose video is gone, is withdrawn with a reason that
 * starts `link check: ` -- at most `TITLE_WITHDRAWALS_PER_RUN` title refusals
 * a run, none when a run finds too many of either kind. An unknown answer
 * hides nothing.
 *
 * Reversible by the check itself: a clip it withdrew is asked about again on
 * its day, and offered again when its title passes the rules of the day and
 * YouTube answers that the video is there. An editor's removal is never
 * undone. Scheduled only where `INGESTION_SCHEDULE=on`.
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
    const clips = await this.store.checked();
    const summary: LinkCheckRun = {
      started_at: started.toISOString(),
      finished_at: started.toISOString(),
      offered: clips.filter((c) => c.withdrawnByCheck === null).length,
      refused_by_title: 0,
      asked: 0,
      gone: 0,
      unknown: 0,
      withdrawn: 0,
      restored: 0,
      held_back: false,
      titles_held_back: false,
    };
    const gone: OfferedClip[] = [];
    // T-2185: a clip refused by its video's own title is asked about once in
    // `days`, so it goes before those refused by the stored title, which every
    // run reads again: on a run that fills `TITLE_WITHDRAWALS_PER_RUN`, the
    // latter wait a day, the former would have waited a week (the Derby
    // debrief, refused on 2026-12-12 behind four stored-title refusals).
    const refusedByVideo: [OfferedClip, string][] = [];
    const refusedByStored: [OfferedClip, string][] = [];
    for (const clip of clips) {
      const problem = clipProblem(clip.title, clip.facts);
      if (problem !== null) {
        if (clip.withdrawnByCheck === null) refusedByStored.push([clip, problem]);
        continue;
      }
      if (!dueAt(clip, now, this.days)) continue;
      if (summary.asked > 0) await this.sleep(ASK_SPACING_MS);
      summary.asked += 1;
      const answer = await checkLink(clip.url, this.fetchLink);
      if (answer.state === 'unknown') {
        summary.unknown += 1;
        continue;
      }
      if (answer.state === 'gone') {
        if (clip.withdrawnByCheck === null) gone.push(clip);
        continue;
      }
      const named = answer.title === null ? null : clipProblem(answer.title, clip.facts);
      if (named !== null) {
        if (clip.withdrawnByCheck === null) {
          refusedByVideo.push([clip, `${named} (${answer.title})`]);
        }
      } else if (clip.withdrawnByCheck !== null && (await this.store.restore(clip.id))) {
        summary.restored += 1;
        this.log.log('highlight offered again by the link check', {
          event: 'highlights.link_restored',
          fixture_id: clip.fixtureId,
          url: clip.url,
          was: clip.withdrawnByCheck,
        });
      }
    }
    const refused = [...refusedByVideo, ...refusedByStored];
    summary.refused_by_title = refused.length;
    if (refused.length >= TITLE_HOLD_MINIMUM) {
      summary.titles_held_back = true;
      this.log.warn('too many highlights refused by title at once: none withdrawn', {
        event: 'highlights.link_check_titles_held_back',
        refused: refused.slice(0, 50).map(([clip, why]) => ({ url: clip.url, why })),
      });
    } else {
      for (const [clip, why] of refused.slice(0, TITLE_WITHDRAWALS_PER_RUN)) {
        if (await this.withdraw(clip, `${LINK_CHECK_PREFIX}${why}`)) summary.withdrawn += 1;
      }
    }
    summary.gone = gone.length;
    const answered = summary.asked - summary.unknown;
    if (gone.length >= SUSPICIOUS_MINIMUM && gone.length > answered * SUSPICIOUS_SHARE) {
      summary.held_back = true;
      this.log.warn('too many highlight links gone at once: none withdrawn', {
        event: 'highlights.link_check_held_back',
        answered,
        gone: gone.length,
      });
    } else {
      for (const clip of gone) {
        if (await this.withdraw(clip, `${LINK_CHECK_PREFIX}video gone`)) summary.withdrawn += 1;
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
        title: clip.title,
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
