import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { founderFaces } from './founder-faces';

/**
 * T-2112: the matches page preloads the faces its last section, the founder's,
 * draws, so they no longer arrive after the list is laid out and lay the
 * whole page out again. The browser test (`tests/e2e/scores.spec.ts`) checks that
 * the preload and the face's own request are one download.
 */

const require = createRequire(import.meta.url);
const NEWSREADER = readFileSync(
  require.resolve('@fontsource-variable/newsreader/index.css'),
  'utf8',
);
const SITE_FONTS = readFileSync(
  fileURLToPath(new URL('../app/site-fonts.css', import.meta.url)),
  'utf8',
);
const file = (url: string) => /([\w-]+)\.woff2/.exec(url)?.[1];

describe('founderFaces', () => {
  it('on a Latin-script page: Newsreader upright for the label', () => {
    expect(founderFaces({ locale: 'en', analyses: false, lite: false }).map(file)).toEqual([
      'newsreader-latin-wght-normal',
    ]);
  });

  it('with his analyses: his italic as well', () => {
    expect(founderFaces({ locale: 'de', analyses: true, lite: false }).map(file)).toEqual([
      'newsreader-latin-wght-normal',
      'newsreader-latin-wght-italic',
    ]);
  });

  it.each(['fa', 'ar'])(
    'on an Arabic-script page (%s): Markazi Text for the label, his words being in Vazirmatn',
    (locale) => {
      for (const analyses of [false, true]) {
        expect(founderFaces({ locale, analyses, lite: false }).map(file)).toEqual([
          'markazi-text-arabic-wght-normal',
        ]);
      }
    },
  );

  it('in lite mode, none: it asks for no web font (D-205)', () => {
    for (const locale of ['en', 'fa']) {
      expect(founderFaces({ locale, analyses: true, lite: true })).toEqual([]);
    }
  });

  it('each is a file an @font-face rule of the site points at', () => {
    const faces = [
      ...founderFaces({ locale: 'en', analyses: true, lite: false }),
      ...founderFaces({ locale: 'fa', analyses: true, lite: false }),
    ];
    for (const face of faces) {
      const name = file(face);
      expect(name).toBeDefined();
      expect(`${NEWSREADER}\n${SITE_FONTS}`).toContain(`/${name}.woff2`);
    }
  });
});
