import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DatabaseModule } from '../database/database.module';
import { IdentityModule } from '../modules/identity/identity.module';
import { IdentityService } from '../modules/identity/identity.service';
import { NewsRelinkModule } from '../modules/news/news-relink.module';
import {
  MAX_RELINK_BATCH,
  MAX_RELINK_LINKS,
  NewsRelinkService,
  RELINK_BATCH,
  RELINK_PAUSE_MS,
  RELINK_SETTLE_MS,
  type PlanLink,
  type RelinkDropOutcome,
  type RelinkDropPlan,
  type RelinkOutcome,
  type RelinkPace,
  type RelinkPlan,
  type RelinkWindow,
  countByType,
} from '../modules/news/news-relink.service';
import { leaveWhenWritten } from './leave';

/**
 * Re-link stored news with today's headline rule (T-1988, D-474), from a
 * terminal on the server (`docs/19-launch-runbook.md`, section 9):
 *
 *     docker compose exec -T api node dist/cli/relink-news.js --dry-run \
 *       --since 2026-10-29 [--until 2026-11-30] > relink-plan.tsv
 *     docker compose exec -T api node dist/cli/relink-news.js --apply --plan - \
 *       --as you@your-domain --reason "aliases of T-1843 for older items" < relink-plan.tsv
 *
 * The dry run writes nothing and prints, one tab-separated row per link,
 * every link the news job's rule makes that a stored article in the window
 * lacks: the article, the entity's type, id and name, the article's time,
 * the publisher's headline and its translation. A person reads it, and may
 * strike rows; striking a team strikes the match and the persons the rule
 * linked through it. The real run adds only the plan's rows that the rule
 * still makes, records one `audit_log` row `news.relink` naming each link it
 * added, and removes nothing. Running it again adds nothing. It asks no
 * provider anything and sends no notification. The window ends an hour ago at
 * the latest (`RELINK_SETTLE_MS`): newer items are the live news job's, which
 * links them with today's rule as it writes them.
 *
 * With `--drops` (T-1996, D-476) the same two steps remove instead, and only
 * the stored links the women's and youth evidence rules out:
 *
 *     docker compose exec -T api node dist/cli/relink-news.js --dry-run --drops \
 *       --since 2026-01-01 > drops-plan.tsv
 *     docker compose exec -T api node dist/cli/relink-news.js --apply --drops --plan - \
 *       --as you@your-domain --reason "D-476: women's and youth stories off men's pages" < drops-plan.tsv
 *
 * The dry run prints one row per link to remove, with the evidence (the
 * words, the address path, the publisher's category, a listed name; a youth
 * label, competition or side); a person strikes the rows that are men's
 * football. The real run removes only the rows still stored and still ruled
 * out, and records one `audit_log` row `news.unlink` naming each removed
 * link. A plan of one mode is refused by the other.
 */

export const MAX_REASON = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** `drops`: the removal mode (T-1996, D-476) instead of the adding one. */
export type RelinkArgs =
  | { mode: 'dry-run'; drops: boolean; window: RelinkWindow; pace: RelinkPace }
  | { mode: 'apply'; drops: boolean; plan: string; by: string; reason: string; pace: RelinkPace }
  | { error: string };

const VALUED = [
  '--since',
  '--until',
  '--plan',
  '--as',
  '--by',
  '--reason',
  '--batch',
  '--pause-ms',
] as const;
type Valued = (typeof VALUED)[number];
const isValued = (flag: string): flag is Valued => (VALUED as readonly string[]).includes(flag);

