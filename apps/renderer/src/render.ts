/**
 * One render job, start to finish (T-1932, D-454 point 3): the job's data
 * checked, the clip rendered by Remotion from the bundle built into the image,
 * the MP4 and its poster moved into the shared volume only when both are
 * whole, and the file's hash, size, duration and the renderer's versions
 * answered.
 *
 * Nothing here knows Postgres, the API or a secret: the worker is given a
 * video's id, a composition, an aspect and the props, and gives back two
 * files and five facts.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  makeCancelSignal,
  openBrowser,
  renderMedia,
  renderStill,
  selectComposition,
  type CancelSignal,
  type FfmpegOverrideFn,
} from '@remotion/renderer';
import { clipProblems } from '@fmip/social-video/props';

// The queue's contract. Its home is `packages/contracts/src/social-video.ts`
// (T-1934); the worker's image carries no workspace package but the
// compositions, so the same names and shapes are written here a second time.
// `render.spec.ts` imports the contract's source and fails on any difference.
export const QUEUE = 'social-video-render';
export const COMPOSITIONS = ['matchday-preview', 'full-time-result', 'weekly-model-check'] as const;
export type CompositionName = (typeof COMPOSITIONS)[number];
/** The contract's aspect, and the suffix of the composition's id in the bundle. */
export const ASPECT_IDS = { '9:16': '9x16', '4:5': '4x5' } as const;
export type Aspect = keyof typeof ASPECT_IDS;

export type RenderJobData = {
  video_id: string;
  composition: CompositionName;
  aspect: Aspect;
  props: Record<string, unknown>;
};
export type RenderJobResult = {
  sha256: string;
  bytes: number;
  duration_ms: number;
  versions: { remotion: string; browser: string; template: string };
};

/** D-454 point 3: a render that has not finished in 180 s is abandoned. */
export const TIMEOUT_MS = 180_000;
/** How long an abandoned render is given to let go of its browser and files. */
const SETTLE_MS = 10_000;
/** Renders in progress live here, inside the volume, so the last step is a rename. */
export const PARTIAL_DIR = '.partial';
/** The poster is the clip's first frame, which every format draws as a whole poster. */
export const POSTER_FRAME = 0;

/**
 * One encoder setting for both networks (the task's row): H.264 High,
 * `yuv420p`, 30 frames a second, a closed group of 60 frames, the index first
 * and a silent AAC track. Remotion writes the index first for an `.mp4` by
 * itself (`-movflags faststart`); the spec checks that it still does.
 */
export const ENCODER = {
  codec: 'h264',
  profile: 'high',
  pixelFormat: 'yuv420p',
  fps: 30,
  gopSize: 60,
  x264Preset: 'medium',
  crf: 18,
  audioCodec: 'aac',
} as const;

/**
 * The flags Remotion has no option for, added to the FFmpeg call that
 * encodes (the one naming `libx264`; the muxing call copies the stream):
 * the High profile, closed groups with no scene-cut key frame in between
 * (so a key frame every 60 frames exactly, with `gopSize`) and one encoder
 * thread, so the bytes do not depend on how many cores the machine shows.
 */
export const encoderArgs: FfmpegOverrideFn = ({ args }) => {
  if (!args.includes('libx264')) return args;
  const extra = [
    ['-profile:v', ENCODER.profile],
    ['-flags', '+cgop'],
    ['-sc_threshold', '0'],
    ['-threads', '1'],
  ].flat();
  // The output's path is FFmpeg's last argument; output options go before it.
  return [...args.slice(0, -1), ...extra, ...args.slice(-1)];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const JOB_KEYS = ['video_id', 'composition', 'aspect', 'props'];
const isBag = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The props' own check, by composition; a format joins when its task lands. */
function propsProblems(composition: CompositionName, props: unknown): string[] {
  if (composition === 'matchday-preview' || composition === 'full-time-result') {
    const format = isBag(props) ? props.format : undefined;
    // The props' own `format` picks their check, so it must be this composition's.
    return format === composition ? clipProblems(props) : [`props.format: not "${composition}"`];
  }
  return [`composition: "${composition}" is not in this image's bundle yet`];
}

/**
 * Every reason a job may not be rendered; empty when it may. The id becomes a
 * file name, so it is a lower-case UUID and nothing else; the props pass the
 * composition's own allow-list (T-2120) before a browser is opened.
 */
export function jobProblems(data: unknown): string[] {
  if (!isBag(data)) return ['job: not an object'];
  const problems: string[] = [];
  for (const key of Object.keys(data))
    if (!JOB_KEYS.includes(key)) problems.push(`${key}: not a field of a render job`);
  if (typeof data.video_id !== 'string' || !UUID.test(data.video_id))
    problems.push('video_id: not a lower-case UUID');
  const composition = COMPOSITIONS.find((name) => name === data.composition);
  if (!composition) problems.push('composition: not a known composition');
  if (typeof data.aspect !== 'string' || !Object.hasOwn(ASPECT_IDS, data.aspect))
    problems.push('aspect: not "9:16" or "4:5"');
  if (!isBag(data.props)) problems.push('props: not an object');
  else if (composition) problems.push(...propsProblems(composition, data.props));
  return problems;
}

/** What the engine is asked for: one composition drawn into two files. */
export type EngineInput = {
  compositionId: string;
  props: Record<string, unknown>;
  video: string;
  poster: string;
  signal: CancelSignal;
};
export type EngineOutput = { frames: number; fps: number; width: number; height: number };
/** The renderer behind the job, so the specs can stand a fake in its place. */
export interface Engine {
  render(input: EngineInput): Promise<EngineOutput>;
}

/**
 * Remotion, on the prebuilt bundle at `bundle` (never bundled at run time):
 * one browser, one tab, opened for this job and closed after it, so an idle
 * worker holds no Chrome.
 */
export function remotionEngine(bundle: string): Engine {
  return {
    async render({ compositionId, props, video, poster, signal }) {
      const browser = await openBrowser('chrome', { logLevel: 'warn' });
      try {
        const shared = {
          serveUrl: bundle,
          inputProps: props,
          puppeteerInstance: browser,
          logLevel: 'warn',
        } as const;
        const composition = await selectComposition({ ...shared, id: compositionId });
        if (composition.fps !== ENCODER.fps)
          throw new Error(`${compositionId}: ${composition.fps} fps, not ${ENCODER.fps}`);
        await renderMedia({
          ...shared,
          composition,
          codec: ENCODER.codec,
          pixelFormat: ENCODER.pixelFormat,
          x264Preset: ENCODER.x264Preset,
          crf: ENCODER.crf,
          gopSize: ENCODER.gopSize,
          audioCodec: ENCODER.audioCodec,
          enforceAudioTrack: true,
          ffmpegOverride: encoderArgs,
          concurrency: 1,
          outputLocation: video,
          overwrite: true,
          cancelSignal: signal,
        });
        await renderStill({
          ...shared,
          composition,
          frame: POSTER_FRAME,
          output: poster,
          imageFormat: 'png',
          overwrite: true,
          cancelSignal: signal,
        });
        return {
          frames: composition.durationInFrames,
          fps: composition.fps,
          width: composition.width,
          height: composition.height,
        };
      } finally {
        await browser.close({ silent: true }).catch(() => undefined);
      }
    },
  };
}

export type RenderDeps = {
  /** The shared volume (`SOCIAL_VIDEO_DIR`). */
  dir: string;
  engine: Engine;
  versions: RenderJobResult['versions'];
  timeoutMs?: number;
  settleMs?: number;
};

const sha256Of = (file: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });

