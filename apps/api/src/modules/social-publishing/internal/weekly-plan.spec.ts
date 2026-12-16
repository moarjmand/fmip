import { describe, expect, it } from 'vitest';
import type { PublicModelAccuracyResponse } from '@fmip/contracts';
import { recentIsoWeeks } from '../social-publishing.service';
import { fitsNetwork } from './social-rules';
import { weekCaption, weekPayload, weekPlan, weekText } from './weekly-plan';

const point = (period: string, start: string, end: string, matches: number, complete = true) => ({
  period,
  period_start: start,
  period_end: end,
  complete,
  matches,
  forecasts: matches,
  coverage: 'available' as const,
  log_loss: 1,
  brier: 0.602181,
  rps: 0.2,
  accuracy: 0.4962,
  uniform_rps: 0.23,
});

/** The public weekly answer as `/model/accuracy?period=week` gave it on 2026-12-16 (W49 complete, W50 not). */
const accuracy = (overrides: Partial<{ w49: number; w50complete: boolean }> = {}) =>
  ({
    period: 'week',
    minimum_matches: 30,
    reference: { uniform_log_loss: 1.0986, uniform_brier: 0.6667, uniform_accuracy: 1 / 3 },
    overall: {
      competition: null,
      points: [
        point('2026-W48', '2026-11-23', '2026-11-30', 277),
        point('2026-W49', '2026-11-30', '2026-12-07', overrides.w49 ?? 264),
        point('2026-W50', '2026-12-07', '2026-12-14', 227, overrides.w50complete ?? false),
      ],
    },
    competitions: [],
    versions: [
      {
        model_version: 'dixon-coles-elo@0.7.0',
        total: {},
        points: [
          point('2026-W48', '2026-11-23', '2026-11-30', 277),
          point('2026-W49', '2026-11-30', '2026-12-07', 264),
          point('2026-W50', '2026-12-07', '2026-12-14', 227, false),
        ],
      },
      {
        model_version: 'dixon-coles-elo@0.6.0',
        total: {},
        points: [point('2026-W46', '2026-11-09', '2026-11-16', 5)],
      },
    ],
    last_updated_at: null,
  }) as unknown as PublicModelAccuracyResponse;

const NOW = new Date('2026-12-16T09:00:00Z');

describe('the weekly model check’s plan (T-1937)', () => {
  it('draws the newest complete week, with the page’s own figures and the versions that scored it', () => {
    const plan = weekPlan(accuracy(), new Set(), NOW)!;
    expect(plan.key).toBe('2026-W49');
    expect(plan.props).toEqual({
      format: 'weekly-model-check',
      locale: 'en',
      week: { key: '2026-W49', from: '2026-11-30', to: '2026-12-06' },
      record: {
        product: 'statistical_model',
        model: { name: 'dixon-coles-elo', versions: ['0.7.0'] },
        matches: 264,
        // 0.4962 × 264 = 130.99: the page's share, as a count.
        hits: 131,
        misses: 133,
        brier: 0.602,
      },
    });
  });

  it('waits for a running week, skips a week already drawn, and draws none below fifty matches', () => {
    // A week drawn is skipped; the one before is taken while it is within three weeks.
    expect(weekPlan(accuracy(), new Set(['2026-W49']), new Date('2026-12-10T09:00:00Z'))!.key).toBe(
      '2026-W48',
    );
    expect(weekPlan(accuracy(), new Set(['2026-W49']), NOW)).toBeNull();
    expect(weekPlan(accuracy({ w50complete: true }), new Set(), NOW)!.key).toBe('2026-W50');
    expect(weekPlan(accuracy({ w49: 49 }), new Set(['2026-W48']), NOW)).toBeNull();
    // Three weeks on, nothing is that recent any more.
    expect(weekPlan(accuracy(), new Set(), new Date('2027-01-20T09:00:00Z'))).toBeNull();
  });

  it('words a caption that fits each network, names the model and its version, and the uniform guess', () => {
    const plan = weekPlan(accuracy(), new Set(), NOW)!;
    const x = weekCaption(
      plan.props,
      'x',
      'https://stadiomind.test/en/model-accuracy?period=week',
      null,
    )!;
    const ig = weekCaption(plan.props, 'instagram', 'https://x.test', 'stadiomind.test')!;
    for (const caption of [x, ig]) {
      expect(caption).toContain('30 Nov – 6 Dec 2026');
      expect(caption).toContain('131 of 264 matches (49.6%');
      expect(caption).toContain('Brier score 0.602');
      expect(caption).toContain('0.667');
      expect(caption).toContain('dixon-coles-elo 0.7.0');
      expect(caption).not.toMatch(/\b(founder|community|tips?|bet|odds)\b/i);
    }
    expect(fitsNetwork(x, 'x')).toBe(true);
    expect(x).toContain('https://stadiomind.test/en/model-accuracy?period=week');
    expect(ig).toContain('Stadiomind · stadiomind.test');
    expect(ig).not.toContain('https://');
    expect(weekText({ from: '2026-12-28', to: '2027-01-03' })).toBe('28 Dec – 3 Jan 2027');
  });

  it('freezes a payload with the week and its record, and the week’s end as its moment', () => {
    const plan = weekPlan(accuracy(), new Set(), NOW)!;
    expect(weekPayload(plan.props)).toEqual({
      kind: 'weekly_model_check',
      week: plan.props.week,
      record: plan.props.record,
      kick_off: '2026-12-06T23:59:59.000Z',
    });
  });

  it('names the ISO weeks as the accuracy page buckets them, across a new year', () => {
    expect(recentIsoWeeks(NOW, 3)).toEqual(['2026-W51', '2026-W50', '2026-W49']);
    expect(recentIsoWeeks(new Date('2027-01-02T12:00:00Z'), 2)).toEqual(['2026-W53', '2026-W52']);
    expect(recentIsoWeeks(new Date('2026-01-01T12:00:00Z'), 1)).toEqual(['2026-W01']);
  });
});