/** A day (UTC midnight) or an instant with its offset, as an ISO instant; null if neither. */
export function instantOf(value: string): string | null {
  if (!DAY.test(value) && !INSTANT.test(value)) return null;
  const at = new Date(DAY.test(value) ? `${value}T00:00:00Z` : value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

function whole(value: string | undefined, flag: string, min: number, max: number): number | string {
  if (value === undefined) return Number.NaN;
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
    return `${flag} takes a whole number from ${min} to ${max}.`;
  }
  return Number(value);
}

/** The operator's arguments, or the reason there are none. Pure, for tests. */
export function parseRelinkArgs(argv: string[], now: Date = new Date()): RelinkArgs {
  const given: Partial<Record<Valued, string>> = {};
  let mode: 'dry-run' | 'apply' | null = null;
  let drops = false;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]!;
    if (flag === '--drops') {
      drops = true;
      continue;
    }
    if (flag === '--dry-run' || flag === '--apply') {
      const asked = flag === '--dry-run' ? 'dry-run' : 'apply';
      if (mode !== null && mode !== asked) return { error: 'Give --dry-run or --apply, not both.' };
      mode = asked;
      continue;
    }
    if (!isValued(flag)) return { error: `Unknown argument: ${flag}` };
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      return { error: `${flag} needs a value.` };
    }
    given[flag === '--by' ? '--as' : flag] = value.trim();
    i += 1;
  }
  if (mode === null) return { error: 'Give --dry-run (writes nothing) or --apply.' };

  const batch = whole(given['--batch'], '--batch', 1, MAX_RELINK_BATCH);
  const pauseMs = whole(given['--pause-ms'], '--pause-ms', 0, 60_000);
  if (typeof batch === 'string') return { error: batch };
  if (typeof pauseMs === 'string') return { error: pauseMs };
  const pace: RelinkPace = {
    batch: Number.isNaN(batch) ? RELINK_BATCH : batch,
    pauseMs: Number.isNaN(pauseMs) ? RELINK_PAUSE_MS : pauseMs,
  };

  if (mode === 'dry-run') {
    for (const flag of ['--plan', '--as', '--reason'] as const) {
      if (given[flag] !== undefined) return { error: `${flag} belongs to --apply.` };
    }
    if (given['--since'] === undefined) {
      return { error: '--since is required: the first day (UTC) of the window, e.g. 2026-10-29.' };
    }
    const since = instantOf(given['--since']);
    if (since === null)
      return { error: `--since takes a day such as 2026-10-29, not "${given['--since']}".` };
    // The newest items are the live news job's: it may be writing or placing
    // them again right now, with today's rule, so the window stops short.
    const settled = new Date(now.getTime() - RELINK_SETTLE_MS).toISOString();
    const until = given['--until'] === undefined ? settled : instantOf(given['--until']);
    if (until === null)
      return { error: `--until takes a day such as 2026-11-30, not "${given['--until']}".` };
    if (until > settled) {
      return {
        error:
          `--until is at most an hour ago (${settled}): the news job is still writing newer ` +
          "items, and links them with today's rule as it does.",
      };
    }
    if (since >= until) return { error: '--since must come before --until.' };
    return { mode, drops, window: { since, until }, pace };
  }

  for (const flag of ['--since', '--until'] as const) {
    if (given[flag] !== undefined) {
      return { error: `${flag} belongs to --dry-run; --apply takes the articles of the plan.` };
    }
  }
  const plan = given['--plan'] ?? '';
  const by = (given['--as'] ?? '').toLowerCase();
  const reason = given['--reason'] ?? '';
  if (plan === '')
    return { error: "--plan is required: the dry run's output, a file or - for standard input." };
  if (by === '') return { error: '--as is required: the e-mail of an administrator.' };
  if (reason === '') return { error: '--reason is required: why the stored news is re-linked.' };
  return { mode, drops, plan, by, reason: reason.slice(0, MAX_REASON), pace };
}

/**
 * What a field may not carry onto the operator's terminal (T-2000): every
 * control character (tabs and line breaks among them), the line and
 * paragraph separators, and the direction embeddings, overrides and
 * isolates. The zero-width non-joiner and the direction marks stay: Persian
 * is written with them.
 */
export const UNPRINTABLE_CLASS = String.raw`[\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069]`;
// Built from a string: a bundler that writes U+2028 back into a regular
// expression literal leaves a line break inside it.
const UNPRINTABLE = new RegExp(`${UNPRINTABLE_CLASS}+`, 'gu');