/**
 * An error as the queue stores it: its first line, cut short. FFmpeg's and
 * Chrome's own errors carry pages of output, and Redis holds every failure.
 */
export function briefError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (message.startsWith('Refused render job:')) return new Error(message.slice(0, 2000));
  const line = message.split('\n')[0] ?? '';
  return new Error(line.length > 300 ? `${line.slice(0, 300)}…` : line);
}

/** Removes every unfinished file: at start-up, after a kill left some behind. */
export async function sweepPartials(dir: string): Promise<void> {
  await rm(join(dir, PARTIAL_DIR), { recursive: true, force: true });
  await mkdir(join(dir, PARTIAL_DIR), { recursive: true });
}

/** This job's unfinished files, Remotion's own in-progress ones beside them included. */
async function removePartials(partial: string, id: string): Promise<void> {
  const names = await readdir(partial).catch(() => [] as string[]);
  await Promise.all(
    names
      .filter((name) => name.startsWith(`${id}.`))
      .map((name) => rm(join(partial, name), { force: true, recursive: true })),
  );
}

/**
 * Renders one job. The clip and its poster are written under `.partial/` and
 * renamed into place only when both are whole and hashed, the poster first,
 * so `<video_id>.mp4` never exists half-written or without its poster. A
 * refusal, a failure, a kill of the browser or the timeout all end the same
 * way: an error for the queue, and nothing of this job left behind.
 */
export async function renderClip(data: unknown, deps: RenderDeps): Promise<RenderJobResult> {
  const problems = jobProblems(data);
  if (problems.length > 0) throw new Error(`Refused render job:\n- ${problems.join('\n- ')}`);
  const job = data as RenderJobData;
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;

  const partial = join(deps.dir, PARTIAL_DIR);
  await mkdir(partial, { recursive: true });
  const video = join(partial, `${job.video_id}.mp4`);
  const poster = join(partial, `${job.video_id}.png`);

  const { cancelSignal, cancel } = makeCancelSignal();
  let timer: NodeJS.Timeout | undefined;
  let timedOut = false;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      cancel();
      reject(new Error(`Render timed out after ${timeoutMs / 1000} s`));
    }, timeoutMs);
  });
  const rendering = deps.engine.render({
    compositionId: `${job.composition}-${ASPECT_IDS[job.aspect]}`,
    props: job.props,
    video,
    poster,
    signal: cancelSignal,
  });
  // When the timeout wins, the abandoned render still ends, with an error nobody awaits.
  const settled = rendering.then(
    () => undefined,
    () => undefined,
  );

  try {
    const rendered = await Promise.race([rendering, timeout]);
    const [{ size: bytes }, { size: posterBytes }] = await Promise.all([stat(video), stat(poster)]);
    if (bytes === 0 || posterBytes === 0) throw new Error('Render wrote an empty file');
    const sha256 = await sha256Of(video);
    await rename(poster, join(deps.dir, `${job.video_id}.png`));
    await rename(video, join(deps.dir, `${job.video_id}.mp4`));
    return {
      sha256,
      bytes,
      duration_ms: Math.round((rendered.frames / rendered.fps) * 1000),
      versions: deps.versions,
    };
  } finally {
    clearTimeout(timer);
    if (timedOut) {
      // One render at a time means the next one waits for this one's browser to go.
      const patience = new Promise<void>((resolve) => {
        setTimeout(resolve, deps.settleMs ?? SETTLE_MS).unref();
      });
      await Promise.race([settled, patience]);
    }
    await removePartials(partial, job.video_id);
  }
}
