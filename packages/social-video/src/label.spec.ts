import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { COMPOSITIONS, ClipFrame } from './compositions/index.tsx';
import { DISCLOSURE, FORMATS, parseClipProps, type ClipLocale, type ClipProps } from './props.ts';
import { Stage, type Canvas } from './scenes/kit.tsx';
import { LABEL_FRAMES, LABEL_MARK, LabelScene, labelProblems } from './scenes/label.tsx';
import { ASPECTS, CLIP, type Aspect } from './tokens.ts';

// T-1943: every clip ends with one line saying what it is, every clip that
// shows a forecast names the model and its version, and the package holds no
// picture.

const ROOT = join(import.meta.dirname, '..');
const FRAMES = CLIP.fps * CLIP.seconds;
const canvas = (frame: number, aspect: Aspect): Canvas => ({
  frame,
  fps: CLIP.fps,
  ...ASPECTS[aspect],
  durationInFrames: FRAMES,
});
/** Each format's own fixture, in Persian with the names a Persian clip needs. */
const propsOf = (format: string, locale: ClipLocale): ClipProps => {
  const raw = JSON.parse(readFileSync(join(ROOT, 'fixtures', `${format}.json`), 'utf8')) as {
    competition?: { name: { fa?: string } };
    home?: { name: { fa?: string } };
    away?: { name: { fa?: string } };
  };
  // The weekly model check names no team or competition (T-1937).
  if (locale === 'fa')
    for (const named of [raw.competition, raw.home, raw.away])
      if (named !== undefined) named.name.fa ??= 'نام';
  return parseClipProps<ClipProps>({ ...raw, locale });
};
const frameOf = (props: ClipProps, frame: number, aspect: Aspect): string =>
  renderToStaticMarkup(createElement(ClipFrame, { canvas: canvas(frame, aspect), props }));

