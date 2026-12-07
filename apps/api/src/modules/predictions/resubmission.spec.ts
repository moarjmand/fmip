import type { Prediction, PredictionVersion } from '@fmip/contracts';
import { describe, expect, it } from 'vitest';
import type { PostgresPredictionStore } from './internal/prediction-store';
import { PredictionRateLimitedError } from './internal/prediction-store';
import { isSameSubmission } from './internal/resubmission';
import type { PredictionInput } from './internal/validation';
import { PredictionsService } from './predictions.service';

/**
 * A submission identical to the newest version appends nothing (T-2037,
 * sec-2026-12-06-02). The database side -- one version for two identical
 * PUTs, and the hour's ceiling -- is `prediction-ceiling.http.spec.ts`.
 */

const latest: PredictionVersion = {
  id: 'v1',
  version_number: 1,
  outcome: 'home',
  score: { home: 2, away: 1 },
  confidence: 4,
  reason_tags: ['form', 'injuries'],
  explanation: 'Flying at home.',
  submitted_at: '2026-12-07T10:00:00.000Z',
};

const same: PredictionInput = {
  outcome: 'home',
  score: { home: 2, away: 1 },
  confidence: 4,
  reasonTags: ['form', 'injuries'],
  explanation: 'Flying at home.',
};

describe('isSameSubmission', () => {
  it('is true when every member-supplied field matches', () => {
    expect(isSameSubmission(latest, same)).toBe(true);
  });

  it('is true for a bare call matching a bare version', () => {
    const bare: PredictionVersion = {
      ...latest,
      outcome: 'draw',
      score: null,
      confidence: 1,
      reason_tags: [],
      explanation: null,
    };
    expect(
      isSameSubmission(bare, {
        outcome: 'draw',
        score: null,
        confidence: 1,
        reasonTags: [],
        explanation: null,
      }),
    ).toBe(true);
  });

  it('is false when any one field differs', () => {
    const changes: Partial<PredictionInput>[] = [
      { outcome: 'away', score: { home: 1, away: 2 } },
      { score: { home: 3, away: 1 } },
      { score: { home: 2, away: 0 } },
      { score: null },
      { confidence: 5 },
      { reasonTags: ['form'] },
      { reasonTags: ['form', 'injuries', 'tactics'] },
      { reasonTags: ['form', 'tactics'] },
      { explanation: null },
      { explanation: 'Flying at home!' },
    ];
    for (const change of changes) {
      expect(isSameSubmission(latest, { ...same, ...change }), JSON.stringify(change)).toBe(false);
    }
  });

  it('is false when a score is added to a version without one', () => {
    expect(isSameSubmission({ ...latest, score: null }, same)).toBe(false);
  });

  it('treats the same tags in another order as a new version', () => {
    expect(isSameSubmission(latest, { ...same, reasonTags: ['injuries', 'form'] })).toBe(false);
  });
});

describe('PredictionsService.submit, the same call again and the ceiling', () => {
  const prediction = { id: 'p1', versions: [latest], latest } as unknown as Prediction;

  function serviceOver(submit: () => Promise<{ prediction: Prediction; appended: boolean }>) {
    const told: string[] = [];
    const store = {
      fixtureLock: async (id: string) => ({
        id,
        kickoffAt: new Date('2099-01-01T15:00:00Z'),
        firstLiveAt: null,
        status: 'scheduled',
      }),
      submit,
    } as unknown as PostgresPredictionStore;
    const service = new PredictionsService(store, {} as never, {} as never, {} as never);
    (service as unknown as { tellFriends: (u: string, f: string) => Promise<void> }).tellFriends =
      async (_user, fixtureId) => {
        told.push(fixtureId);
      };
    return { service, told };
  }

  const who = { id: 'member', emailVerified: true };
  const call = {
    outcome: 'home',
    score: { home: 2, away: 1 },
    confidence: 4,
    reason_tags: ['form', 'injuries'],
    explanation: 'Flying at home.',
  };

  it('answers the prediction as it stands and tells no friend again', async () => {
    const { service, told } = serviceOver(async () => ({ prediction, appended: false }));
    expect(await service.submit(who, 'f1', call)).toEqual({ kind: 'submitted', prediction });
    expect(told).toEqual([]);
  });

  it('tells friends about a first version that was written', async () => {
    const { service, told } = serviceOver(async () => ({ prediction, appended: true }));
    expect((await service.submit(who, 'f1', call)).kind).toBe('submitted');
    expect(told).toEqual(['f1']);
  });

  it('answers rate_limited when the database refuses a version past the ceiling', async () => {
    const { service, told } = serviceOver(async () => {
      throw new PredictionRateLimitedError();
    });
    expect(await service.submit(who, 'f1', call)).toEqual({ kind: 'rate_limited' });
    expect(told).toEqual([]);
  });
});
