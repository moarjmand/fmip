import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ICON_TILE, LOGO_COLOURS } from '@/lib/brand-colours';
import { BrandLogo, BrandLogoPicture } from './brand-logo';
import { PlainCard, TableCardImage } from './share-card-image';

/**
 * One logo (T-2401, D-630): the pages and the pictures draw the same paths,
 * and the icons are drawn from its small sign, `public/icons/mark.svg`.
 */

const WEB = fileURLToPath(new URL('../../', import.meta.url));
const SOURCE = readFileSync(`${WEB}public/icons/mark.svg`, 'utf8');

/** Every path's `d`, in paint order. */
const paths = (svg: string) => [...svg.matchAll(/<path d="([^"]*)"/g)].map(([, d]) => d);

/** Every element in a tree, or an error where one is not a plain tag. */
function tags(node: ReactNode): string[] {
  if (Array.isArray(node)) return node.flatMap(tags);
  if (!isValidElement(node)) return [];
  const { type, props } = node as ReactElement<{ children?: ReactNode }>;
  if (typeof type !== 'string') throw new Error('not a plain element');
  return [type, ...tags(props.children)];
}

describe('the small sign', () => {
  it('stands on the ink tile, in the Night logo’s turquoise and ball', () => {
    expect(SOURCE).toContain('viewBox="0 0 64 64"');
    expect(SOURCE).toContain(
      `<rect x="0" y="0" width="64" height="64" rx="14" fill="${ICON_TILE}"/>`,
    );
    expect(new Set([...SOURCE.matchAll(/fill="(#[0-9a-f]{6})"/g)].map(([, fill]) => fill))).toEqual(
      new Set([
        ICON_TILE,
        LOGO_COLOURS.night.mark,
        LOGO_COLOURS.night['mark-ball'],
        LOGO_COLOURS.day.mark,
      ]),
    );
  });

  it('has left D-262’s three bars behind', () => {
    expect(SOURCE.match(/<rect /g)).toHaveLength(1);
    expect(SOURCE).not.toMatch(/#2bb3ad|#56616b|#eba53c/);
  });
});

describe('BrandLogoPicture', () => {
  const picture = (height: number, ground: 'day' | 'night') =>
    renderToStaticMarkup(createElement(BrandLogoPicture, { height, ground }));

  it('draws the pages’ own paths: the full ball from 100px tall, the simpler one under it', () => {
    const page = (detail: 'full' | 'small') =>
      paths(renderToStaticMarkup(createElement(BrandLogo, { detail })));
    expect(page('full')).not.toEqual(page('small'));
    expect(paths(picture(100, 'night'))).toEqual(page('full'));
    expect(paths(picture(99, 'day'))).toEqual(page('small'));
  });

  it('keeps the logo’s shape and says its size', () => {
    expect(picture(80, 'day')).toContain('width="290" height="80"');
  });

  it('is drawn by next/og: plain elements, no CSS variable, no class and no id', () => {
    for (const ground of ['day', 'night'] as const) {
      const html = picture(80, ground);
      expect(html).not.toMatch(/var\(|currentColor|class=| id=|undefined/);
      expect(html).toContain(`fill="${LOGO_COLOURS[ground].mark}"`);
      const drawn = tags(BrandLogoPicture({ height: 80, ground }));
      expect(drawn.filter((tag) => tag === 'path').length).toBeGreaterThan(8);
    }
  });
});

describe('the share cards', () => {
  it('carry the Night logo, on the plain card and in every card footer, with the address', () => {
    const plain = renderToStaticMarkup(createElement(PlainCard));
    const table = renderToStaticMarkup(
      createElement(TableCardImage, {
        text: { title: 'Premier League', season: '2026/27', rows: [], absence: 'No table yet' },
        host: 'example.org',
      }),
    );
    for (const card of [plain, table]) {
      expect(card).toContain(`fill="${LOGO_COLOURS.night.mark}"`);
      // The logo is the name: it is not written out beside it again.
      expect(card).not.toContain('STADIOMIND');
    }
    expect(table).toContain('example.org');
  });
});

describe('the service worker', () => {
  it('keeps the icons under a number of their own: a changed icon needs a new one', () => {
    // It answers these from its cache and never asks again (sw.js), so a
    // returning visitor would keep the old icon. Change both lines together.
    const worker = readFileSync(`${WEB}public/sw.js`, 'utf8');
    const icon = (name: string) =>
      createHash('sha256')
        .update(readFileSync(`${WEB}public/icons/${name}`))
        .digest('hex')
        .slice(0, 12);
    expect({
      version: /const VERSION = '([^']+)'/.exec(worker)?.[1],
      icons: [icon('icon-192.png'), icon('icon-512.png')],
    }).toEqual({ version: 'fmip-shell-v4', icons: ['54d89c740e1c', '3d4c98297efd'] });
  });
});

describe('make-icons.mjs', () => {
  it('has drawn the committed icons from the current mark', () => {
    // The script records what it drew from (the mark and itself) and what it
    // wrote. An edit to the mark or the script without regenerating, or an
    // icon changed by hand, no longer matches the record. Rasterising the
    // icons again is the CI step `icons:check` (seconds of CPU on a busy
    // runner, too slow for a unit test); it also fails on a stale record.
    const manifest = JSON.parse(readFileSync(`${WEB}scripts/make-icons.manifest.json`, 'utf8')) as {
      source: string;
      script: string;
      icons: Record<string, string>;
      favicon: string;
    };
    const sha256 = (path: string) =>
      createHash('sha256')
        .update(readFileSync(`${WEB}${path}`))
        .digest('hex');
    expect(sha256('public/icons/mark.svg')).toBe(manifest.source);
    expect(sha256('scripts/make-icons.mjs')).toBe(manifest.script);
    expect(Object.keys(manifest.icons).sort()).toEqual([
      'apple-touch-icon.png',
      'icon-192.png',
      'icon-32.png',
      'icon-512.png',
      'icon-maskable-512.png',
    ]);
    for (const [name, hash] of Object.entries(manifest.icons)) {
      expect(sha256(`public/icons/${name}`), name).toBe(hash);
    }
    expect(sha256('public/favicon.ico')).toBe(manifest.favicon);
  });

  it('serves /favicon.ico as the 16 and 32 pixel marks, the 32 one the same as icon-32.png (T-2017)', () => {
    const ico = readFileSync(`${WEB}public/favicon.ico`);
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(2);
    const images = [0, 1].map((i) => {
      const entry = 6 + 16 * i;
      const size = ico.readUInt32LE(entry + 8);
      const offset = ico.readUInt32LE(entry + 12);
      return { width: ico[entry], data: ico.subarray(offset, offset + size) };
    });
    expect(images.map((image) => image.width)).toEqual([16, 32]);
    for (const image of images) {
      expect(image.data.subarray(1, 4).toString('ascii')).toBe('PNG');
    }
    expect(images[1]?.data.equals(readFileSync(`${WEB}public/icons/icon-32.png`))).toBe(true);
  });
});
