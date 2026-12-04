import 'reflect-metadata';
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { INCIDENT_SWITCHES, type IncidentSwitchName } from '@fmip/contracts';
import { DatabaseModule } from '../database/database.module';
import { isSwitchName, reasonProblem } from '../modules/incident/incident.controller';
import { SWITCH_CACHE_MS } from '../modules/incident/incident.service';
import { PostgresIncidentStore } from '../modules/incident/internal/incident-store';
import { leaveWhenWritten } from './leave';

/**
 * Incident switches without a deploy (T-2016, D-486), from a terminal on the
 * server -- no `.env` edit, no rollout:
 *
 *     docker compose exec -T api node dist/cli/incident.js status
 *     ... pause  --switch chat|panel --by <admin username> --reason "why"
 *     ... resume --switch chat|panel --by <admin username> --reason "why"
 *     ... hide-story --id <story uuid> --by <admin username> --reason "why"
 *     ... show-story --id <story uuid> --by <admin username> --reason "why"
 *
 * `--by` is an active administrator's username: the `audit_log` row's actor,
 * with the reason and the value before (rule 10). Anyone else changes
 * nothing. Each API process reads the switches again within a few seconds.
 * Exit 0 changed (or `status`), 1 nothing changed, 2 a usage error.
 */
export type IncidentCommand =
  | { kind: 'status' }
  | { kind: 'switch'; name: IncidentSwitchName; paused: boolean; by: string; reason: string }
  | { kind: 'story'; id: string; hidden: boolean; by: string; reason: string }
  | { kind: 'error'; message: string };

export const USAGE =
  'Usage: node dist/cli/incident.js status\n' +
  `       node dist/cli/incident.js pause|resume --switch ${INCIDENT_SWITCHES.join('|')} --by <admin username> --reason "<why>"\n` +
  '       node dist/cli/incident.js hide-story|show-story --id <story uuid> --by <admin username> --reason "<why>"';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseIncidentArgs(argv: readonly string[]): IncidentCommand {
  const [verb, ...rest] = argv;
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i];
    const value = rest[i + 1];
    if (key === undefined || !key.startsWith('--') || value === undefined) {
      return { kind: 'error', message: `Each option is --name value; "${key ?? ''}" is not.` };
    }
    flags.set(key.slice(2), value);
  }
  if (verb === 'status') {
    return flags.size === 0
      ? { kind: 'status' }
      : { kind: 'error', message: 'status takes no options.' };
  }
  const by = (flags.get('by') ?? '').trim();
  const reason = (flags.get('reason') ?? '').trim();
  if (by === '') return { kind: 'error', message: '--by <admin username> is required.' };
  const problem = reasonProblem(reason);
  if (problem !== null) return { kind: 'error', message: `--reason: ${problem}` };
  if (verb === 'pause' || verb === 'resume') {
    const name = flags.get('switch') ?? '';
    if (!isSwitchName(name)) {
      return { kind: 'error', message: `--switch must be one of ${INCIDENT_SWITCHES.join(', ')}.` };
    }
    return { kind: 'switch', name, paused: verb === 'pause', by, reason };
  }
  if (verb === 'hide-story' || verb === 'show-story') {
    const id = flags.get('id') ?? '';
    if (!UUID.test(id)) return { kind: 'error', message: '--id must be a story uuid.' };
    return { kind: 'story', id: id.toLowerCase(), hidden: verb === 'hide-story', by, reason };
  }
  return { kind: 'error', message: `Unknown command "${verb ?? ''}".` };
}

@Module({ imports: [DatabaseModule], providers: [PostgresIncidentStore] })
class IncidentCliModule {}

const SETTLES = `every API process reads it within ${SWITCH_CACHE_MS / 1000} s`;

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const command = parseIncidentArgs(argv);
  if (command.kind === 'error') {
    console.error(command.message);
    console.error(USAGE);
    return 2;
  }
  // Nothing in this process polls a provider or runs a schedule.
  process.env.INGESTION_SCHEDULE = 'off';
  const app = await NestFactory.createApplicationContext(IncidentCliModule, {
    logger: ['error', 'warn'],
  });
  try {
    const store = app.get(PostgresIncidentStore);
    if (command.kind === 'status') {
      for (const s of await store.switches()) {
        process.stdout.write(
          s.paused
            ? `${s.name}: PAUSED since ${s.changed_at} by ${s.changed_by}: ${s.reason}\n`
            : `${s.name}: open\n`,
        );
      }
      const hidden = await store.hiddenStories();
      process.stdout.write(`hidden stories: ${hidden.length}\n`);
      for (const h of hidden) {
        process.stdout.write(
          `  ${h.story_id} since ${h.hidden_at} by ${h.hidden_by}: ${h.reason}\n`,
        );
      }
      return 0;
    }
    const actor = await store.administrator(command.by);
    if (actor === null) {
      console.error(
        `NOTHING CHANGED: ${command.by} is not an active administrator; nothing was written.`,
      );
      return 1;
    }
    if (command.kind === 'switch') {
      const outcome = await store.setSwitch(command.name, command.paused, actor, command.reason);
      if (outcome === 'unchanged') {
        console.error(
          `NOTHING CHANGED: ${command.name} is already ${command.paused ? 'paused' : 'open'}.`,
        );
        return 1;
      }
      process.stdout.write(
        `${command.name}: ${command.paused ? 'PAUSED' : 'open again'}; audited; ${SETTLES}.\n`,
      );
      return 0;
    }
    if (command.hidden) {
      const outcome = await store.hideStory(command.id, actor, command.reason);
      if (outcome !== 'hidden') {
        console.error(
          outcome === 'already'
            ? `NOTHING CHANGED: story ${command.id} is already hidden.`
            : `NOTHING CHANGED: no story ${command.id}.`,
        );
        return 1;
      }
      process.stdout.write(
        `story ${command.id}: HIDDEN from every list, its page and search; audited.\n`,
      );
      return 0;
    }
    if (!(await store.showStory(command.id, actor, command.reason))) {
      console.error(`NOTHING CHANGED: story ${command.id} is not hidden.`);
      return 1;
    }
    process.stdout.write(`story ${command.id}: shown again; audited.\n`);
    return 0;
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().then(
    (code) => leaveWhenWritten(code),
    (error: unknown) => {
      new Logger('incident').error(error instanceof Error ? error.message : String(error));
      leaveWhenWritten(1);
    },
  );
}
