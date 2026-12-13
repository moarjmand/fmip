import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// The contract's own source, read by the specs only: the worker's image holds
// no workspace package but the compositions, so `render.ts` mirrors these.
import {
  SOCIAL_VIDEO_ASPECTS,
  SOCIAL_VIDEO_DIMENSIONS,
  SOCIAL_VIDEO_EXAMPLE_JOB,
  SOCIAL_VIDEO_EXAMPLE_RESULT,
  SOCIAL_VIDEO_EXAMPLES,
  SOCIAL_VIDEO_FORMATS,
  SOCIAL_VIDEO_QUEUE,
  socialVideoFiles,
} from '../../../packages/contracts/src/social-video.ts';
import {
  ASPECT_IDS,
  COMPOSITIONS,
  ENCODER,
  PARTIAL_DIR,
  QUEUE,
  briefError,
  encoderArgs,
  jobProblems,
  remotionEngine,
  renderClip,
  sweepPartials,
  type Engine,
  type EngineInput,
} from './render.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const fixture = (): Record<string, unknown> =>
  JSON.parse(
    readFileSync(
      join(ROOT, 'packages', 'social-video', 'fixtures', 'matchday-preview.json'),
      'utf8',
    ),
  ) as Record<string, unknown>;

const VIDEO_ID = '0b6f0a52-7d0c-4f0e-9a43-1c2d3e4f5a6b';
const VERSIONS = { remotion: '4.0.541', browser: '158.0.0.0', template: '0.0.0' };
const job = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  video_id: VIDEO_ID,
  composition: 'matchday-preview',
  aspect: '9:16',
  props: fixture(),
  ...over,
});

/** An engine that writes two small files, or misbehaves as told. */
function fakeEngine(behaviour: 'ok' | 'fails' | 'hangs' = 'ok'): Engine & { calls: EngineInput[] } {
  const calls: EngineInput[] = [];
  return {
    calls,
    async render(input) {
      calls.push(input);
      // Half a clip is on disk before anything goes wrong, as in a real kill.
      writeFileSync(input.video, 'half an mp4');
      writeFileSync(`${input.video}.1f0e.remotion-in-progress`, 'ffmpeg scratch');
      if (behaviour === 'fails') throw new Error('Target closed: the browser was killed');
      if (behaviour === 'hangs')
        await new Promise<void>((_, reject) => input.signal(() => reject(new Error('cancelled'))));
      writeFileSync(input.video, 'a whole mp4');
      writeFileSync(input.poster, 'a poster');
      return { frames: 450, fps: 30, width: 1080, height: 1920 };
    },
  };
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fmip-renderer-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});
/** Everything in the volume, the partial directory's content included. */
const files = (): string[] =>
  readdirSync(dir, { recursive: true })
    .map(String)
    .filter((name) => name !== PARTIAL_DIR)
    .sort();

