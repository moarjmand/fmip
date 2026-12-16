#!/usr/bin/env node
/**
 * Keeps the decision record readable (T-2173, D-530): `docs/00-decisions.md`
 * holds a one-line index of every decision and the newest ones in full; the
 * older full texts live, unchanged, in `docs/decisions/D-<n>00-D-<n>99.md`.
 *
 *     node scripts/decisions.mjs --check     # exit 1 when a decision is not reachable from the index
 *     node scripts/decisions.mjs --archive   # move all but the newest KEEP full texts, rewrite the index
 *
 * A new decision is still appended, in full, to the end of docs/00-decisions.md;
 * the index picks it up at the next `--archive`. Nothing here edits a decision's text.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const KEEP = 8;
export const DIR = 'docs/decisions';
export const LOG = 'docs/00-decisions.md';
const START = '<!-- decision-index:start -->';
const END = '<!-- decision-index:end -->';
const TITLE_MAX = 80;
/** A checkout with CRLF line ends reads the same as one with LF. */
const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

/** `## D-100, continued (T-833) — Title` -> { id: 'D-100', label: 'D-100 (continued)', title } */
export function headingOf(line) {
  const m = /^## (D-\d+)(, continued[^—]*)?(?: — (.*))?$/.exec(line);
  if (m === null) return null;
  return { id: m[1], label: m[2] ? `${m[1]} (continued)` : m[1], title: (m[3] ?? '').trim() };
}

/** Splits a markdown text into what comes before the first `## D-` heading and one chunk per entry. */
export function entriesOf(text) {
  const lines = text.split('\n');
  const head = [];
  const entries = [];
  for (const line of lines) {
    const h = line.startsWith('## D-') ? headingOf(line) : null;
    if (h !== null) entries.push({ ...h, lines: [line] });
    else if (entries.length === 0) head.push(line);
    else entries.at(-1).lines.push(line);
  }
  return { head, entries };
}

/** `D-123` -> `D-100-D-199.md` (`D-001-D-099.md` for the first hundred). */
export function rangeFile(id) {
  const n = Number(id.slice(2));
  const lo = Math.floor(n / 100) * 100;
  const pad = (x) => `D-${String(x).padStart(3, '0')}`;
  return `${pad(lo === 0 ? 1 : lo)}-${pad(lo + 99)}.md`;
}

const short = (t) => (t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1).trimEnd()}…` : t);
const line = (e) => `- ${e.label} — ${short(e.title)}`;

/** The index block: every archived decision by file, then the ones kept in full below. */
export function indexBlock(archived, kept) {
  const out = [START, ''];
  const byFile = new Map();
  for (const e of archived) {
    const f = rangeFile(e.id);
    if (!byFile.has(f)) byFile.set(f, []);
    byFile.get(f).push(e);
  }
  const num = (e) => Number(e.id.slice(2));
  for (const f of [...byFile.keys()].sort()) {
    out.push(`### [\`${DIR}/${f}\`](decisions/${f})`, '');
    for (const e of byFile.get(f).sort((a, b) => num(a) - num(b))) out.push(line(e));
    out.push('');
  }
  out.push('### In full below, newest last', '');
  for (const e of kept) out.push(line(e));
  out.push('', END);
  return out;
}

function archiveHeader(file) {
  const [lo, hi] = file.replace('.md', '').split(/-(?=D-)/);
  return [
    `# Decisions ${lo} to ${hi}`,
    '',
    `Full texts moved unchanged from \`${LOG}\` (T-2173, D-530), which keeps the`,
    'one-line index of every decision. Append-only, as the log is: a decision is',
    'superseded by a new one, never edited. Within the file, entries keep the order',
    'they were written in.',
    '',
    '---',
    '',
  ];
}

