// What queue.mjs and brief-inputs.mjs share (T-2241): the latest state of the findings, and what of
// them could not be read. `finding.mjs list` passes over a missing folder and a line that is not
// JSON, so its answer alone would show "0 findings" for a folder nobody could read.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FINDING = join(dirname(fileURLToPath(import.meta.url)), 'finding.mjs');
export const OPS = process.env.OPS_ROOT || 'E:/FMIP/ops';

/** @returns {{ findings: object[], unread: string[] }}; throws when finding.mjs itself refuses. */
export function readFindings(...args) {
  const run = spawnSync(process.execPath, [FINDING, 'list', ...args], {
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  if (run.status !== 0) throw new Error(`finding.mjs list failed: ${(run.stderr || '').trim()}`);
  return { findings: JSON.parse(run.stdout), unread: unreadable(join(OPS, 'findings')) };
}

function unreadable(folder) {
  if (!existsSync(folder)) return [`${folder}: missing`];
  const names = readdirSync(folder).filter((name) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name));
  if (names.length === 0) return [`${folder}: no findings file`];
  const bad = [];
  for (const name of names) {
    readFileSync(join(folder, name), 'utf8')
      .split(/\r?\n/)
      .forEach((line, i) => {
        if (line.trim() === '') return;
        try {
          JSON.parse(line);
        } catch {
          bad.push(`findings/${name}:${i + 1}: not JSON, left out of every count`);
        }
      });
  }
  return bad;
}