describe('a render job (T-1932)', () => {
  it('writes the MP4 and the poster and answers hash, bytes, duration and versions', async () => {
    const engine = fakeEngine();
    const result = await renderClip(job(), { dir, engine, versions: VERSIONS });

    expect(files()).toEqual([`${VIDEO_ID}.mp4`, `${VIDEO_ID}.png`]);
    expect(readFileSync(join(dir, `${VIDEO_ID}.mp4`), 'utf8')).toBe('a whole mp4');
    expect(result).toEqual({
      sha256: createHash('sha256').update('a whole mp4').digest('hex'),
      bytes: 11,
      duration_ms: 15_000,
      versions: VERSIONS,
    });
    expect(engine.calls[0]!.compositionId).toBe('matchday-preview-9x16');
  });

  it('names the 4:5 composition for the 4:5 aspect', async () => {
    const engine = fakeEngine();
    await renderClip(job({ aspect: '4:5' }), { dir, engine, versions: VERSIONS });
    expect(engine.calls[0]!.compositionId).toBe('matchday-preview-4x5');
  });

  it('fails cleanly when the browser is killed, with no half-written file left', async () => {
    const engine = fakeEngine('fails');
    await expect(renderClip(job(), { dir, engine, versions: VERSIONS })).rejects.toThrow(
      /browser was killed/,
    );
    expect(files()).toEqual([]);
  });

  it('fails cleanly at the timeout, cancels the render and leaves no file', async () => {
    const engine = fakeEngine('hangs');
    await expect(
      renderClip(job(), { dir, engine, versions: VERSIONS, timeoutMs: 30, settleMs: 500 }),
    ).rejects.toThrow('Render timed out after 0.03 s');
    expect(files()).toEqual([]);
  });

  it('keeps an earlier whole clip when a second render of the same video fails', async () => {
    await renderClip(job(), { dir, engine: fakeEngine(), versions: VERSIONS });
    await expect(
      renderClip(job(), { dir, engine: fakeEngine('fails'), versions: VERSIONS }),
    ).rejects.toThrow();
    expect(files()).toEqual([`${VIDEO_ID}.mp4`, `${VIDEO_ID}.png`]);
    expect(readFileSync(join(dir, `${VIDEO_ID}.mp4`), 'utf8')).toBe('a whole mp4');
  });

  it("sweeps a killed worker's leftovers at start-up and nothing else", async () => {
    await renderClip(job(), { dir, engine: fakeEngine(), versions: VERSIONS });
    writeFileSync(join(dir, PARTIAL_DIR, `${VIDEO_ID}.mp4`), 'left by a memory kill');
    await sweepPartials(dir);
    expect(files()).toEqual([`${VIDEO_ID}.mp4`, `${VIDEO_ID}.png`]);
  });

  it('refuses a job before any engine is called', async () => {
    const engine = fakeEngine();
    await expect(
      renderClip(job({ video_id: '../../etc/passwd' }), { dir, engine, versions: VERSIONS }),
    ).rejects.toThrow(/video_id: not a lower-case UUID/);
    expect(engine.calls).toEqual([]);
    expect(files()).toEqual([]);
  });
});

