// Fails when a page's `react-loadable-manifest.json` names a chunk the build
// did not write (T-2054): the page would preload a 404 on every load. Run
// after `next build`:
//
//   pnpm --filter @fmip/web build:check-chunks

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { missingLoadableChunks } from './lib/loadable-chunks.mjs';

const nextDir = join(dirname(fileURLToPath(import.meta.url)), '..', '.next');
const missing = missingLoadableChunks(nextDir);
if (missing.length > 0) {
  console.error(
    `${missing.length} dynamic-import file(s) named but not built:\n` +
      missing.map((m) => `  ${m.file} (import ${m.id}, ${m.manifest})`).join('\n') +
      '\n\nA page imports a module statically that a layout also loads with next/dynamic; ' +
      'see apps/web/scripts/lib/loadable-chunks.mjs.',
  );
  process.exit(1);
}
process.stdout.write('Every file the loadable manifests name is in the build.\n');
