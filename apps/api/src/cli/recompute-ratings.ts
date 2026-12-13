import 'reflect-metadata';
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DatabaseModule } from '../database/database.module';
import { ReputationModule } from '../modules/reputation/reputation.module';
import { ReputationService, type RatingPreview } from '../modules/reputation/reputation.service';

/**
 * The recomputation pass a formula version bump needs (D-035, T-2127, D-516),
 * from a terminal on the server:
 *
 *     docker compose exec -T api node dist/cli/recompute-ratings.js --dry-run > ratings-plan.tsv
 *     docker compose exec -T api node dist/cli/recompute-ratings.js --apply
 *
 * Every member with a settlement is recomputed from the stored settlements
 * and forecasts under the formula and thresholds in force (rule 8). The dry
 * run writes nothing and prints one tab-separated row per member: the member
 * id, the newest snapshot's rating and version, the rating now, and whether a
 * snapshot would be written; then a summary. `--apply` is `recompute` for
 * each, exactly what the settlement job does after a match: a new immutable
 * snapshot only where the inputs (or the version) differ, old snapshots kept
 * with the version that wrote them. Running it again writes nothing. The
 * scheduled pass (`recomputeDue`) covers only the 500 most recent members.
 */

export type RecomputeArgs = { mode: 'dry-run' | 'apply' } | { error: string };

/** The operator's arguments, or the reason there are none. Pure, for tests. */
export function parseRecomputeArgs(argv: string[]): RecomputeArgs {
  const dryRun = argv.includes('--dry-run');
  const apply = argv.includes('--apply');
  const unknown = argv.find((a) => a !== '--dry-run' && a !== '--apply');
  if (unknown !== undefined) return { error: `Unknown argument: ${unknown}` };
  if (dryRun === apply) return { error: 'Give exactly one of --dry-run or --apply.' };
  return { mode: dryRun ? 'dry-run' : 'apply' };
}

/** One member's row of the dry run: id, before, version, after, delta, writes. */
export function describePreview(userId: string, preview: RatingPreview): string {
  const before = preview.before === null ? '-' : preview.before.rating.toFixed(1);
  const after = preview.after === null ? '-' : preview.after.rating.toFixed(1);
  const delta =
    preview.before === null || preview.after === null
      ? '-'
      : (preview.after.rating - preview.before.rating).toFixed(1);
  return [
    userId,
    before,
    preview.before?.formulaVersion ?? '-',
    after,
    delta,
    preview.writes ? 'writes' : 'unchanged',
  ].join('\t');
}

/** The dry run's last line. */
export function summarise(previews: readonly RatingPreview[]): string {
  const moved = previews.filter(
    (p) => p.before !== null && p.after !== null && p.before.rating !== p.after.rating,
  ).length;
  const writes = previews.filter((p) => p.writes).length;
  return `dry run: ${previews.length} member(s); ${moved} rating(s) would move; ${writes} snapshot(s) would be written; nothing written.`;
}

@Module({ imports: [DatabaseModule, ReputationModule] })
class RecomputeRatingsCliModule {}

async function main(): Promise<number> {
  const parsed = parseRecomputeArgs(process.argv.slice(2));
  if ('error' in parsed) {
    console.error(parsed.error);
    console.error('Usage: node dist/cli/recompute-ratings.js --dry-run | --apply');
    return 2;
  }
  process.env.INGESTION_SCHEDULE = 'off';

  const app = await NestFactory.createApplicationContext(RecomputeRatingsCliModule, {
    logger: ['error', 'warn'],
  });
  try {
    const reputation = app.get(ReputationService);
    const members = await reputation.membersWithSettlements();
    if (parsed.mode === 'dry-run') {
      process.stdout.write('member\tbefore\tbefore_version\tafter\tdelta\tsnapshot\n');
      const previews: RatingPreview[] = [];
      for (const userId of members) {
        const preview = await reputation.preview(userId);
        previews.push(preview);
        process.stdout.write(`${describePreview(userId, preview)}\n`);
      }
      process.stdout.write(`${summarise(previews)}\n`);
      return 0;
    }
    let snapshots = 0;
    for (const userId of members) {
      if ((await reputation.recompute(userId)).kind === 'snapshot') snapshots += 1;
    }
    process.stdout.write(
      `recomputed ${members.length} member(s); ${snapshots} new snapshot(s) written.\n`,
    );
    return 0;
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (error: unknown) => {
      new Logger('recompute-ratings').error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    },
  );
}
