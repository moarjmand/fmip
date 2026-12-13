/**
 * The render worker (T-1932, D-454 point 3): a BullMQ consumer of
 * `social-video-render`, one job at a time. Idle, it holds a Redis connection
 * and nothing else: no browser is open until a job arrives, so on a server
 * where `SOCIAL_VIDEO` is off and nothing is enqueued it does no work.
 *
 * Environment: `REDIS_URL`; `SOCIAL_VIDEO_DIR`, the shared volume the MP4 and
 * the poster are written into; `SOCIAL_VIDEO_BUNDLE`, the prebuilt Remotion
 * bundle (the image's own, by default). No database address and no secret.
 *
 * A job is retried once: the producer adds it with `attempts: 2`, and a
 * worker killed mid-render (the memory limit) leaves a stalled job, which the
 * queue hands out once more (`maxStalledCount: 1`) and then fails.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Worker, type ConnectionOptions } from 'bullmq';
import {
  QUEUE,
  briefError,
  remotionEngine,
  renderClip,
  sweepPartials,
  type RenderJobResult,
} from './render.ts';

const require = createRequire(import.meta.url);

const log = (event: string, fields: Record<string, unknown> = {}): void => {
  process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), event, ...fields })}\n`);
};

function redis(address: string): ConnectionOptions {
  const url = new URL(address);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(url.pathname.length > 1 ? { db: Number(url.pathname.slice(1)) } : {}),
  };
}

/** The versions a rendered clip is stored with (D-454 point 7). */
function versions(): RenderJobResult['versions'] {
  const version = (id: string): string => (require(id) as { version: string }).version;
  let browser = 'unknown';
  try {
    // Written by `ensureBrowser()` when the image was built.
    const file = join(
      process.cwd(),
      'node_modules',
      '.remotion',
      'chrome-headless-shell',
      'VERSION',
    );
    browser = readFileSync(file, 'utf8').trim();
  } catch {
    // Left as "unknown": a missing browser fails the first render by itself.
  }
  return {
    remotion: version('@remotion/renderer/package.json'),
    browser,
    template: version('@fmip/social-video/package.json'),
  };
}

const dir = process.env.SOCIAL_VIDEO_DIR;
const bundle = process.env.SOCIAL_VIDEO_BUNDLE ?? '/app/packages/social-video/build';
if (!dir) throw new Error('SOCIAL_VIDEO_DIR is not set');
if (!process.env.REDIS_URL) throw new Error('REDIS_URL is not set');
if (!existsSync(join(bundle, 'index.html')))
  throw new Error(`No Remotion bundle at ${bundle}: it is built into the image, never at run time`);

await sweepPartials(dir);
const deps = { dir, engine: remotionEngine(bundle), versions: versions() };

const worker = new Worker(
  QUEUE,
  async (job) => {
    const started = performance.now();
    log('render.started', { job: job.id, attempt: job.attemptsMade + 1 });
    const result = await renderClip(job.data, deps).catch((error: unknown) => {
      throw briefError(error);
    });
    log('render.done', {
      job: job.id,
      seconds: Math.round((performance.now() - started) / 100) / 10,
      bytes: result.bytes,
      sha256: result.sha256,
    });
    return result;
  },
  { connection: redis(process.env.REDIS_URL), concurrency: 1, maxStalledCount: 1 },
);
worker.on('failed', (job, error) => log('render.failed', { job: job?.id, error: error.message }));
worker.on('error', (error) => log('worker.error', { error: error.message }));
log('worker.ready', { queue: QUEUE, dir, bundle, versions: deps.versions });

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    log('worker.closing', { signal });
    // Waits for the render in hand; Docker's stop grace period is the limit.
    void worker.close().then(() => process.exit(0));
  });
}
