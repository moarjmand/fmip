#!/usr/bin/env node
// Module boundaries of the API (CLAUDE.md section 5: a module exposes only its public service, no
// cross-module imports of internals) and the provider boundary (rule 2), for the architect (T-1684).
//
//     bash .claude/skills/fmip-architecture/boundary-check.sh        # this file, from the repository's root
//     node .claude/skills/fmip-architecture/boundary-check.mjs <root>  # another checkout (the test)
//
// A crossing is an import, in a file that is not a spec, of another module's `internal/` folder, of
// any other file of it that is not its public face (`*.service`, `*.module`, `*.port`: T-2240,
// arc-2026-10-31-03), or of a provider adapter from outside the ingestion module. A file outside
// the modules (a cli, main.ts) gets one line for each module it reaches into. Read-only, plain Node:
// the shell version read the tree once per module and passed two minutes on Windows. Not seen: an
// adapter taken from the root of `@fmip/ingestion`.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

const MODS = 'apps/api/src/modules';
const PUBLIC = /\.(service|module|port)$/;
const ADAPTER = /adapters\/(api-football|sportmonks|highlightly|football-data-org|replay)/;
const SPEC = /\.(spec|test)\.|\/__tests__\/|\/tests?\//;
const IMPORT = /(?:\bfrom|\bimport|\brequire\(|\bimport\()\s*['"]([^'"]+)['"]/g;

const root =
  process.argv[2] ?? execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
if (!existsSync(join(root, MODS))) {
  console.log(`BOUNDARY-ERROR: ${root}/${MODS} not found`);
  process.exit(2);
}

/** Every file under a folder (posix paths from the root), without dependencies and build output. */
function files(dir, ext, out = []) {
  if (!existsSync(join(root, dir))) return out;
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = posix.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!['node_modules', 'dist', '.next', '__pycache__'].includes(entry.name)) files(path, ext, out);
    } else if (ext.test(entry.name)) out.push(path);
  }
  return out;
}
const read = (path) => readFileSync(join(root, path), 'utf8');

const modules = readdirSync(join(root, MODS), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);
const crossings = [];
const outside = new Set();
const imports = new Map(modules.map((name) => [name, new Set()]));

for (const path of [...files('apps/api/src', /\.ts$/), ...files('apps/web/src', /\.tsx?$/)]) {
  if (SPEC.test(path)) continue;
  const own = path.startsWith(`${MODS}/`) ? path.split('/')[4] : null;
  for (const [, target] of read(path).matchAll(IMPORT)) {
    if (ADAPTER.test(target) && own !== 'ingestion') {
      crossings.push(`adapter-outside-ingestion | ${path} | imports ${target}`);
      continue;
    }
    if (!target.startsWith('.')) continue;
    const landed = posix.normalize(posix.join(posix.dirname(path), target)).replace(/\.js$/, '');
    if (!landed.startsWith(`${MODS}/`)) continue;
    const [other, ...rest] = landed.slice(MODS.length + 1).split('/');
    if (other === own || !imports.has(other)) continue;
    imports.get(own)?.add(other);
    if (own === null) {
      if (rest[0] === 'internal' || !PUBLIC.test(landed)) outside.add(`outside-import | ${path} | reaches into ${other}`);
    } else if (rest[0] === 'internal') crossings.push(`internal-import | ${path} | imports ${other}'s internals: ${target}`);
    else if (!PUBLIC.test(landed))
      crossings.push(`file-import | ${path} | imports ${other}'s ${rest.join('/')}, not its service, module or port`);
  }
}
crossings.push(...outside);
for (const line of crossings) console.log(line);
console.log(`== ${crossings.length} boundary crossings`);

console.log('== modules importing many others (module | modules it imports; 8 or more is worth a look)');
for (const [name, others] of imports) if (others.size >= 8) console.log(`${name} | ${others.size}`);

console.log('== source files over 1,500 lines');
const packages = existsSync(join(root, 'packages'))
  ? readdirSync(join(root, 'packages')).map((name) => `packages/${name}/src`)
  : [];
['apps/api/src', 'apps/web/src', 'apps/model/fmip_model', ...packages]
  .flatMap((dir) => files(dir, /\.(tsx?|py)$/))
  .filter((path) => !SPEC.test(path))
  .map((path) => [read(path).split('\n').length - 1, path])
  .filter(([lines]) => lines > 1500)
  .sort((a, b) => b[0] - a[0])
  .forEach(([lines, path]) => console.log(`${lines} ${path}`));

console.log('== migrations sharing a timestamp');
const seen = new Set();
for (const path of files('packages/db/migrations', /^\d+_/)) {
  const stamp = path.split('/').at(-1).split('_')[0];
  if (seen.has(stamp)) console.log(`shared: ${stamp}`);
  seen.add(stamp);
}
console.log('== end');
