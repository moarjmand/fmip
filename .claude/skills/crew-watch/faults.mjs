#!/usr/bin/env node
// The crew's faults against the findings (T-2467, D-658): which of today's is new, which is known, and
// which known one was not met again. Read-only, plain Node; it files nothing.
//
//   node .claude/skills/crew-watch/faults.mjs <the kept output of crew-watch.sql>
//
// One fault is one finding for as long as it lives. What makes two sightings the same is the key that
// crew-watch.sql prints in square brackets, never the words of a title: the finding's evidence begins
// with it, and any line of the finding that carries it is enough to know it again.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OPS, readFindings } from '../team-charter/bin/read-findings.mjs';

const AGENT = 'crew-watch';
/** A known fault is called gone only when its route was used this often without it. */
const ENOUGH = 10;
/** Yesterday's output read as today's would call yesterday's faults the only ones. */
const FRESH_HOURS = 12;
/** What a person said of it, or what is known and explained: seeing it again does not open it. */
const DECIDED = ['planned', 'snoozed', 'accepted', 'rejected'];
const KEY = /\[(?:door|broke|refused|lost|slow); [^\]]+\]/;

function fail(message) {
  process.stderr.write(`faults: ${message}\n`);
  process.exit(2);
}

const [file, ...more] = process.argv.slice(2);
if (file === undefined || more.length > 0) fail('usage: faults.mjs <the kept output of crew-watch.sql>');
if (!existsSync(file)) fail(`${file} not found`);
const text = readFileSync(file, 'utf8').replace(/\r/g, '');
const wrong = /^AUDIT-(ERROR|EMPTY).*$/m.exec(text);
if (wrong !== null) fail(`the queries did not run: ${wrong[0]}`);

/** The rows under a heading; a run that was cut short has no such heading, and is no clean day. */
function rows(name) {
  const lines = text.split('\n');
  const at = lines.findIndex((line) => line.startsWith(`== ${name}`));
  if (at === -1) fail(`no "== ${name}" in ${file}: it is not a whole run of crew-watch.sql`);
  const end = lines.findIndex((line, i) => i > at && line.startsWith('== '));
  return lines
    .slice(at + 1, end === -1 ? undefined : end)
    .filter((line) => line.trim() !== '')
    .map((line) => line.split(' | '));
}

const taken = Date.parse(rows('taken')[0]?.[0] ?? '');
if (!(Date.now() - taken < FRESH_HOURS * 3_600_000))
  fail(`${file} is not of the last ${FRESH_HOURS} hours: run crew-watch.sql again`);
const faults = rows('faults').map(([key, times, of, robots, acts, first, last, days, slowest]) => ({
  key,
  says:
    `fault ${key}: ${times} of ${of} times in two days, ${robots} robot(s), acts: ${acts}; ` +
    `first ${first}, last ${last} UTC, on ${days} of the last 14 days` +
    (slowest === '-' ? '' : `, slowest ${slowest} ms`),
}));
const used = new Map(rows('answers in two days').map(([route, times]) => [route, Number(times)]));
rows('what they wrote in public'); // the last section: the run was whole

/** The faults each finding has ever named, by any of its lines. */
const named = new Map();
const folder = join(OPS, 'findings');
if (existsSync(folder))
  for (const name of readdirSync(folder).filter((one) => one.endsWith('.jsonl')).sort())
    for (const line of readFileSync(join(folder, name), 'utf8').split('\n')) {
      let one;
      try {
        one = JSON.parse(line);
      } catch {
        continue; // read-findings.mjs names it below
      }
      const key = one?.agent === AGENT ? KEY.exec(`${one.evidence}`)?.[0] : undefined;
      if (key !== undefined) named.set(key, one.id);
    }

let read;
try {
  read = readFindings('--agent', AGENT);
} catch (error) {
  fail(error.message);
}
const finding = new Map(read.findings.map((one) => [one.id, one]));

const out = [];
if (read.unread.length > 0) {
  out.push('## COULD NOT READ: a fault below may be known already, say so in your report');
  out.push(...read.unread.map((line) => `- ${line}`), '');
  process.exitCode = 1;
}
const fresh = faults.filter(({ key }) => !named.has(key));
const known = faults.filter(({ key }) => named.has(key));
out.push(`## ${faults.length} fault(s) in two days: ${fresh.length} new, ${known.length} known`);
if (fresh.length > 0) {
  out.push('', '### New: `add` one finding each (`--new` if it says there is a similar one), its evidence beginning with this line');
  for (const { says } of fresh) out.push(`- ${says}`);
}
if (known.length > 0) {
  out.push('', '### Known: `seen <id> --status open` with this line, never a new finding');
  for (const { key, says } of known) {
    const id = named.get(key);
    const { status = 'unknown', title = '' } = finding.get(id) ?? {};
    const decided = DECIDED.includes(status) ? ': decided already, a line in the report only' : '';
    out.push(`- ${id} (${status}${decided}) | ${title}`, `    ${says}`);
  }
}
const met = new Set(faults.map(({ key }) => key));
const gone = [...named].filter(
  ([key, id]) => !met.has(key) && ['new', 'open', 'decide', 'fixed-unverified'].includes(finding.get(id)?.status),
);
if (gone.length > 0) {
  out.push('', '### Known and not met in two days');
  for (const [key, id] of gone) {
    const [kind, route] = key.slice(1, -1).split('; ');
    const times = used.get(route) ?? 0;
    // A slow answer or two is printed as no fault, so "without it" would not be true of it.
    const without = kind === 'slow' ? 'and was slow in fewer than three' : 'without it';
    const close = id.startsWith('sec-')
      ? 'the security agent closes it, so name it in the report'
      : `\`seen ${id} --status resolved\` with this`;
    out.push(
      times >= ENOUGH
        ? `- ${id} ${key}: its route was used ${times} times ${without}: ${close}`
        : `- ${id} ${key}: its route was used ${times} times, too few to say (${ENOUGH}): leave it`,
    );
  }
}
process.stdout.write(`${out.join('\n')}\n`);
