import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTrialArgs } from '../../cli/crew-words-trial';
import type { Completion, CompletionRequest } from '../intelligence/intelligence.port';
import { runTrial, TRIAL_TASKS, TRIAL_VOICES, trialSheet, trialTally } from './crew-trial';

/** The trial of a language model for the crew (T-2470): the same sixty for each, and a sheet that names nobody. */
const answer = (text: string): Completion => ({
  text,
  model: 'spec-1',
  stop: 'end_turn',
  input_tokens: 10,
  output_tokens: 5,
});
const run = (model: string, say: (request: CompletionRequest) => Completion | string) =>
  runTrial(
    model,
    (request) => Promise.resolve(say(request)),
    () => Promise.resolve(),
  );

describe('the trial of a model', () => {
  it('is sixty tasks, half in each language, each its own, with facts of its own', () => {
    expect(TRIAL_TASKS).toHaveLength(60);
    expect(new Set(TRIAL_TASKS.map(({ id }) => id)).size).toBe(60);
    for (const language of ['en', 'fa'] as const) {
      const of = TRIAL_TASKS.filter(({ saying }) => saying.voice.language === language);
      expect(of).toHaveLength(30);
      for (const { saying } of of) {
        expect(saying.facts.length).toBeGreaterThanOrEqual(2);
        // A model given English facts for a Persian line is a different trial.
        if (language === 'fa') expect(saying.facts.join(' ')).not.toMatch(/[A-Za-z]/);
      }
    }
    expect(TRIAL_TASKS.find(({ id }) => id === 'en-prediction_reason-2')?.saying.facts).toEqual([
      'Match: Persepolis at home to Sepahan, Persian Gulf Pro League',
      'It has not started',
      expect.stringContaining('Persepolis: 28 points from 15 matches, place 3 in the table'),
      expect.stringContaining('Sepahan: 31 points from 15 matches, place 1 in the table'),
      'Between them: 3 points, Sepahan ahead',
      'Your own pick: Persepolis to win, Persepolis 2, Sepahan 1',
    ]);
    expect(TRIAL_TASKS.find(({ id }) => id === 'en-reply-2')?.saying.facts[1]).toBe(
      'Being played, minute 63: Persepolis 1, Sepahan 1 (level)',
    );
  });

  it('speaks in voices of the crew, word for word', () => {
    const crew = JSON.parse(
      readFileSync(join(__dirname, '../../../../../packages/db/scripts/data/crew.json'), 'utf8'),
    ) as Record<string, unknown>[];
    for (const voice of Object.values(TRIAL_VOICES).flat())
      expect(crew).toContainEqual(expect.objectContaining(voice));
  });

  it('asks as the crew does, twice at most, and spends nothing of its day', async () => {
    const asked: CompletionRequest[] = [];
    const made = await run('spec/one', (request) => {
      asked.push(request);
      return answer('Put your money on it.');
    });
    expect(asked).toHaveLength(120);
    expect(asked.every(({ purpose }) => purpose === 'other')).toBe(true);
    expect(asked[1]!.prompt).toContain('Your last text was not used: it spoke of betting');
    expect(made.results.every(({ said }) => said === null)).toBe(true);
    expect(trialTally([made])).toContain('en: first text refused 100% (30/30)');
  });

  it('stops asking a model that keeps failing, and says what was not asked', async () => {
    let asked = 0;
    const made = await run('spec/down', () => {
      asked += 1;
      return 'failed';
    });
    expect(asked).toBe(5);
    expect(made.results[4]?.stopped).toBe('failed');
    expect(made.results[5]?.stopped).toBe('not_asked');
    expect(trialTally([made])).toContain('no answer 100% (30/30)');
  });

  it('gives a person the texts without the model, and puts the scores back beside it', async () => {
    // One text each passes: the next ones are the same, and the gate drops them.
    const one = await run('spec/one', () => answer('The table is clear enough.'));
    const two = await run('spec/two', () => answer('A point each would be fair.'));
    const sheet = trialSheet([one, two]);
    expect(sheet).not.toMatch(/spec/);
    const rows = sheet.replace(/\n$/, '').split('\n');
    expect(rows).toHaveLength(3);
    const marked = rows.map((row) => {
      const cells = row.split('\t');
      expect(cells).toHaveLength(9);
      if (cells[0] === 'id') return row;
      expect(cells[0]).toMatch(/^t[0-9a-f]{9}$/);
      const marks = cells[5]!.startsWith('The table') ? ['y', '4', 'بله'] : ['n', '2', 'maybe'];
      return [...cells.slice(0, 6), ...marks].join('\t');
    });
    // As a spreadsheet saves it.
    const [first, second] = trialTally([one, two], marked.join('\r\n')).split('spec/two');
    expect(first).toMatch(/a person: true 100%.*fit to post 100%.*natural 4\.0 of 5/);
    expect(second).toMatch(/a person: true 0%.*fit to post -, 1 not understood.*natural 2\.0 of 5/);
  });

  it('takes its three verbs and nothing else', () => {
    expect(parseTrialArgs(['run'])).toEqual({ verb: 'run' });
    expect(parseTrialArgs(['sheet', 'a.json', 'b.json'])).toEqual({
      verb: 'sheet',
      runs: ['a.json', 'b.json'],
    });
    expect(parseTrialArgs(['tally', 'scored.tsv', 'a.json'])).toEqual({
      verb: 'tally',
      sheet: 'scored.tsv',
      runs: ['a.json'],
    });
    for (const wrong of [[], ['run', 'x'], ['sheet'], ['sheet', 'a.tsv'], ['tally', 'a.tsv']])
      expect(parseTrialArgs(wrong)).toHaveProperty('error');
  });
});
