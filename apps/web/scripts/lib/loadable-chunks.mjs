// Every file a `react-loadable-manifest.json` names must exist in the build
// (T-2054). Next writes one manifest per page for `next/dynamic` imports and
// preloads the files it names in the page's HTML; a name with no file is a
// 404 on every load of that page and a console error.
//
// Turbopack (Next 16.3) can name a chunk it never writes: when a page's own
// client code already holds modules of a dynamic import that a layout makes,
// the page's manifest names the import's chunk as computed for that page,
// while the browser loads the one computed for the layout. /search did this
// with the header's search field until T-2054.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const MANIFEST = 'react-loadable-manifest.json';

/** Every `react-loadable-manifest.json` under `dir`, depth first. */
function manifests(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...manifests(path));
    else if (entry.name === MANIFEST) found.push(path);
  }
  return found;
}

/**
 * The files named by any loadable manifest under `nextDir/server` that are
 * not in `nextDir`, each with the manifest that names it and the import's id.
 * Names are relative to `.next` (`static/chunks/...`), as Next writes them.
 */
export function missingLoadableChunks(nextDir) {
  const server = join(nextDir, 'server');
  if (!existsSync(server)) throw new Error(`No build at ${nextDir}: run \`next build\` first.`);
  const missing = [];
  const found = manifests(server);
  // No manifest at all means Next moved them: the check would pass blind.
  if (found.length === 0) throw new Error(`No react-loadable manifest under ${server}.`);
  for (const path of found) {
    const manifest = JSON.parse(readFileSync(path, 'utf8'));
    for (const [id, entry] of Object.entries(manifest)) {
      for (const file of entry.files ?? []) {
        if (!existsSync(join(nextDir, file))) {
          missing.push({ manifest: relative(nextDir, path).split(sep).join('/'), id, file });
        }
      }
    }
  }
  return missing;
}