describe('the mirrored contract (packages/contracts/src/social-video.ts)', () => {
  it('names the same queue, compositions and aspects', () => {
    expect(QUEUE).toBe(SOCIAL_VIDEO_QUEUE);
    expect([...COMPOSITIONS]).toEqual([...SOCIAL_VIDEO_FORMATS]);
    expect(Object.keys(ASPECT_IDS)).toEqual([...SOCIAL_VIDEO_ASPECTS]);
    // The bundle's composition ids carry the same frames: 9x16 is 1080 x 1920, 4x5 1080 x 1350.
    for (const aspect of SOCIAL_VIDEO_ASPECTS) {
      const [w, h] = ASPECT_IDS[aspect].split('x').map(Number) as [number, number];
      const { width, height } = SOCIAL_VIDEO_DIMENSIONS[aspect];
      expect(width / height).toBeCloseTo(w / h, 5);
    }
  });

  it("takes the contract's example job, and its example props of each format the bundle holds", () => {
    expect(jobProblems(SOCIAL_VIDEO_EXAMPLE_JOB)).toEqual([]);
    for (const composition of ['matchday-preview', 'full-time-result'] as const)
      expect(
        jobProblems({
          ...SOCIAL_VIDEO_EXAMPLE_JOB,
          composition,
          props: SOCIAL_VIDEO_EXAMPLES[composition],
        }),
        composition,
      ).toEqual([]);
  });

  it('writes the files and answers the result the contract names', async () => {
    const result = await renderClip(job(), { dir, engine: fakeEngine(), versions: VERSIONS });
    const { video, poster } = socialVideoFiles(VIDEO_ID);
    expect(files()).toEqual([video, poster].sort());
    expect(Object.keys(result).sort()).toEqual(Object.keys(SOCIAL_VIDEO_EXAMPLE_RESULT).sort());
    expect(Object.keys(result.versions).sort()).toEqual(
      Object.keys(SOCIAL_VIDEO_EXAMPLE_RESULT.versions).sort(),
    );
    expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("a render job's data", () => {
  it('accepts the contract shape', () => {
    expect(jobProblems(job())).toEqual([]);
    expect(jobProblems(job({ aspect: '4:5' }))).toEqual([]);
  });

  it('refuses an id that is not a lower-case UUID, since it becomes a file name', () => {
    for (const video_id of ['', 'x', `${VIDEO_ID}/..`, VIDEO_ID.toUpperCase(), 7])
      expect(jobProblems(job({ video_id }))).toContain('video_id: not a lower-case UUID');
  });

  it('refuses an unknown composition, aspect or field', () => {
    expect(jobProblems(job({ composition: 'kick-off-countdown' }))).toContain(
      'composition: not a known composition',
    );
    expect(jobProblems(job({ aspect: '16:9' }))).toContain('aspect: not "9:16" or "4:5"');
    expect(jobProblems(job({ output: '/etc/cron.d/x' }))).toContain(
      'output: not a field of a render job',
    );
    expect(jobProblems('render this')).toEqual(['job: not an object']);
  });

  it("passes the props through the composition's own allow-list (T-2120)", () => {
    const props = { ...fixture(), crest: 'https://example.com/crest.png' };
    expect(jobProblems(job({ props })).join('\n')).toMatch(/crest: not a matchday-preview prop/);
    expect(jobProblems(job({ props: [] }))).toContain('props: not an object');
  });

  it('takes the full-time result with its own props, and refuses props of another format', () => {
    const result = JSON.parse(
      readFileSync(
        join(ROOT, 'packages', 'social-video', 'fixtures', 'full-time-result.json'),
        'utf8',
      ),
    ) as Record<string, unknown>;
    expect(jobProblems(job({ composition: 'full-time-result', props: result }))).toEqual([]);
    expect(jobProblems(job({ composition: 'full-time-result' }))).toEqual([
      'props.format: not "full-time-result"',
    ]);
    expect(jobProblems(job({ props: result }))).toEqual(['props.format: not "matchday-preview"']);
  });

  it('refuses a composition whose format is not built yet', () => {
    expect(jobProblems(job({ composition: 'weekly-model-check' }))).toEqual([
      'composition: "weekly-model-check" is not in this image\'s bundle yet',
    ]);
  });
});

describe('an error on its way to the queue', () => {
  it("keeps the first line of FFmpeg's pages, cut short", () => {
    const pages = `FFmpeg quit with code 1 (signal SIGKILL) while piping frame 30. Stderr: ${'x'.repeat(900)}\nconfiguration: ...`;
    const brief = briefError(new Error(pages)).message;
    expect(brief).toHaveLength(301);
    expect(brief.startsWith('FFmpeg quit with code 1 (signal SIGKILL)')).toBe(true);
  });

  it('keeps every reason of a refusal', () => {
    const refusal =
      'Refused render job:\n- video_id: not a lower-case UUID\n- aspect: not "9:16" or "4:5"';
    expect(briefError(new Error(refusal)).message).toBe(refusal);
  });
});

describe('the encoder setting', () => {
  it('adds the profile, the closed group and one thread to the encoding call, before the output', () => {
    const args = ['-f', 'image2pipe', '-i', '-', '-c:v', 'libx264', '-g', '60', 'out.mp4'];
    expect(encoderArgs({ type: 'pre-stitcher', args })).toEqual([
      ...args.slice(0, -1),
      '-profile:v',
      'high',
      '-flags',
      '+cgop',
      '-sc_threshold',
      '0',
      '-threads',
      '1',
      'out.mp4',
    ]);
  });

  it('leaves the muxing call, which copies the stream, as it is', () => {
    const args = ['-i', 'video.mp4', '-i', 'audio.aac', '-c:v', 'copy', 'out.mp4'];
    expect(encoderArgs({ type: 'stitcher', args })).toBe(args);
  });
});

// The compose service (D-454 point 3), read as text like apps/api's deploy specs.
describe('the compose service `renderer`', () => {
  const text = readFileSync(join(ROOT, 'deploy', 'docker-compose.prod.yml'), 'utf8').replace(
    /\r\n/g,
    '\n',
  );
  /** A two-space block under `section:`, comments dropped. */
  const block = (section: string, name: string): string => {
    const lines = text.split('\n');
    const from = lines.indexOf(`${section}:`);
    const start = lines.findIndex((line, i) => i > from && line === `  ${name}:`);
    if (from === -1 || start === -1) throw new Error(`no ${section}.${name}`);
    const end = lines.findIndex((line, i) => i > start && /^ {0,2}\S/.test(line));
    return lines
      .slice(start + 1, end === -1 ? undefined : end)
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');
  };
  const renderer = block('services', 'renderer');

  it('is capped at one core and 1280 MB, killed rather than swapped', () => {
    expect(renderer).toMatch(/^ {4}cpus: 1\.0$/m);
    expect(renderer).toMatch(/^ {4}mem_limit: 1280m$/m);
    expect(renderer).toMatch(/^ {4}memswap_limit: 1280m$/m);
  });

  it('has no route to Postgres: one internal network, shared with Redis alone', () => {
    expect(renderer).toMatch(/^ {4}networks:\n {6}- render\n(?! {6}- )/m);
    expect(block('networks', 'render')).toMatch(/^ {4}internal: true$/m);
    const lines = text.split('\n');
    const names = lines
      .slice(lines.indexOf('services:') + 1, lines.indexOf('volumes:'))
      .flatMap((line) => /^ {2}([a-z][a-z0-9-]*):$/.exec(line)?.[1] ?? []);
    expect(names).toContain('postgres');
    const members = names.filter((name) => /^ {6}- render$/m.test(block('services', name)));
    expect(members.sort()).toEqual(['redis', 'renderer']);
    expect(renderer).not.toMatch(/postgres/);
  });

  it('has no database address and no secret: every value in its environment is a literal', () => {
    expect(renderer).not.toMatch(/DATABASE|PASSWORD|SECRET|KEY|TOKEN/i);
    expect(renderer).not.toContain('${');
    expect(renderer).not.toMatch(/env_file/);
    const environment = /^ {4}environment:\n((?: {6}.*\n?)+)/m.exec(renderer)?.[1] ?? '';
    const names = [...environment.matchAll(/^ {6}([A-Z_]+):/gm)].map((m) => m[1]);
    expect(names.sort()).toEqual(['REDIS_URL', 'SOCIAL_VIDEO_DIR']);
  });

  it('starts only when asked for by its profile, so a deploy leaves it off', () => {
    expect(renderer).toMatch(/^ {4}profiles: \['video'\]$/m);
  });

  it('writes into the shared volume and nowhere else', () => {
    expect(renderer).toMatch(
      /^ {4}volumes:\n {6}- social-videos:\/data\/social-videos\n(?! {6}- )/m,
    );
    expect(text).toMatch(/^ {2}social-videos:$/m);
  });
});

// A real render, checked with FFprobe. It needs the prebuilt bundle and Chrome
// Headless Shell, which the worker's image holds:
//   docker build -f apps/renderer/Dockerfile --target spec -t fmip-renderer:spec .
//   docker run --rm --cpus=1 --memory=1280m fmip-renderer:spec
const bundle = process.env.SOCIAL_VIDEO_BUNDLE ?? '';
describe.skipIf(!existsSync(join(bundle, 'index.html')))('a real render, by FFprobe', () => {
  /** Remotion's own FFprobe, from the compositor package of this platform. */
  const ffprobe = (args: string[]): string => {
    const renderer = createRequire(import.meta.url).resolve('@remotion/renderer/package.json');
    const fromRenderer = createRequire(renderer);
    const name = [
      '@remotion/compositor-linux-x64-gnu',
      '@remotion/compositor-linux-x64-musl',
      '@remotion/compositor-linux-arm64-gnu',
      '@remotion/compositor-win32-x64-msvc',
      '@remotion/compositor-darwin-arm64',
      '@remotion/compositor-darwin-x64',
    ].find((candidate) => {
      try {
        fromRenderer.resolve(`${candidate}/package.json`);
        return true;
      } catch {
        return false;
      }
    });
    if (!name) throw new Error('No Remotion compositor package for this platform');
    const home = dirname(fromRenderer.resolve(`${name}/package.json`));
    return execFileSync(
      join(home, process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'),
      args,
      {
        encoding: 'utf8',
        env: { ...process.env, LD_LIBRARY_PATH: home },
        maxBuffer: 64 * 1024 * 1024,
      },
    );
  };

  /** The MP4's top-level boxes, in file order. */
  const boxes = (file: string): string[] => {
    const bytes = readFileSync(file);
    const found: string[] = [];
    for (let at = 0; at + 8 <= bytes.length;) {
      const size = bytes.readUInt32BE(at);
      found.push(bytes.toString('latin1', at + 4, at + 8));
      at += size === 1 ? Number(bytes.readBigUInt64BE(at + 8)) : size === 0 ? bytes.length : size;
    }
    return found;
  };

  it(
    'encodes H.264 High, yuv420p, 30 fps, 1080x1920, closed groups of 60, the index first, silent AAC',
    { timeout: 900_000 },
    async () => {
      const result = await renderClip(job(), {
        dir,
        engine: remotionEngine(bundle),
        versions: VERSIONS,
        // The limit under test is the encoder's, not the clock's: a busy PC may be slow.
        timeoutMs: 840_000,
      });
      const file = join(dir, `${VIDEO_ID}.mp4`);
      expect(files()).toEqual([`${VIDEO_ID}.mp4`, `${VIDEO_ID}.png`]);
      expect(result.bytes).toBe(readFileSync(file).length);
      expect(result.sha256).toBe(createHash('sha256').update(readFileSync(file)).digest('hex'));
      expect(result.duration_ms).toBe(15_000);

      const probe = JSON.parse(
        ffprobe(['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]),
      ) as { streams: Record<string, unknown>[] };
      const video = probe.streams.find((stream) => stream.codec_type === 'video')!;
      const audio = probe.streams.find((stream) => stream.codec_type === 'audio')!;
      expect(video).toMatchObject({
        codec_name: ENCODER.codec,
        pix_fmt: ENCODER.pixelFormat,
        r_frame_rate: '30/1',
        avg_frame_rate: '30/1',
        width: 1080,
        height: 1920,
        nb_frames: '450',
      });
      // Remotion's FFprobe is built without the profiles' names: 100 is High.
      expect(['High', '100']).toContain(video.profile);
      expect(audio).toMatchObject({ codec_name: 'aac' });

      // Key frames at every 60th frame and nowhere else; each group closed.
      const frames = ffprobe([
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'frame=key_frame,pict_type',
        '-of',
        'csv=p=0',
        file,
      ])
        .trim()
        .split(/\r?\n/);
      const keys = frames.flatMap((line, i) => (line.startsWith('1') ? [i] : []));
      expect(keys).toEqual([0, 60, 120, 180, 240, 300, 360, 420]);

      // The index (`moov`) before the media (`mdat`): playable while it loads.
      const order = boxes(file);
      expect(order[0]).toBe('ftyp');
      expect(order.indexOf('moov')).toBeGreaterThan(-1);
      expect(order.indexOf('moov')).toBeLessThan(order.indexOf('mdat'));

      // The poster is a PNG of the composition's size.
      const png = readFileSync(join(dir, `${VIDEO_ID}.png`));
      expect(png.toString('latin1', 1, 4)).toBe('PNG');
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1920]);
    },
  );
});
