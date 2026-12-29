import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Pool, type PoolClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { onePool } from '../../../testing/one-pool';
import { insertCrew } from '../../../testing/robot';
import type { Completion, CompletionRequest } from '../../intelligence/intelligence.port';
import { IntelligenceService } from '../../intelligence/intelligence.service';
import { readPersona } from './persona';
import { CALLS_A_DAY, TOKENS_A_DAY } from './rules';
import { CrewWriter, type ToSay } from './writer';
import { CrewWordsStore } from './words-store';

/**
 * Where the crew's words are made (T-2456, D-658): what reaches the model, how
 * often it is asked, and what of its answers is let out.
 */
const DATABASE_URL = process.env['DATABASE_URL'];

describe('the crew’s module', () => {
  it('has one way to the model, and one to a prompt', () => {
    const files = readdirSync(join(__dirname, '..'), { recursive: true })
      .map(String)
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'));
    const using = (words: RegExp): string[] =>
      files
        .filter((file) => words.test(readFileSync(join(__dirname, '..', file), 'utf8')))
        .map((file) => file.replaceAll('\\', '/'));
    expect(using(/\.complete\(/)).toEqual(['internal/writer.ts']);
    expect(using(/crewPrompt\(/).sort()).toEqual(['internal/prompt.ts', 'internal/writer.ts']);
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the writer', () => {
  let real: Pool;
  let client: PoolClient;
  let writer: CrewWriter;
  let asked: CompletionRequest[] = [];
  /** What the model answers next, in turn; an error is thrown. */
  let answers: (string | Partial<Completion> | Error)[] = [];
  let paused: number[] = [];
  let robot = '';

  const model = {
    provider: 'spec',
    model: 'spec-1',
    complete: async (request: CompletionRequest): Promise<Completion> => {
      asked.push(request);
      const next = answers.shift() ?? 'Second place suits Arsenal.';
      if (next instanceof Error) throw next;
      return {
        text: '',
        model: 'spec-1',
        stop: 'end_turn',
        input_tokens: 300,
        output_tokens: 20,
        ...(typeof next === 'string' ? { text: next } : next),
      };
    },
  };

  beforeAll(async () => {
    real = new Pool({ connectionString: DATABASE_URL, max: 1 });
    client = await real.connect();
  });
  afterAll(async () => {
    client.release();
    await real.end();
  });
  beforeEach(async () => {
    asked = [];
    answers = [];
    paused = [];
    for (const out of [process.stdout, process.stderr])
      vi.spyOn(out, 'write').mockReturnValue(true);
    await client.query('BEGIN');
    await client.query(`DELETE FROM llm_call WHERE purpose = 'crew'`);
    robot = await insertCrew(client, 'writer');
    await client.query(`INSERT INTO crew_member (name, user_id) VALUES ('writer', $1)`, [robot]);
    await client.query(
      `INSERT INTO crew_persona (name, version, persona) VALUES ('writer', 1, '{}')`,
    );
    const pool = onePool(client);
    writer = new CrewWriter(new IntelligenceService({ model }, pool), new CrewWordsStore(pool));
    writer.pause = (seconds) => {
      paused.push(seconds);
      return Promise.resolve();
    };
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await client.query('ROLLBACK');
  });

  const persona = readPersona('writer', {
    display_name: 'Agent Writer',
    display_name_fa: 'ربات نویسنده',
    language: 'en',
    lean: 'form',
    mission: 'match_talk',
    voice: 'Dry.',
    teams: [],
    competitions: [],
    habits: { read: 3, predict: 3, talk: 3, social: 3, groups: 3 },
  });
  const what = (over: Partial<ToSay> = {}): ToSay => ({
    name: 'writer',
    persona,
    place: 'match_talk',
    max: 280,
    facts: ['Arsenal v Leeds', 'Arsenal: place 2, points 41'],
    ...over,
  });
  const person = async (name: string, status = 'active'): Promise<string> =>
    (
      await client.query<{ id: string }>(
        `WITH place AS (INSERT INTO country (code, name) VALUES ('ZCW', 'Crew writer spec')
                        ON CONFLICT (code) DO UPDATE SET name = excluded.name RETURNING id)
         INSERT INTO user_account
           (username, display_name, email, country_id, preferred_language, timezone,
            accepted_rules_at, status)
         SELECT $1, 'Spec', $1 || '@example.test', id, 'en', 'UTC', now(), $2 FROM place
         RETURNING id`,
        [name, status],
      )
    ).rows[0]!.id;
  const calls = (count: number, of: { tokens?: number; outcome?: string; ago?: string } = {}) =>
    client.query(
      `INSERT INTO llm_call (purpose, provider, model, outcome, input_tokens, duration_ms, at)
       SELECT 'crew', 'spec', 'spec-1', $2, $3, 1, now() - $4::interval FROM generate_series(1, $1)`,
      [count, of.outcome ?? 'completed', of.tokens ?? 1, of.ago ?? '1 minute'],
    );

  it('gives the text with the model, the prompt’s version and what it cost', async () => {
    answers = ['"Second place suits Arsenal."'];
    expect(await writer.write(what())).toEqual({
      ok: true,
      words: {
        said: 'Second place suits Arsenal.',
        model: 'spec-1',
        prompt_version: 'crew@4',
        tokens_in: 300,
        tokens_out: 20,
      },
    });
    expect(asked[0]).toMatchObject({ purpose: 'crew', retryWhenBusy: false });
    const { rows } = await client.query(`SELECT outcome FROM llm_call WHERE purpose = 'crew'`);
    expect(rows).toEqual([{ outcome: 'completed' }]);
  });

  it('puts no word of a member who is not on the list before the model', async () => {
    const [listed, stranger, gone] = [
      await person('writer_listed'),
      await person('writer_stranger'),
      await person('writer_gone', 'suspended'),
    ];
    for (const id of [listed, gone])
      await client.query(`INSERT INTO crew_contact (member_id, reason) VALUES ($1, 'spec')`, [id]);
    const line = (author_id: string, text: string) => ({ author_id, name: `of ${text}`, text });
    await writer.write(
      what({
        place: 'reply',
        talk: [
          line(stranger, 'STRANGER'),
          line(robot, 'ROBOT'),
          line(gone, 'GONE'),
          line(listed, 'LISTED'),
        ],
      }),
    );
    const sent = asked[0]!.system + asked[0]!.prompt;
    expect(sent).toContain('LISTED');
    expect(sent).toContain('ROBOT');
    expect(sent).not.toContain('STRANGER');
    expect(sent).not.toContain('GONE');

    // Taken off the list, the next line is not read either.
    await client.query('DELETE FROM crew_contact WHERE member_id = $1', [listed]);
    await writer.write(what({ place: 'reply', talk: [line(listed, 'LISTED')] }));
    expect(asked[1]!.prompt).not.toContain('LISTED');
  });

  it('asks once more with the reason, and then lets nothing out', async () => {
    answers = ['The odds are with Arsenal.', 'Second place suits Arsenal.'];
    expect(await writer.write(what())).toMatchObject({
      ok: true,
      words: { tokens_in: 600, tokens_out: 40 },
    });
    expect(asked[1]!.prompt).toContain('it spoke of betting');
    expect(asked[1]!.prompt).not.toContain('odds are with');
    // The second call waits for its turn; the first may, for a call of another spec's.
    expect(paused.at(-1)).toBeGreaterThan(59);

    asked = [];
    answers = ['Saka will decide it.', 'I watched them last week.', 'Second place suits Arsenal.'];
    expect(await writer.write(what())).toEqual({ ok: false, reason: 'words_claims_a_life' });
    expect(asked).toHaveLength(2);
  });

  it('leaves the plan’s other call of the minute to whoever else asked', async () => {
    await client.query(
      `INSERT INTO llm_call (purpose, provider, model, outcome, duration_ms, at)
       VALUES ('ask', 'spec', 'spec-1', 'completed', 1, clock_timestamp() - interval '20 seconds')`,
    );
    answers = ['Second place suits Arsenal.'];
    expect(await writer.write(what())).toMatchObject({ ok: true });
    expect(paused).toHaveLength(1);
    expect(paused[0]).toBeGreaterThan(30);
  });

  it('does not send on the words of a member who left the list while it waited', async () => {
    const member = await person('writer_leaves');
    await client.query(`INSERT INTO crew_contact (member_id, reason) VALUES ($1, 'spec')`, [
      member,
    ]);
    await calls(1, { ago: '1 second' });
    writer.pause = async () => {
      await client.query('DELETE FROM crew_contact WHERE member_id = $1', [member]);
    };
    const talk = [{ author_id: member, name: 'x', text: 'LISTED' }];
    expect(await writer.write(what({ place: 'reply', talk }))).toEqual({
      ok: false,
      reason: 'not_on_the_list',
    });
    expect(asked).toHaveLength(0);
  });

  it('repeats neither itself nor another of the crew', async () => {
    await client.query(
      `INSERT INTO crew_action (name, persona_version, day, number, planned_for, act, seed, status,
                                started_at, finished_at, http_status, said)
       VALUES ('writer', 1, '2026-12-30', 1, now(), 'post_panel', 's', 'done', now(), now(), 201,
               'Second place suits Arsenal.')`,
    );
    answers = ['Second place suits Arsenal!', 'Second place suits Arsenal'];
    expect(await writer.write(what({ name: 'another' }))).toEqual({
      ok: false,
      reason: 'words_repeats_itself',
    });
  });

  it('does not make the 121st call, nor one past the day’s tokens', async () => {
    await calls(CALLS_A_DAY - 1);
    expect(await writer.write(what())).toMatchObject({ ok: true });
    expect(await writer.write(what())).toEqual({ ok: false, reason: 'no_calls_left' });
    expect(asked).toHaveLength(1);

    await client.query(`DELETE FROM llm_call WHERE purpose = 'crew'`);
    await calls(1, { tokens: TOKENS_A_DAY });
    expect(await writer.write(what())).toEqual({ ok: false, reason: 'no_tokens_left' });
    expect(asked).toHaveLength(1);

    // Yesterday's are not today's, and another purpose's are not the crew's.
    await client.query(`DELETE FROM llm_call WHERE purpose = 'crew'`);
    await calls(CALLS_A_DAY, { ago: '1 day' });
    await client.query(
      `INSERT INTO llm_call (purpose, provider, model, outcome, duration_ms)
       SELECT 'ask', 'spec', 'spec-1', 'failed', 1 FROM generate_series(1, 200)`,
    );
    expect(await writer.write(what())).toMatchObject({ ok: true });
  });

  it('ends the day’s words after five failures in a row, and says so when there is no model', async () => {
    answers = [new Error('429'), new Error('429')];
    expect(await writer.write(what())).toEqual({ ok: false, reason: 'model_failed' });
    await calls(3, { outcome: 'failed' });
    expect(await writer.write(what())).toEqual({ ok: false, reason: 'model_failed' });
    expect(await writer.write(what())).toEqual({ ok: false, reason: 'model_failing' });
    expect(asked).toHaveLength(2);

    const pool = onePool(client);
    const none = new CrewWriter(
      new IntelligenceService({ model: null }, pool),
      new CrewWordsStore(pool),
    );
    expect(await none.write(what())).toEqual({ ok: false, reason: 'no_model' });
  });
});