function readArchives(root) {
  const dir = join(root, DIR);
  if (!existsSync(dir)) return new Map();
  return new Map(
    readdirSync(dir)
      .filter((f) => /^D-\d{3}-D-\d{3}\.md$/.test(f))
      .sort()
      .map((f) => [f, read(join(dir, f))]),
  );
}

/** Problems that make a decision unreachable from the index; empty when all is well. */
export function check(root = '.') {
  const log = read(join(root, LOG));
  const problems = [];
  const s = log.indexOf(START);
  const e = log.indexOf(END);
  if (s < 0 || e < s) return [`${LOG}: no index block (${START} ... ${END})`];
  const indexed = new Set(
    log
      .slice(s, e)
      .split('\n')
      .map((l) => /^- (D-\d+(?: \(continued\))?) — /.exec(l)?.[1])
      .filter(Boolean),
  );
  const seen = new Map();
  const note = (label, where) => {
    if (seen.has(label)) problems.push(`${label} appears twice: ${seen.get(label)} and ${where}`);
    seen.set(label, where);
  };
  for (const [file, text] of readArchives(root)) {
    for (const entry of entriesOf(text).entries) {
      note(entry.label, file);
      if (rangeFile(entry.id) !== file)
        problems.push(`${entry.label} is in ${file}, not ${rangeFile(entry.id)}`);
      if (!indexed.has(entry.label))
        problems.push(`${entry.label} (${file}) is missing from the index`);
    }
  }
  for (const entry of entriesOf(log.slice(e)).entries) note(entry.label, LOG);
  for (const label of indexed)
    if (!seen.has(label)) problems.push(`${label} is in the index but its text is nowhere`);
  return problems;
}

/** Moves every full text but the newest KEEP into its range file and rewrites the index. */
export function archive(root = '.', keep = KEEP) {
  const logPath = join(root, LOG);
  const log = read(logPath);
  const s = log.indexOf(START);
  const e = log.indexOf(END);
  const before = s < 0 ? null : log.slice(0, s);
  const body = s < 0 ? log : log.slice(e + END.length);
  const { head, entries } = entriesOf(body);
  const cut = Math.max(0, entries.length - keep);
  const moving = entries.slice(0, cut);
  const kept = entries.slice(cut);

  const archives = readArchives(root);
  const add = new Map();
  for (const entry of moving) {
    const f = rangeFile(entry.id);
    if (!add.has(f)) add.set(f, []);
    add.get(f).push(entry);
  }
  mkdirSync(join(root, DIR), { recursive: true });
  for (const [f, list] of add) {
    let text = archives.get(f) ?? archiveHeader(f).join('\n');
    const chunk = list.map((x) => x.lines.join('\n')).join('\n');
    const prev = text.replace(/\n+$/, '');
    // The previous last entry has no closing rule when it came from the end of the log.
    const sep = prev.endsWith('---') ? '\n\n' : '\n\n---\n\n';
    text = `${prev}${sep}${chunk.replace(/\n+$/, '')}\n`;
    archives.set(f, text);
    writeFileSync(join(root, DIR, f), text);
  }

  const archived = [];
  for (const text of archives.values()) archived.push(...entriesOf(text).entries);
  const preamble = before ?? head.join('\n').replace(/\n+$/, '') + '\n\n';
  const tail = kept.map((x) => x.lines.join('\n')).join('\n');
  const tailHead = s < 0 ? '' : head.join('\n');
  const next = `${preamble}${indexBlock(archived, kept).join('\n')}${s < 0 ? '\n\n---\n\n' : tailHead}${tail}`;
  writeFileSync(logPath, next.endsWith('\n') ? next : `${next}\n`);
  return { moved: moving.length, kept: kept.length };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv.includes('--archive')) {
    const { moved, kept } = archive();
    console.log(`moved ${moved} full text(s) to ${DIR}/, ${kept} kept in ${LOG}`);
  }
  const problems = check();
  for (const p of problems) console.error(p);
  if (problems.length > 0) process.exit(1);
  console.log('every decision is reachable from the index');
}