/** One line of the sheet: each run of what may not be printed inside a field becomes one space. */
export function sheetRow(fields: (string | null)[]): string {
  return fields.map((f) => (f ?? '').replace(UNPRINTABLE, ' ').trim()).join('\t');
}

export const PLAN_HEADER = sheetRow([
  'article',
  'entity_type',
  'entity_id',
  'entity',
  'published',
  'headline',
  'translation',
]);

const counted = (c: Record<string, number>): string =>
  Object.entries(c)
    .filter(([, n]) => n > 0)
    .map(([t, n]) => `${t} ${n}`)
    .join(', ') || 'none';

/** The dry run's output: comment lines, the header, then one row per link. Pure, for tests. */
export function planSheet(plan: RelinkPlan): string {
  const lines = [
    '# relink-news dry run (T-1988, D-474): nothing was written.',
    `# window ${plan.window.since} to ${plan.window.until}; ${plan.articles} article(s) read; ` +
      `persons ${plan.persons ? 'linked' : 'not linked'} (NEWS_PERSON_LINKS), ` +
      `a summary's team and competition names not read.`,
    `# ${plan.proposed.length} link(s) to add: ${counted(countByType(plan.proposed))}.`,
    `# ${Object.values(plan.kept).reduce((a, b) => a + b, 0)} stored link(s) the rule would not make ` +
      `now: kept (${counted(plan.kept)}); this job never removes a link.`,
    `# ${Object.values(plan.skippedHidden).reduce((a, b) => a + b, 0)} article(s) skipped, ` +
      `left out of the lists for what they are (${counted(plan.skippedHidden)}): not linked.`,
    '# Strike any row that is wrong; --apply adds only the rows left here that the rule still makes.',
    '# Striking a team strikes the match and the persons of that article the rule linked through it.',
    PLAN_HEADER,
    ...plan.proposed.map((p) =>
      sheetRow([
        p.article_id,
        p.entity_type,
        p.entity_id,
        p.label,
        p.at,
        p.headline,
        p.translation,
      ]),
    ),
  ];
  return `${lines.join('\n')}\n`;
}

/** The removal plan's header (T-1996, D-476): the adding plan's, with the evidence. */
export const DROP_HEADER = sheetRow([
  'article',
  'entity_type',
  'entity_id',
  'entity',
  'published',
  'headline',
  'evidence',
]);

/** The removal dry run's output: comment lines, the header, then one row per link. Pure. */
export function dropSheet(plan: RelinkDropPlan): string {
  const lines = [
    '# relink-news --drops dry run (T-1996, D-476): nothing was written.',
    `# window ${plan.window.since} to ${plan.window.until}; ${plan.articles} article(s) read, ` +
      `${plan.examined} with a team, competition or match link and women's or youth evidence probed.`,
    `# ${plan.ruledOut.length} stored link(s) the women's or youth evidence rules out, to remove: ` +
      `${counted(countByType(plan.ruledOut))}.`,
    `# ${Object.values(plan.otherwise).reduce((a, b) => a + b, 0)} other stored link(s) on those ` +
      `articles the rule would not make now, for another reason: kept (${counted(plan.otherwise)}).`,
    `# ${plan.persons} stored person link(s) on those articles: never removed by this job.`,
    "# Strike any row that is men's football; --apply --drops removes only the rows left here that are",
    '# still stored and still ruled out. A match stays where its ruled-out team was struck.',
    DROP_HEADER,
    ...plan.ruledOut.map((p) =>
      sheetRow([p.article_id, p.entity_type, p.entity_id, p.label, p.at, p.headline, p.evidence]),
    ),
  ];
  return `${lines.join('\n')}\n`;
}

/**
 * The links of a plan and, from its header, which mode wrote it: `add` (the
 * re-link's), `drops` (the removal's, whose header ends with "evidence"), or
 * null when the header was cut off.
 */
export type ParsedPlan = { rows: PlanLink[]; kind: 'add' | 'drops' | null } | { error: string };

/**
 * The links of a plan: the first three fields of every row; comment lines,
 * blank lines and the header are skipped, a row twice counts once, and any
 * other line refuses the whole plan. Pure.
 */
