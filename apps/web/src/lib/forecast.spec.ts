import type { ForecastVersion } from '@fmip/contracts';
import { describe, expect, it } from 'vitest';
import {
  describeChange,
  factorNote,
  favourite,
  formatOutcomePercent,
  framing,
  percentages,
  priorNote,
  versionChanges,
} from './forecast';

const version = (n: number, p: [number, number, number] | null, kind: ForecastVersion['kind']) =>
  ({
    id: `v${n}`,
    fixture_id: 'f',
    version_number: n,
    kind,
    model_version: p === null ? 'none@0.0.0' : 'dixon-coles-elo@0.1.0',
    computed_at: `2025-01-0${n}T12:00:00.000Z`,
    status: p === null ? 'unavailable' : 'available',
    probabilities: p === null ? null : { home: p[0], draw: p[1], away: p[2] },
    expected_goals: p === null ? null : { home: 1.5, away: 1.1 },
    most_likely_scorelines: p === null ? null : [{ home: 1, away: 1, probability: 0.12 }],
    leading_factors: p === null ? null : [],
    data_completeness: p === null ? null : 'limited',
    inputs:
      p === null
        ? null
        : {
            model_version: 'dixon-coles-elo@0.1.0',
            fit_date: '2025-01-01',
            matches_used: 380,
            elo_used: true,
            history_from: '2024-08-01',
            data_completeness: 'limited',
          },
    unavailable_reason: p === null ? 'no_history' : null,
    unavailable_detail: p === null ? 'scripted' : null,
  }) satisfies ForecastVersion;

describe('percentages', () => {
  it('totals exactly 100.0 after rounding to one decimal', () => {
    const p = percentages({ home: 1 / 3, draw: 1 / 3, away: 1 / 3 });
    expect(p).toEqual({ home: 33.4, draw: 33.3, away: 33.3 });
    expect(Math.round((p.home + p.draw + p.away) * 10)).toBe(1000);
    expect(percentages({ home: 0.4637, draw: 0.2622, away: 0.2741 })).toEqual({
      home: 46.4,
      draw: 26.2,
      away: 27.4,
    });
  });
});

describe('framing', () => {
  it('names the favourite and the margin without asserting a result', () => {
    const clear = framing({ home: 0.7338, draw: 0.1866, away: 0.0796 }, 'Liverpool', 'Man United');
    expect(clear).toContain('gives Liverpool the most probability, 54.7 points ahead');
    expect(clear).toContain('not a prediction of the result');
    expect(clear).not.toMatch(/will win/i);
    const close = framing({ home: 0.36, draw: 0.3, away: 0.34 }, 'A', 'B');
    expect(close).toContain('close');
    expect(favourite({ home: 0.2, draw: 0.5, away: 0.3 })).toEqual({ outcome: 'draw', margin: 20 });
  });
});

describe('versionChanges', () => {
  it('compares each available version with the previous available one and skips unavailable ones', () => {
    const changes = versionChanges([
      version(1, [0.5, 0.25, 0.25], 'early'),
      version(2, null, 'lineups_predicted'),
      version(3, [0.46, 0.27, 0.27], 'lineups_confirmed'),
    ]);
    expect(changes.map((c) => c.delta)).toEqual([null, null, { home: -4, draw: 2, away: 2 }]);
    expect(describeChange(changes[2]!, 'Liverpool', 'Man United')).toBe(
      'Liverpool −4.0, draw +2.0, Man United +2.0 points (after the line-ups were confirmed).',
    );
    // Persian: Persian digits, U+2212, each delta isolated left to right (T-2028).
    expect(describeChange(changes[2]!, 'لیورپول', 'منچستریونایتد', 'fa')).toBe(
      'لیورپول ⁦−۴٫۰⁩، مساوی ⁦+۲٫۰⁩، منچستریونایتد ⁦+۲٫۰⁩ واحد درصد (پس از قطعی شدن ترکیب‌ها).',
    );
    expect(describeChange(changes[0]!, 'Liverpool', 'Man United')).toBeNull();
    const same = versionChanges([
      version(1, [0.5, 0.25, 0.25], 'early'),
      version(2, [0.5, 0.25, 0.25], 'manual'),
    ]);
    expect(describeChange(same[1]!, 'A', 'B')).toBe(
      'No change in probabilities (manual recomputation).',
    );
  });
});

describe('factorNote (T-1552)', () => {
  const inputs = (eloUsed: boolean): ForecastVersion['inputs'] => ({
    model_version: 'dixon-coles-elo@0.6.0',
    fit_date: '2026-10-13',
    matches_used: 685,
    elo_used: eloUsed,
    history_from: '2023-10-09',
    data_completeness: 'available',
  });

  it('says what each factor measures from the catalogue, never the service’s English', () => {
    expect(factorNote('home_advantage', { inputs: inputs(true) })).toBe(
      'league-wide home advantage learned from the training window',
    );
    expect(factorNote('attack_vs_defence', { inputs: inputs(true) }, 'fa')).toBe(
      'اینکه خط حمله‌ی هر تیم در برابر خط دفاع حریف چگونه است',
    );
  });

  it('names the Elo prior under team strength only when the stored inputs used it', () => {
    expect(factorNote('team_strength', { inputs: inputs(true) })).toMatch(/and the Elo prior$/);
    expect(factorNote('team_strength', { inputs: inputs(false) })).not.toMatch(/Elo/);
    expect(factorNote('team_strength', { inputs: null })).not.toMatch(/Elo/);
    expect(factorNote('team_strength', { inputs: inputs(false) }, 'fa')).not.toMatch(/[A-Za-z]/);
  });
});

describe('priorNote (T-920)', () => {
  const inputs = (eloUsed: boolean): ForecastVersion['inputs'] => ({
    model_version: 'dixon-coles-elo@0.1.0',
    fit_date: '2026-09-27',
    matches_used: 380,
    elo_used: eloUsed,
    history_from: '2025-08-23',
    data_completeness: 'limited',
  });

  it('says so in the factor list when the version had no Elo prior, from its stored inputs', () => {
    expect(priorNote({ inputs: inputs(false) })).toMatch(/^No Elo prior this time/);
  });

  it('says nothing when the prior was used or the version reported no inputs', () => {
    expect(priorNote({ inputs: inputs(true) })).toBeNull();
    expect(priorNote({ inputs: null })).toBeNull();
  });
});

describe('formatOutcomePercent (T-2052)', () => {
  it('rounds one outcome as the triple rounds it, never on its own', () => {
    const p = { home: 0.4406, draw: 0.2806, away: 0.2788 };
    expect(formatOutcomePercent('en', p, 'home')).toBe('44.0%');
    expect(formatOutcomePercent('en', p, 'draw')).toBe('28.1%');
    expect(formatOutcomePercent('en', p, 'away')).toBe('27.9%');
    expect(formatOutcomePercent('fa', p, 'home')).toBe(
      new Intl.NumberFormat('fa-IR', { style: 'percent', minimumFractionDigits: 1 }).format(0.44),
    );
  });
});
