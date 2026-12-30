import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DatabaseModule } from '../database/database.module';
import { type TrialRun, runTrial, trialSheet, trialTally } from '../modules/crew/crew-trial';
import { IntelligenceModule } from '../modules/intelligence/intelligence.module';
import { IntelligenceService } from '../modules/intelligence/intelligence.service';
import { leaveWhenWritten } from './leave';

/**
 * How well a language model writes for the crew (T-2470, D-658 point 5).
 *
 *     docker compose run --rm -T api node dist/cli/crew-words-trial.js run > a.json
 *     docker compose run --rm -T -e INTELLIGENCE_MODEL=... api node dist/cli/crew-words-trial.js run > b.json
 *     node dist/cli/crew-words-trial.js sheet a.json b.json > sheet.tsv
 *     node dist/cli/crew-words-trial.js tally sheet.tsv a.json b.json
 *
 * `run` asks the deployment's own model (any provider the port drives) for
 * sixty fixed texts, up to two calls each and 35 seconds between two calls, as
 * the plan answers two a minute (T-2484): about three quarters of an hour. Each
 * call is counted in `llm_call` as `other`: the crew's day is not spent, the
 * plan's is. `sheet` mixes the texts of the runs for a person, who does not see
 * whose they are; `tally` reads the scores back.
 */
const SECONDS_BETWEEN = 35;

export type TrialArgs =
  | { verb: 'run' }
  | { verb: 'sheet'; runs: string[] }
  | { verb: 'tally'; sheet: string | null; runs: string[] }
  | { error: string };

/** The operator's arguments, or the reason there are none. Pure, for tests. */
export function parseTrialArgs([verb, ...files]: string[]): TrialArgs {
  const runs = files.filter((file) => file.endsWith('.json'));
  const other = files.filter((file) => !file.endsWith('.json'));
  if (verb === 'run' && files.length === 0) return { verb };
  if (verb === 'sheet' && runs.length > 0 && other.length === 0) return { verb, runs };
  if (verb === 'tally' && runs.length > 0 && other.length <= 1)
    return { verb, sheet: other[0] ?? null, runs };
  return {
    error: 'Usage: crew-words-trial.js run | sheet RUN.json… | tally [SHEET.tsv] RUN.json…',
  };
}

@Module({ imports: [DatabaseModule, IntelligenceModule] })
class TrialModule {}

async function main(): Promise<number> {
  const args = parseTrialArgs(process.argv.slice(2));
  if ('error' in args) {
    console.error(args.error);
    return 2;
  }
  if (args.verb !== 'run') {
    const runs = args.runs.map((file) => JSON.parse(readFileSync(file, 'utf8')) as TrialRun);
    process.stdout.write(
      args.verb === 'sheet'
        ? trialSheet(runs)
        : trialTally(runs, args.sheet === null ? null : readFileSync(args.sheet, 'utf8')),
    );
    return 0;
  }
  process.env.INGESTION_SCHEDULE = 'off';
  // The run is what stands on the standard output, where a warning would be written too.
  const app = await NestFactory.createApplicationContext(TrialModule, { logger: ['error'] });
  try {
    const intelligence = app.get(IntelligenceService);
    const { language_model: model } = intelligence.describe();
    if (model.state !== 'configured') {
      console.error('This deployment has no language model (INTELLIGENCE_PROVIDER=off).');
      return 1;
    }
    let first = true;
    const run = await runTrial(
      `${model.provider}/${model.model}`,
      async (request) => {
        const answer = await intelligence.complete(request);
        return answer.outcome === 'completed' ? answer.completion : answer.outcome;
      },
      async () => {
        if (!first) await wait(SECONDS_BETWEEN * 1000);
        first = false;
      },
    );
    process.stdout.write(`${JSON.stringify(run, null, 1)}\n`);
    process.stderr.write(trialTally([run]));
    return run.results.some(({ tries }) => tries.length > 0) ? 0 : 1;
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().then(
    (code) => leaveWhenWritten(code),
    (error: unknown) => {
      new Logger('crew-words-trial').error(error instanceof Error ? error.message : String(error));
      leaveWhenWritten(1);
    },
  );
}