export function parsePlan(text: string): ParsedPlan {
  const rows: PlanLink[] = [];
  const seen = new Set<string>();
  let kind: 'add' | 'drops' | null = null;
  const lines = text.split(/\r?\n/);
  for (let n = 0; n < lines.length; n += 1) {
    const line = lines[n]!;
    if (line.trim() === '' || line.startsWith('#')) continue;
    const fields = line.split('\t').map((f) => f.trim().toLowerCase());
    const [article, type, entity] = fields;
    // The header, as the dry run wrote it or as a spreadsheet kept it.
    if (article === 'article') {
      kind = fields[6] === 'evidence' ? 'drops' : 'add';
      continue;
    }
    if (
      article === undefined ||
      !UUID.test(article) ||
      entity === undefined ||
      !UUID.test(entity)
    ) {
      return {
        error: `line ${n + 1}: not a plan row (article id, type, entity id): ${line.slice(0, 80)}`,
      };
    }
    if (type !== 'team' && type !== 'competition' && type !== 'fixture' && type !== 'person') {
      return { error: `line ${n + 1}: "${type}" is not a link type.` };
    }
    const key = `${article}/${type}/${entity}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ article_id: article, entity_type: type, entity_id: entity });
  }
  if (rows.length > MAX_RELINK_LINKS) {
    return {
      error: `the plan holds ${rows.length} links; one run takes at most ${MAX_RELINK_LINKS}, split the window.`,
    };
  }
  return { rows, kind };
}

/**
 * Why a plan may not be run by this mode, or null: a removal plan is never
 * added and an adding plan never removed (T-1996). Pure.
 */
export function planKindRefusal(drops: boolean, kind: 'add' | 'drops' | null): string | null {
  if (drops && kind === 'add') {
    return 'this is a re-link plan (links to add); --apply --drops takes a --dry-run --drops plan.';
  }
  if (!drops && kind === 'drops') {
    return 'this is a removal plan (--dry-run --drops); give --apply --drops to run it.';
  }
  return null;
}

/** What the removal's real run printed (T-1996). Pure. */
export function dropOutcomeSheet(outcome: RelinkDropOutcome): string {
  return (
    [
      `# relink-news --drops applied (T-1996, D-476): ${outcome.removed.length} link(s) removed ` +
        `(${counted(countByType(outcome.removed))}); audit_log ${outcome.auditId}.`,
      `# of ${outcome.planned} plan row(s): ${outcome.notStored} no longer stored, ` +
        `${outcome.madeByRule} made by the rule now, ` +
        `${outcome.notRuledOut} not ruled out by women's or youth evidence, ` +
        `${outcome.keptWithStruck} match(es) kept with a struck team (none of these removed).`,
      sheetRow(['article', 'entity_type', 'entity_id']),
      ...outcome.removed.map((l) => sheetRow([l.article_id, l.entity_type, l.entity_id])),
    ].join('\n') + '\n'
  );
}

/** What the real run printed. Pure, for tests. */
export function outcomeSheet(outcome: RelinkOutcome): string {
  return (
    [
      `# relink-news applied (T-1988, D-474): ${outcome.added.length} link(s) added ` +
        `(${counted(countByType(outcome.added))}); audit_log ${outcome.auditId}.`,
      `# of ${outcome.planned} plan row(s): ${outcome.alreadyLinked} already linked, ` +
        `${outcome.noLongerProposed} no longer made by the rule, ` +
        `${outcome.dependentOnStruck} made only through a row struck from the plan, ` +
        `${outcome.skippedHidden} of an article the lists leave out for what it is (none of these added); ` +
        `${outcome.notInPlan} link(s) the rule makes now are not in the plan (not added).`,
      sheetRow(['article', 'entity_type', 'entity_id']),
      ...outcome.added.map((l) => sheetRow([l.article_id, l.entity_type, l.entity_id])),
    ].join('\n') + '\n'
  );
}