describe('the label scene (T-1943)', () => {
  it('is checked for every format the package registers, each with its fixture', () => {
    expect(Object.keys(COMPOSITIONS).sort()).toEqual([...FORMATS].sort());
    for (const format of FORMATS)
      expect(existsSync(join(ROOT, 'fixtures', `${format}.json`)), format).toBe(true);
    // The root registers the list itself, not a hand-kept copy of it.
    const root = readFileSync(join(ROOT, 'src', 'root.tsx'), 'utf8');
    expect(root).toMatch(/FORMATS\.flatMap\(/);
    expect(root).toMatch(/component=\{COMPOSITIONS\[format\]/);
  });

  for (const format of FORMATS) {
    it(
      `ends every ${format} clip on the constant line, in both aspects and both languages`,
      { timeout: 120_000 },
      () => {
        for (const locale of ['en', 'fa'] as const) {
          const props = propsOf(format, locale);
          for (const aspect of ['9x16', '4x5'] as const) {
            // On the frame from the first one, and the whole of the clip's close.
            for (const frame of [
              0,
              225,
              ...Array.from({ length: LABEL_FRAMES / 3 }, (_, i) => FRAMES - 1 - 3 * i),
            ])
              expect(
                labelProblems(frameOf(props, frame, aspect), locale),
                `${aspect} ${frame}`,
              ).toEqual([]);
            // By the last frame the line has grown to the frame's ink under its saffron rule.
            const last = frameOf(props, FRAMES - 1, aspect);
            const label = last.slice(last.indexOf(LABEL_MARK));
            expect(label).toMatch(/inline-size:100%;background:#eba53c/);
            expect(label).toMatch(
              /font-size:(31|36)px;line-height:1\.2;color:rgba\(238, 240, 241, 1\)/,
            );
            expect(label).toContain(DISCLOSURE[locale]);
          }
        }
      },
    );
  }

  it('fails a composition that does not render the label scene', () => {
    const bare = renderToStaticMarkup(
      createElement(Stage, { locale: 'en', children: createElement('div', null, 'A clip') }),
    );
    expect(labelProblems(bare, 'en')).toEqual(['no label scene on the frame']);
    // The line written by hand, outside the scene, does not count.
    const byHand = renderToStaticMarkup(
      createElement(Stage, { locale: 'en', children: createElement('div', null, DISCLOSURE.en) }),
    );
    expect(labelProblems(byHand, 'en')).toEqual(['no label scene on the frame']);
    const scene = createElement(LabelScene, {
      canvas: canvas(449, '9x16'),
      locale: 'en',
      bottom: 0,
    });
    const twice = renderToStaticMarkup(
      createElement(Stage, { locale: 'en', children: [scene, scene] }),
    );
    expect(labelProblems(twice, 'en')).toEqual(['more than one label scene on the frame']);
    // Another language's line, or other words in the label's place.
    const once = renderToStaticMarkup(createElement(Stage, { locale: 'en', children: scene }));
    expect(labelProblems(once, 'en')).toEqual([]);
    expect(labelProblems(once, 'fa')[0]).toMatch(/not the constant line/);
    expect(labelProblems(once.replace(DISCLOSURE.en, 'Made by hand'), 'en')[0]).toMatch(
      /reads "Made by hand", not the constant line/,
    );
    expect(
      labelProblems(once.replace(`${LABEL_MARK} style="`, `${LABEL_MARK} style="opacity:0;`), 'en'),
    ).toEqual(['the label is hidden']);
  });

  it('takes its words from the constant, never from the props', () => {
    for (const format of FORMATS) {
      const props = { ...propsOf(format, 'en'), disclosure: 'Sponsored by someone' };
      expect(() => parseClipProps(props)).toThrow(new RegExp(`disclosure: not a ${format} prop`));
    }
    expect(DISCLOSURE).toEqual({
      en: 'Automated graphic · data: Stadiomind',
      fa: 'گرافیک خودکار · داده: Stadiomind',
    });
  });

  it(
    'names the model and its version on every frame of a clip that shows a forecast',
    { timeout: 120_000 },
    () => {
      let forecasts = 0;
      for (const format of FORMATS) {
        const props = propsOf(format, 'en');
        if (!('prediction' in props)) continue;
        forecasts += 1;
        const { name, version } = props.prediction.model;
        for (const aspect of ['9x16', '4x5'] as const)
          for (let frame = 0; frame < FRAMES; frame += 15)
            expect(frameOf(props, frame, aspect), `${format} ${frame}`).toContain(
              `${name}@${version}`,
            );
      }
      expect(forecasts).toBeGreaterThan(0);
    },
  );
});

describe('the package holds no picture (D-454 point 5)', () => {
  /** Every file the bundle is made from: the sources, the fixtures, the scripts, the public folder. */
  const files = (dir: string): string[] =>
    existsSync(dir)
      ? readdirSync(dir, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => join(entry.parentPath, entry.name))
      : [];
  const PICTURES = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff?|heic|mp4|mov|webm|mp3|wav|ogg)$/i;

  it('has no image, video or sound file among what the bundle is built from', () => {
    for (const dir of ['src', 'fixtures', 'scripts', 'public'])
      for (const file of files(join(ROOT, dir))) expect(file).not.toMatch(PICTURES);
    expect(files(join(ROOT, 'src')).length).toBeGreaterThan(10);
  });

  it('serves nothing but the faces from its public folder', () => {
    for (const file of files(join(ROOT, 'public'))) {
      expect(file.replace(/\\/g, '/')).toMatch(/\/public\/fonts\/[^/]+$/);
      expect(['.ttf', '.woff2']).toContain(extname(file));
    }
    // What `scripts/prepare-assets.mjs` copies there is fonts and nothing else.
    const script = readFileSync(join(ROOT, 'scripts', 'prepare-assets.mjs'), 'utf8');
    expect([...script.matchAll(/copyFileSync\(/g)]).toHaveLength(2);
    expect(script).toMatch(/endsWith\('\.ttf'\)/);
    expect(script).toMatch(/\.woff2'/);
  });

  it('keeps its golden frames out of the bundle: test pictures, read by one spec', () => {
    const bundle = readFileSync(join(ROOT, 'scripts', 'bundle.mjs'), 'utf8');
    expect(bundle).toMatch(/publicDir: join\(root, 'public'\)/);
    for (const file of files(join(ROOT, 'src')).filter((f) => !f.endsWith('.spec.ts')))
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/golden\/|\.png|\.jpe?g|\.svg['"`]/);
  });

  it('draws no image element and fetches no address in any source', () => {
    for (const file of files(join(ROOT, 'src')).filter((f) => !f.endsWith('.spec.ts'))) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toMatch(
        /<img|<Img|<image|<Video|<OffthreadVideo|<Audio|<IFrame|backgroundImage/,
      );
      expect(source.replace(/https:\/\/www\.remotion\.dev\S*/g, ''), file).not.toMatch(
        /https?:\/\/|fetch\(/,
      );
    }
  });
});
