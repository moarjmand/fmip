import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { missingLoadableChunks } from '../../scripts/lib/loadable-chunks.mjs';

/**
 * The build check of T-2054 against a miniature `.next`: /search's manifest
 * named a chunk Turbopack never wrote, so the page preloaded a 404.
 */

let nextDir = '';

function page(route: string, manifest: Record<string, { id: number; files: string[] }>) {
  const dir = join(nextDir, 'server', 'app', '[locale]', route, 'page');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'react-loadable-manifest.json'), JSON.stringify(manifest));
}

function chunk(name: string) {
  mkdirSync(join(nextDir, 'static', 'chunks'), { recursive: true });
  writeFileSync(join(nextDir, 'static', 'chunks', name), '');
}

afterEach(() => {
  if (nextDir) rmSync(nextDir, { recursive: true, force: true });
});

describe('missingLoadableChunks', () => {
  it('passes when every named file was built', () => {
    nextDir = mkdtempSync(join(tmpdir(), 'fmip-loadable-'));
    chunk('a.js');
    chunk('a.css');
    page('about', { '1': { id: 1, files: ['static/chunks/a.css', 'static/chunks/a.js'] } });
    expect(missingLoadableChunks(nextDir)).toEqual([]);
  });

  it('names a file no chunk answers, with its page and import', () => {
    nextDir = mkdtempSync(join(tmpdir(), 'fmip-loadable-'));
    chunk('a.js');
    page('about', { '8274': { id: 8274, files: ['static/chunks/a.js'] } });
    page('search', { '8274': { id: 8274, files: ['static/chunks/gone.js'] } });
    expect(missingLoadableChunks(nextDir)).toEqual([
      {
        manifest: 'server/app/[locale]/search/page/react-loadable-manifest.json',
        id: '8274',
        file: 'static/chunks/gone.js',
      },
    ]);
  });

  it('refuses a directory with no build', () => {
    nextDir = mkdtempSync(join(tmpdir(), 'fmip-loadable-'));
    expect(() => missingLoadableChunks(nextDir)).toThrow(/next build/);
  });

  it('refuses a build with no manifest, rather than passing blind', () => {
    nextDir = mkdtempSync(join(tmpdir(), 'fmip-loadable-'));
    mkdirSync(join(nextDir, 'server', 'app'), { recursive: true });
    expect(() => missingLoadableChunks(nextDir)).toThrow(/No react-loadable manifest/);
  });
});