/** What the command boots: the database, identity for the administrator, and the job. */
@Module({ imports: [DatabaseModule, IdentityModule, NewsRelinkModule] })
export class RelinkCliModule {}

const USAGE =
  'Usage: node dist/cli/relink-news.js --dry-run [--drops] --since <YYYY-MM-DD> [--until <YYYY-MM-DD>]\n' +
  '       node dist/cli/relink-news.js --apply [--drops] --plan <file|-> --as <admin e-mail> --reason "<why>"\n' +
  "       either with [--batch 50] [--pause-ms 250]; --drops removes the links women's or youth\n" +
  '       evidence rules out instead of adding (T-1996, D-476)';

function readPlan(path: string): string {
  return readFileSync(path === '-' ? 0 : path, 'utf8');
}

async function main(): Promise<number> {
  const parsed = parseRelinkArgs(process.argv.slice(2));
  if ('error' in parsed) {
    console.error(parsed.error);
    console.error(USAGE);
    return 2;
  }
  // Nothing in this process polls a provider or runs a schedule.
  process.env.INGESTION_SCHEDULE = 'off';
  let plan: ParsedPlan | null = null;
  if (parsed.mode === 'apply') {
    plan = parsePlan(readPlan(parsed.plan));
    if ('error' in plan) {
      console.error(`relink not run: ${plan.error}`);
      return 2;
    }
    const refused = planKindRefusal(parsed.drops, plan.kind);
    if (refused !== null) {
      console.error(`relink not run: ${refused}`);
      return 2;
    }
  }

  const app = await NestFactory.createApplicationContext(RelinkCliModule, {
    logger: ['error', 'warn'],
  });
  try {
    const relink = app.get(NewsRelinkService);
    const progress = (p: { done: number; of: number; proposed: number }): void => {
      process.stderr.write(`  ${p.done}/${p.of} article(s), ${p.proposed} link(s) so far\n`);
    };
    if (parsed.mode === 'dry-run' && parsed.drops) {
      const started = Date.now();
      const result = await relink.planDrops(parsed.window, parsed.pace, progress);
      process.stdout.write(dropSheet(result));
      process.stderr.write(
        `relink --drops dry run: ${result.articles} article(s) read, ${result.examined} probed in ` +
          `${Math.round((Date.now() - started) / 1000)} s, ${result.ruledOut.length} link(s) to remove; ` +
          'nothing written.\n',
      );
      return 0;
    }
    if (parsed.mode === 'dry-run') {
      const started = Date.now();
      const result = await relink.plan(parsed.window, parsed.pace, progress);
      process.stdout.write(planSheet(result));
      process.stderr.write(
        `relink dry run: ${result.articles} article(s) read in ${Math.round((Date.now() - started) / 1000)} s, ` +
          `${result.proposed.length} link(s) proposed; nothing written.\n`,
      );
      return 0;
    }
    const identity = app.get(IdentityService);
    const user = await identity.userByEmail(parsed.by);
    if (user === null) {
      console.error(`No active account with the e-mail ${parsed.by}; nothing was written.`);
      return 1;
    }
    if (!(await identity.hasRole(user.id, 'admin'))) {
      console.error(
        `${parsed.by} is not an administrator. A run is recorded under the administrator who ` +
          'decides it, so this one is refused; nothing was written.',
      );
      return 1;
    }
    const rows = plan !== null && 'rows' in plan ? plan.rows : [];
    if (parsed.drops) {
      const removal = await relink.applyDrops(user.id, parsed.reason, rows, parsed.pace, progress);
      process.stdout.write(dropOutcomeSheet(removal));
      return 0;
    }
    const outcome = await relink.apply(user.id, parsed.reason, rows, parsed.pace, progress);
    process.stdout.write(outcomeSheet(outcome));
    return 0;
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().then(
    // Not `process.exit` at once: a long plan to a pipe would be cut (T-1754).
    (code) => leaveWhenWritten(code),
    (error: unknown) => {
      new Logger('relink-news').error(error instanceof Error ? error.message : String(error));
      leaveWhenWritten(1);
    },
  );
}
