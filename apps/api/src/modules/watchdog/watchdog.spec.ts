import type { CandidateShadowHealth } from '@fmip/contracts';
import { describe, expect, it } from 'vitest';
import { isConnectionWaitMessage } from '../../observability/http-observability';
import {
  API_FOOTBALL_REFUSED_THRESHOLD,
  BACKUP_REMOTE_CAP_BYTES,
  BACKUP_SIZE_THRESHOLD,
  BACKUP_THRESHOLD,
  CANDIDATE_SHADOW_THRESHOLD,
  FORECAST_GAP_THRESHOLD,
  MODERATION_WAITING_THRESHOLD,
  apiFootballRefused,
  backupSize,
  forecastGap,
  moderationWaiting,
  DATA_QUALITY_STALE_SECONDS,
  DATA_QUALITY_THRESHOLD,
  DELIVERY_RECENT_KEPT,
  DELIVERY_THRESHOLD,
  type DeliverySeen,
  ELO_SOURCE_THRESHOLD,
  BREAK_ALLOWANCE_SECONDS,
  INGEST_THRESHOLDS,
  LIVE_FEED_THRESHOLD,
  type LiveMatchSeen,
  MODEL_SERVICE_THRESHOLD,
  POOL_WAIT_THRESHOLD,
  QUEUE_FAILURE_THRESHOLD,
  REQUEST_BUDGET_THRESHOLD,
  RESTORE_DRILL_THRESHOLD,
  DATA_JOB_THRESHOLDS,
  type EloSourceSeen,
  type Reading,
  type RunRecord,
  WAL_ARCHIVE_THRESHOLD,
  type WalArchiveRecord,
  backup,
  candidateShadow,
  dataQuality,
  deliveryChannel,
  eloSource,
  highlightlyBudget,
  highlightlyRefused,
  ingestJob,
  levelOf,
  liveFeed,
  FOLLOWED_ANSWER_MAX_SECONDS,
  modelService,
  poolWait,
  queueFailures,
  standingFailures,
  requestBudget,
  restoreDrill,
  dataJob,
  serverReadings,
  ingestErrors,
  stageGap,
  tableBehind,
} from './internal/conditions';
import { type Observations, readingsOf, retiredConditions } from './internal/readings';
import { type StoredCondition, isAlert, step } from './internal/transition';
import { freshnessOf } from './watchdog.service';

const NOW = new Date('2026-09-28T12:00:00Z');
const ago = (seconds: number): Date => new Date(NOW.getTime() - seconds * 1000);

describe('levelOf', () => {
  it('is ok below degraded, degraded from it, failing from failing', () => {
    const t = { unit: 'count' as const, degraded: 1, failing: 3 };
    expect(levelOf(0, t)).toBe('ok');
    expect(levelOf(1, t)).toBe('degraded');
    expect(levelOf(2, t)).toBe('degraded');
    expect(levelOf(3, t)).toBe('failing');
  });
});

describe('ingest:<job>', () => {
  const seen = (lastCompletedAt: Date | null, lastStartedAt: Date | null = lastCompletedAt) => ({
    provider: 'api_football',
    reason: null,
    lastCompletedAt,
    lastStartedAt,
  });

  it('measures seconds since the newest completed run against the job own thresholds', () => {
    const live = INGEST_THRESHOLDS.live!;
    expect(ingestJob('live', seen(ago(60)), NOW)).toMatchObject({
      key: 'ingest:live',
      level: 'ok',
      observed: 60,
    });
    expect(ingestJob('live', seen(ago(live.degraded)), NOW).level).toBe('degraded');
    expect(ingestJob('live', seen(ago(live.failing)), NOW).level).toBe('failing');
    // The same age is fine for an hourly job.
    expect(ingestJob('fixtures', seen(ago(live.failing)), NOW).level).toBe('ok');
  });

  it('is unknown with the reason when no source serves the job', () => {
    const reading = ingestJob(
      'lineups',
      {
        provider: null,
        reason: 'INGESTION_SOURCE=off',
        lastCompletedAt: null,
        lastStartedAt: null,
      },
      NOW,
    );
    expect(reading).toMatchObject({
      level: 'unknown',
      observed: null,
      note: 'INGESTION_SOURCE=off',
    });
  });

  it('is unknown before the first run, and failing when runs exist and none completed', () => {
    expect(ingestJob('live', seen(null, null), NOW).level).toBe('unknown');
    expect(ingestJob('live', seen(null, ago(30)), NOW).level).toBe('failing');
  });
});

describe('live_feed', () => {
  const t = LIVE_FEED_THRESHOLD;
  /** A match unchanged for `unchanged` seconds, whose live list answered 30 seconds ago. */
  const match = (
    minute: number | null,
    unchanged: number,
    over: Partial<LiveMatchSeen> = {},
  ): LiveMatchSeen => ({
    fixtureId: `f-${String(minute)}-${String(unchanged)}`,
    status: 'live',
    minute,
    changedAt: ago(unchanged),
    liveAnsweredAt: ago(30),
    ...over,
  });

  it('is ok with nothing in progress, and says so rather than measuring', () => {
    expect(liveFeed([], NOW)).toMatchObject({
      level: 'ok',
      observed: null,
      note: 'no match in progress',
    });
  });

  it('is degraded past twenty minutes and failing past forty for a match in play', () => {
    expect(liveFeed([match(63, 15 * 60), match(20, 60)], NOW).level).toBe('ok');
    expect(liveFeed([match(63, t.degraded), match(20, 60), match(71, 90)], NOW)).toMatchObject({
      level: 'degraded',
      observed: t.degraded,
      note: '3 in progress, 1 behind for 20 minutes or more',
    });
    expect(liveFeed([match(63, t.failing)], NOW).level).toBe('failing');
  });

  // Production, 2026-10-21..24: every incident was a match held at 45 through
  // the added time and the interval, 20 to 34 minutes, recovering by itself.
  it('does not fire at half-time while the provider answers', () => {
    expect(liveFeed([match(45, 34 * 60), match(70, 60)], NOW)).toMatchObject({
      level: 'ok',
      observed: 60,
      note: "2 in progress, 0 behind for 20 minutes or more (1 at half-time or another break, counted from the provider's last answer)",
    });
    // The other breaks and added time: 90 before extra time, 105, 120 before penalties.
    for (const minute of [90, 105, 120]) {
      expect(liveFeed([match(minute, 25 * 60)], NOW).level).toBe('ok');
    }
  });

  it('fires at half-time once the provider stops answering', () => {
    expect(liveFeed([match(45, 30 * 60, { liveAnsweredAt: ago(t.degraded) })], NOW)).toMatchObject({
      level: 'degraded',
      observed: t.degraded,
      note: "1 in progress, 1 behind for 20 minutes or more (1 at half-time or another break, counted from the provider's last answer)",
    });
    expect(liveFeed([match(45, 30 * 60, { liveAnsweredAt: null })], NOW).level).toBe('degraded');
  });

  // T-2022 (D-491), rev-2026-12-06-02: Rayo v Athletic, suspended since
  // October and asked by the follow-up every 15 minutes to 3 hours.
  it('does not fire for a suspended match past the window the follow-up answered, and still fires for a stall beside it', () => {
    const rayo = (answeredAgo: number | null) =>
      match(null, 2 * 24 * 60 * 60, {
        fixtureId: 'rayo',
        status: 'suspended',
        followed: true,
        liveAnsweredAt: answeredAgo === null ? null : ago(answeredAgo),
      });
    expect(liveFeed([rayo(2 * 60 * 60)], NOW).level).toBe('ok');
    // A live feed stalling the same night is still seen.
    expect(liveFeed([rayo(2 * 60 * 60), match(63, t.failing)], NOW).level).toBe('failing');
    // Unanswered for four hours, or never: the follow-up itself has stopped.
    expect(liveFeed([rayo(FOLLOWED_ANSWER_MAX_SECONDS)], NOW).level).toBe('failing');
    expect(liveFeed([rayo(null)], NOW).level).toBe('failing');
  });

  it('reads a match frozen at a stopped clock past the allowance as failing', () => {
    expect(BREAK_ALLOWANCE_SECONDS).toBe(t.failing);
    expect(liveFeed([match(45, BREAK_ALLOWANCE_SECONDS - 1)], NOW).level).toBe('ok');
    expect(liveFeed([match(45, BREAK_ALLOWANCE_SECONDS)], NOW)).toMatchObject({
      level: 'failing',
      observed: BREAK_ALLOWANCE_SECONDS,
      note: '1 in progress, 1 behind for 20 minutes or more',
    });
  });

  it('keeps a suspended match current while the provider answers, however long', () => {
    expect(liveFeed([match(67, 90 * 60, { status: 'suspended' })], NOW).level).toBe('ok');
    expect(
      liveFeed([match(67, 90 * 60, { status: 'suspended', liveAnsweredAt: null })], NOW).level,
    ).toBe('failing');
  });

  // 2026-10-24 13:07 UTC: "13 in progress, 0 unchanged for 20 minutes or more"
  // at degraded -- 1199.6 seconds rounded up to the threshold while the count
  // beside it compared exact times.
  it('never reads degraded with nobody behind', () => {
    const almost = new Date(NOW.getTime() - t.degraded * 1000 + 400);
    expect(liveFeed([match(63, 0, { changedAt: almost })], NOW)).toMatchObject({
      level: 'ok',
      observed: t.degraded - 1,
      note: '1 in progress, 0 behind for 20 minutes or more',
    });
  });
});

describe('request_budget', () => {
  it('is a percentage of the budget: 80 % degraded, 95 % failing', () => {
    expect(requestBudget({ requestsToday: 7000, budget: 10000 })).toMatchObject({
      level: 'ok',
      observed: 70,
    });
    expect(requestBudget({ requestsToday: 8000, budget: 10000 }).level).toBe('degraded');
    expect(requestBudget({ requestsToday: 9500, budget: 10000 }).level).toBe('failing');
    expect(REQUEST_BUDGET_THRESHOLD).toEqual({ unit: 'percent', degraded: 80, failing: 95 });
  });

  it('is unknown without a budget, never ok by default', () => {
    expect(requestBudget({ requestsToday: 5, budget: null })).toMatchObject({
      level: 'unknown',
      observed: null,
    });
  });
});

describe('highlightly_budget', () => {
  it('is the share of the ceiling the highlights feed and the box scores share: 80 % and 95 %', () => {
    expect(
      highlightlyBudget({ configured: true, requestsToday: 1000, budget: 5000 }),
    ).toMatchObject({ key: 'highlightly_budget', level: 'ok', observed: 20 });
    expect(highlightlyBudget({ configured: true, requestsToday: 4000, budget: 5000 }).level).toBe(
      'degraded',
    );
    expect(highlightlyBudget({ configured: true, requestsToday: 4750, budget: 5000 }).level).toBe(
      'failing',
    );
  });

  it('is ok without a key, and says why', () => {
    expect(highlightlyBudget({ configured: false })).toMatchObject({
      level: 'ok',
      observed: null,
      note: expect.stringContaining('HIGHLIGHTLY_KEY') as string,
    });
  });

  it('is unknown when the reading could not be taken', () => {
    const reading = readingsOf(
      { ...observationsForBudget(), highlightly: { unreadable: 'boom' } },
      new Map(),
      new Date('2026-10-20T12:00:00Z'),
      [],
    ).find((r) => r.key === 'highlightly_budget');
    expect(reading).toMatchObject({ level: 'unknown', note: 'boom', observed: null });
  });
});

describe('highlightly_refused (T-1855)', () => {
  const NOW_R = new Date('2026-11-16T18:00:00Z');
  const since = (hours: number) => new Date(NOW_R.getTime() - hours * 3600 * 1000);

  it('is ok while Highlightly answers, whatever our own count', () => {
    expect(highlightlyRefused({ configured: true, refusedSince: null }, NOW_R)).toMatchObject({
      key: 'highlightly_refused',
      level: 'ok',
      observed: 0,
    });
    expect(highlightlyRefused({ configured: true }, NOW_R).level).toBe('ok');
  });

  it('is degraded from the first refusal and failing after twelve hours of them', () => {
    expect(highlightlyRefused({ configured: true, refusedSince: NOW_R }, NOW_R)).toMatchObject({
      level: 'degraded',
      observed: 1,
    });
    const day = highlightlyRefused({ configured: true, refusedSince: since(11) }, NOW_R);
    expect(day).toMatchObject({ level: 'degraded', observed: 11 * 3600 });
    expect(day.note).toContain('2026-11-16T07:00:00.000Z');
    expect(highlightlyRefused({ configured: true, refusedSince: since(12) }, NOW_R).level).toBe(
      'failing',
    );
  });

  it('is ok without a key, and unknown when the reading could not be taken', () => {
    expect(highlightlyRefused({ configured: false }, NOW_R)).toMatchObject({
      level: 'ok',
      observed: null,
      note: expect.stringContaining('HIGHLIGHTLY_KEY') as string,
    });
    const reading = readingsOf(
      { ...observationsForBudget(), highlightly: { unreadable: 'boom' } },
      new Map(),
      NOW_R,
      [],
    ).find((r) => r.key === 'highlightly_refused');
    expect(reading).toMatchObject({ level: 'unknown', note: 'boom', observed: null });
  });

  it('keeps the last reading through a restart until Highlightly is heard again: no false recovery', () => {
    const before = {
      level: 'failing' as const,
      since: since(2),
      observed: 14 * 3600,
    };
    const held = highlightlyRefused(
      { configured: true, heard: false, refusedSince: null },
      NOW_R,
      before,
    );
    expect(held).toMatchObject({ level: 'failing', observed: 14 * 3600 });
    expect(
      step({ key: 'highlightly_refused', incidentId: 7, ...before }, held, NOW_R).event,
    ).toBeNull();
    expect(
      highlightlyRefused({ configured: true, heard: false, refusedSince: null }, NOW_R).level,
    ).toBe('ok');
  });

  it('readingsOf hands the stored condition on, so a restart reads no recovery end to end', () => {
    const stored: StoredCondition = {
      key: 'highlightly_refused',
      level: 'failing',
      since: since(2),
      observed: 14 * 3600,
      incidentId: 7,
    };
    const reading = readingsOf(
      {
        ...observationsForBudget(),
        highlightly: {
          configured: true,
          requestsToday: 0,
          budget: 5000,
          heard: false,
          refusedSince: null,
        },
      },
      new Map([['highlightly_refused', stored]]),
      NOW_R,
      [],
    ).find((r) => r.key === 'highlightly_refused');
    expect(reading).toMatchObject({ level: 'failing', observed: 14 * 3600 });
    expect(step(stored, reading!, NOW_R).event).toBeNull();
  });

  it('dates a refusal seen again after a restart from the stored incident, so the clock goes on', () => {
    const degraded = { level: 'degraded' as const, since: since(11), observed: 3600 };
    const again = highlightlyRefused(
      { configured: true, heard: true, refusedSince: since(0.5) },
      NOW_R,
      degraded,
    );
    expect(again).toMatchObject({ level: 'degraded', observed: 11 * 3600 });
    expect(
      highlightlyRefused(
        { configured: true, heard: true, refusedSince: since(0.5) },
        new Date(NOW_R.getTime() + 3600 * 1000),
        degraded,
      ).level,
    ).toBe('failing');
    const failing = { level: 'failing' as const, since: since(3), observed: 15 * 3600 };
    expect(
      highlightlyRefused(
        { configured: true, heard: true, refusedSince: since(0.5) },
        NOW_R,
        failing,
      ).observed,
    ).toBe(15 * 3600);
    // an answer in between ends it: a later refusal starts its own clock
    const ok = { level: 'ok' as const, since: since(1), observed: 0 };
    expect(
      highlightlyRefused({ configured: true, heard: true, refusedSince: since(0.5) }, NOW_R, ok),
    ).toMatchObject({ level: 'degraded', observed: 1800 });
  });

  it('reads the refusal the quota passes on, beside the budget it leaves untouched', () => {
    const readings = readingsOf(
      {
        ...observationsForBudget(),
        highlightly: { configured: true, requestsToday: 2, budget: 5000, refusedSince: since(200) },
      },
      new Map(),
      NOW_R,
      [],
    );
    expect(readings.find((r) => r.key === 'highlightly_budget')?.level).toBe('ok');
    expect(readings.find((r) => r.key === 'highlightly_refused')?.level).toBe('failing');
  });
});

function observationsForBudget(): Observations {
  return {
    ingest: [],
    live: [],
    budget: { requestsToday: 0, budget: 100 },
    queues: [],
    model: { configured: false },
    delivery: { email: { configured: false }, push: { configured: false } },
    dataQuality: { open: 0, sweptAt: null },
    backups: { backup: NONE, drill: NONE },
  };
}

describe('api_football_refused (T-1997)', () => {
  // 2026-11-21, finding ops-2026-11-22-02: every request refused from 10:30 UTC.
  const NOW_R = new Date('2026-11-21T20:00:00Z');
  const since = (minutes: number) => new Date(NOW_R.getTime() - minutes * 60_000);
  const serving = { configured: true as const, heard: true, refusedSince: null, budget: 70000 };

  it('is degraded from the first refusal and failing after fifteen minutes, the live job’s own', () => {
    expect(API_FOOTBALL_REFUSED_THRESHOLD).toEqual({ unit: 'seconds', degraded: 1, failing: 900 });
    expect(apiFootballRefused(serving, NOW_R)).toMatchObject({
      key: 'api_football_refused',
      level: 'ok',
      observed: 0,
    });
    expect(apiFootballRefused({ ...serving, refusedSince: NOW_R }, NOW_R)).toMatchObject({
      level: 'degraded',
      observed: 1,
    });
    expect(apiFootballRefused({ ...serving, refusedSince: since(14) }, NOW_R).level).toBe(
      'degraded',
    );
    const day = apiFootballRefused({ ...serving, refusedSince: since(570) }, NOW_R);
    expect(day).toMatchObject({ level: 'failing', observed: 570 * 60 });
    expect(day.note).toContain('since 2026-11-21T10:30:00.000Z');
  });

  it('says how the allowance the provider reports compares with our ceiling', () => {
    const above = apiFootballRefused(
      {
        ...serving,
        dailyLimit: 10_400,
        remainingToday: 0,
        reportedAt: new Date('2026-11-21T10:29:00Z'),
      },
      NOW_R,
    );
    expect(above.note).toContain('daily allowance of 10400, 0 left at 2026-11-21T10:29:00.000Z');
    expect(above.note).toContain(
      "our ceiling API_FOOTBALL_DAILY_BUDGET is 70000, ABOVE the provider's allowance: the provider refuses first, by 59600 requests",
    );
    // The comparison is said, not scored: the level stays the refusal's.
    expect(above.level).toBe('ok');
    expect(apiFootballRefused({ ...serving, dailyLimit: 75_000 }, NOW_R).note).toContain(
      'our ceiling API_FOOTBALL_DAILY_BUDGET is 70000, within it',
    );
    expect(
      apiFootballRefused({ ...serving, budget: null, dailyLimit: 75_000 }, NOW_R).note,
    ).toContain(
      'no ceiling of our own is set (API_FOOTBALL_DAILY_BUDGET), so its allowance is the only limit',
    );
    expect(apiFootballRefused(serving, NOW_R).note).toContain(
      'API-Football has not reported its daily allowance since the api started',
    );
  });

  it('is ok where API-Football is not the source, and unknown when the reading failed', () => {
    expect(apiFootballRefused({ configured: false }, NOW_R)).toMatchObject({
      level: 'ok',
      observed: null,
      note: expect.stringContaining('INGESTION_SOURCE') as string,
    });
    const reading = readingsOf(
      { ...observationsForBudget(), apiFootball: { unreadable: 'boom' } },
      new Map(),
      NOW_R,
      [],
    ).find((r) => r.key === 'api_football_refused');
    expect(reading).toMatchObject({ level: 'unknown', note: 'boom', observed: null });
  });

  it('keeps the last reading through a restart, and dates a renewed refusal from the stored one', () => {
    const stored: StoredCondition = {
      key: 'api_football_refused',
      level: 'failing',
      since: since(60),
      observed: 75 * 60,
      incidentId: 9,
    };
    const held = readingsOf(
      { ...observationsForBudget(), apiFootball: { ...serving, heard: false } },
      new Map([['api_football_refused', stored]]),
      NOW_R,
      [],
    ).find((r) => r.key === 'api_football_refused');
    expect(held).toMatchObject({ level: 'failing', observed: 75 * 60 });
    expect(step(stored, held!, NOW_R).event).toBeNull();
    // failing since 60 minutes ago implies a refusal from 75 minutes ago
    expect(apiFootballRefused({ ...serving, refusedSince: since(1) }, NOW_R, stored).observed).toBe(
      75 * 60,
    );
  });

  it('is unknown, not ok, until the provider is first heard, unless a refusal is on record', () => {
    const unheard = { ...serving, heard: false };
    // The first deploy: nothing stored yet.
    expect(apiFootballRefused(unheard, NOW_R)).toMatchObject({ level: 'unknown', observed: null });
    // A restart after a quiet day: not heard is not ok either, and it raises nothing.
    const ok: StoredCondition = {
      key: 'api_football_refused',
      level: 'ok',
      since: since(600),
      observed: 0,
      incidentId: null,
    };
    const after = apiFootballRefused(unheard, NOW_R, ok);
    expect(after).toMatchObject({ level: 'unknown', observed: null });
    expect(isAlert(step(ok, after, NOW_R).event!.kind)).toBe(false);
    // Heard again and serving: ok, and still no alert.
    const heard = apiFootballRefused(serving, NOW_R);
    expect(step({ ...ok, level: 'unknown' }, heard, NOW_R).event?.kind).toBe('observable');
  });
});

describe('forecast_gap (T-1997)', () => {
  const healthy = { configured: true as const, ok: true as const };

  it('counts covered matches in the next 48 hours without a forecast: one degraded, three failing', () => {
    expect(FORECAST_GAP_THRESHOLD).toEqual({ unit: 'count', degraded: 1, failing: 3 });
    expect(forecastGap({ gap: 0, firstKickoff: null, later: 0 }, healthy)).toMatchObject({
      key: 'forecast_gap',
      level: 'ok',
      observed: 0,
    });
    const one = forecastGap(
      { gap: 1, firstKickoff: new Date('2026-12-01T19:45:00Z'), later: 4 },
      healthy,
    );
    expect(one).toMatchObject({ level: 'degraded', observed: 1 });
    expect(one.note).toContain('the first at 2026-12-01T19:45:00.000Z');
    expect(one.note).toContain('4 more from 48 hours to 7 days ahead');
    expect(one.note).not.toContain('could not answer');
    // An outage's leftovers are named, so the alert days later is traced to it.
    expect(
      forecastGap({ gap: 2, firstKickoff: NOW, unreachable: 2, later: 0 }, healthy).note,
    ).toContain(
      '2 of them asked while the model could not answer, and not asked again since (re-ask: docs/19-launch-runbook.md, section 7)',
    );
    expect(forecastGap({ gap: 3, firstKickoff: NOW, later: 0 }, healthy).level).toBe('failing');
  });

  it('is unknown, not a second alert, while the model service is down or absent', () => {
    expect(
      forecastGap(
        { gap: 12, firstKickoff: NOW, later: 0 },
        { configured: true, ok: false, reason: 'timeout' },
      ),
    ).toMatchObject({
      level: 'unknown',
      observed: null,
      note: expect.stringContaining('model_service') as string,
    });
    expect(forecastGap({ gap: 12, firstKickoff: NOW, later: 0 }, { configured: false }).level).toBe(
      'unknown',
    );
  });

  it('reads through readingsOf beside the model service, and unknown when unread', () => {
    const base = { ...observationsForBudget(), model: healthy };
    const read = (over: Partial<Observations>) =>
      readingsOf({ ...base, ...over }, new Map(), NOW, []).find((r) => r.key === 'forecast_gap');
    expect(read({ forecastGap: { gap: 2, firstKickoff: NOW, later: 0 } })).toMatchObject({
      level: 'degraded',
      observed: 2,
    });
    expect(read({})).toMatchObject({ level: 'unknown', note: 'the forecast gap was not read' });
    expect(
      read({ forecastGap: { unreadable: 'relation "forecast" does not exist' } }),
    ).toMatchObject({ level: 'unknown', note: 'relation "forecast" does not exist' });
  });
});

describe('moderation_waiting (T-1997)', () => {
  it('ages the oldest open report: degraded at 12 hours, failing at 48', () => {
    expect(MODERATION_WAITING_THRESHOLD).toEqual({
      unit: 'seconds',
      degraded: 12 * 3600,
      failing: 48 * 3600,
    });
    expect(moderationWaiting({ open: 0, waiting: 0, oldestAt: null }, NOW)).toMatchObject({
      key: 'moderation_waiting',
      level: 'ok',
      observed: 0,
      note: 'no report is waiting',
    });
    expect(moderationWaiting({ open: 2, waiting: 0, oldestAt: ago(3600) }, NOW)).toMatchObject({
      level: 'ok',
      observed: 3600,
    });
    const half = moderationWaiting({ open: 3, waiting: 1, oldestAt: ago(12 * 3600) }, NOW);
    expect(half).toMatchObject({ level: 'degraded', observed: 12 * 3600 });
    expect(half.note).toBe(
      '3 open reports about members or groups, 1 waiting more than 12 hours; the oldest was filed 2026-09-28T00:00:00.000Z (/admin/moderation)',
    );
    expect(moderationWaiting({ open: 1, waiting: 1, oldestAt: ago(48 * 3600) }, NOW).level).toBe(
      'failing',
    );
  });

  it('a raised wait is an alert, so it reaches an administrator like every other condition', () => {
    const reading = moderationWaiting({ open: 1, waiting: 1, oldestAt: ago(13 * 3600) }, NOW);
    const first = step(null, reading, NOW);
    expect(first.event).toMatchObject({ kind: 'raised' });
    expect(isAlert(first.event!.kind)).toBe(true);
  });

  it('is unknown with the reason when the queue cannot be read', () => {
    const reading = readingsOf(
      { ...observationsForBudget(), moderation: { unreadable: 'permission denied' } },
      new Map(),
      NOW,
      [],
    ).find((r) => r.key === 'moderation_waiting');
    expect(reading).toMatchObject({ level: 'unknown', observed: null, note: 'permission denied' });
  });
});

describe('backup_size (T-1997)', () => {
  const size = (gb: number, hoursAgo = 6) => ({ bytes: gb * 1e9, at: ago(hoursAgo * 3600) });

  it('measures the remote against its 10 GB cap: degraded at 80 %, failing at 90 %', () => {
    expect(BACKUP_REMOTE_CAP_BYTES).toBe(10_000_000_000);
    expect(BACKUP_SIZE_THRESHOLD).toEqual({ unit: 'percent', degraded: 80, failing: 90 });
    const today = backupSize(size(7.52), NOW);
    expect(today).toMatchObject({ key: 'backup_size', level: 'ok', observed: 75.2 });
    expect(today.note).toBe(
      "7.52 GB of the off-provider remote's 10 GB cap, measured by the backup of 2026-09-28T06:00:00.000Z",
    );
    expect(backupSize(size(8), NOW).level).toBe('degraded');
    expect(backupSize(size(9.2), NOW)).toMatchObject({ level: 'failing', observed: 92 });
  });

  it('is unknown with nothing recorded, an unreadable record, or a size older than a late backup', () => {
    expect(backupSize(null, NOW)).toMatchObject({
      level: 'unknown',
      note: expect.stringContaining('no backup has recorded the off-provider size') as string,
    });
    expect(backupSize(undefined, NOW).level).toBe('unknown');
    const stale = backupSize(size(9.5, BACKUP_THRESHOLD.failing / 3600 + 1), NOW);
    expect(stale).toMatchObject({ level: 'unknown', observed: null });
    expect(stale.note).toContain('9.50 GB, was measured 51 hours ago');
  });

  it('reads the size the backup record carries, and the backup view’s reason when unreadable', () => {
    const readings = (backups: Observations['backups']) =>
      readingsOf({ ...observationsForBudget(), backups }, new Map(), NOW, []).find(
        (r) => r.key === 'backup_size',
      );
    expect(readings({ backup: NONE, drill: NONE, size: size(8.5) })).toMatchObject({
      level: 'degraded',
      observed: 85,
    });
    expect(readings({ unreadable: 'connection refused' })).toMatchObject({
      level: 'unknown',
      note: 'connection refused',
    });
  });
});

describe('server_cpu, server_memory, server_disk (T-2274)', () => {
  const seen = (over = {}) => ({
    samples: 10,
    newestAt: ago(30),
    cpuFloor: 40,
    memoryFloor: 60,
    disk: 52.44,
    ...over,
  });
  const levels = (over = {}) =>
    Object.fromEntries(serverReadings(seen(over), NOW).map((r) => [r.key, r.level]));

  it('judges the share that lasted ten minutes, and the disk as it is now', () => {
    expect(levels()).toEqual({ server_cpu: 'ok', server_memory: 'ok', server_disk: 'ok' });
    expect(levels({ cpuFloor: 96, memoryFloor: 86, disk: 90 })).toEqual({
      server_cpu: 'failing',
      server_memory: 'degraded',
      server_disk: 'failing',
    });
    expect(serverReadings(seen(), NOW).find((r) => r.key === 'server_disk')?.observed).toBe(52.4);
  });

  it('is unknown, never healthy, without fresh or enough samples', () => {
    const none = { server_cpu: 'unknown', server_memory: 'unknown', server_disk: 'unknown' };
    expect(levels({ newestAt: null })).toEqual(none);
    expect(levels({ newestAt: ago(181) })).toEqual(none);
    expect(levels({ samples: 7 })).toEqual({ ...none, server_disk: 'ok' });
    expect(levels({ cpuFloor: null })).toMatchObject({
      server_cpu: 'unknown',
      server_memory: 'ok',
    });
    expect(serverReadings({ unreadable: 'connection refused' }, NOW)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'server_cpu',
          level: 'unknown',
          note: 'connection refused',
        }),
      ]),
    );
  });
});

describe('jobs:<queue>', () => {
  it('counts failed jobs in the last hour: one degraded, three failing', () => {
    expect(queueFailures('ingestion', { failedLastHour: 0 }).level).toBe('ok');
    expect(queueFailures('ingestion', { failedLastHour: 1 }).level).toBe('degraded');
    expect(queueFailures('news', { failedLastHour: 3 })).toMatchObject({
      key: 'jobs:news',
      level: 'failing',
      observed: 3,
      threshold: QUEUE_FAILURE_THRESHOLD,
    });
  });

  it('is unknown when the queue could not be read', () => {
    expect(queueFailures('news', { unreadable: 'REDIS_URL is not set' })).toMatchObject({
      level: 'unknown',
      note: 'REDIS_URL is not set',
    });
  });

  // T-2266: a daily job that failed read "recovered" an hour later, with nothing run since.
  it('keeps a slow schedule failed until a later run works', () => {
    const now = new Date('2026-12-22T12:00:00Z');
    const day = 25 * 3600_000;
    const at = (iso: string, name = 'flags') => ({ name, finishedOn: Date.parse(iso) });
    const failure = at('2026-12-22T04:20:09Z');
    const before = at('2026-12-21T04:20:05Z');
    expect(standingFailures([failure], [before], now, day)).toBe(1);
    expect(standingFailures([failure], [at('2026-12-22T09:00:00Z'), before], now, day)).toBe(0);
    // Another job's success says nothing of this one; nothing stands past its time.
    expect(standingFailures([failure], [at('2026-12-22T09:00:00Z', 'other')], now, day)).toBe(1);
    expect(standingFailures([failure], [], new Date('2026-12-23T06:00:00Z'), day)).toBe(0);

    expect(queueFailures('contributor-flags', { failedLastHour: 0, standing: 1 })).toMatchObject({
      level: 'degraded',
      observed: 1,
    });
    expect(queueFailures('contributor-flags', { failedLastHour: 0, standing: 0 }).level).toBe('ok');
    // An hourly or busier queue is judged by its last hour, as before.
    expect(queueFailures('news', { failedLastHour: 0, standing: null }).level).toBe('ok');
  });
});

describe('db_pool_wait (T-2087)', () => {
  // 2026-12-10 17:50-18:07 UTC: `live` failed 74 times with pg's pool timeout
  // while the provider answered (D-508).
  it('counts pool waits apart: one degraded, five failing, summed over the queues', () => {
    expect(poolWait([{ queue: 'ingestion-live', poolWaitLastHour: 0 }]).level).toBe('ok');
    expect(poolWait([{ queue: 'ingestion-live', poolWaitLastHour: 1 }]).level).toBe('degraded');
    expect(
      poolWait([
        { queue: 'ingestion-live', poolWaitLastHour: 3 },
        { queue: 'ingestion', poolWaitLastHour: 2 },
        { queue: 'news', failedLastHour: 4 } as never,
      ]),
    ).toMatchObject({
      key: 'db_pool_wait',
      level: 'failing',
      observed: 5,
      threshold: POOL_WAIT_THRESHOLD,
      note: expect.stringContaining('ingestion-live 3, ingestion 2') as string,
    });
  });

  it('reads the queues it could read, and is unknown only when none was', () => {
    expect(
      poolWait([
        { queue: 'news', unreadable: 'REDIS_URL is not set' },
        { queue: 'ingestion-live', poolWaitLastHour: 1 },
      ]),
    ).toMatchObject({ level: 'degraded', observed: 1 });
    expect(poolWait([{ queue: 'news', unreadable: 'REDIS_URL is not set' }])).toMatchObject({
      level: 'unknown',
      observed: null,
      note: 'REDIS_URL is not set',
    });
  });

  it("takes a job's failed reason for a pool wait only on pg's exact words", () => {
    expect(isConnectionWaitMessage('timeout exceeded when trying to connect')).toBe(true);
    expect(isConnectionWaitMessage('Connection terminated due to connection timeout')).toBe(true);
    expect(isConnectionWaitMessage('timeout expired')).toBe(true);
    // A provider's own timeout is a real live failure and stays on jobs:<queue>.
    expect(isConnectionWaitMessage('API-Football request timed out after 10000 ms')).toBe(false);
    expect(isConnectionWaitMessage('store failed: timeout exceeded when trying to connect')).toBe(
      false,
    );
    expect(isConnectionWaitMessage(undefined)).toBe(false);
    expect(isConnectionWaitMessage(null)).toBe(false);
  });

  it('leaves real live failures on jobs:<queue> and moves only the pool waits', () => {
    const readings = readingsOf(
      {
        ...observationsForBudget(),
        queues: [
          { queue: 'ingestion-live', failedLastHour: 3, poolWaitLastHour: 74 },
          { queue: 'ingestion', failedLastHour: 0, poolWaitLastHour: 20 },
        ],
      },
      new Map(),
      new Date('2026-12-10T18:07:00Z'),
      [],
    );
    expect(readings.find((r) => r.key === 'jobs:ingestion-live')).toMatchObject({
      level: 'failing',
      observed: 3,
      note: expect.stringContaining('74 more') as string,
    });
    expect(readings.find((r) => r.key === 'jobs:ingestion')).toMatchObject({
      level: 'ok',
      observed: 0,
    });
    expect(readings.find((r) => r.key === 'db_pool_wait')).toMatchObject({
      level: 'failing',
      observed: 94,
    });
  });

  it('a queue observed before T-2087 (no pool-wait count) reads as none', () => {
    const readings = readingsOf(
      { ...observationsForBudget(), queues: [{ queue: 'ingestion', failedLastHour: 1 }] },
      new Map(),
      new Date('2026-12-10T18:07:00Z'),
      [],
    );
    expect(readings.find((r) => r.key === 'jobs:ingestion')?.level).toBe('degraded');
    expect(readings.find((r) => r.key === 'db_pool_wait')).toMatchObject({
      level: 'ok',
      observed: 0,
    });
  });
});

describe('model_service', () => {
  it('counts consecutive failed checks: one degraded, three failing, and an answer resets it', () => {
    const failed = {
      configured: true as const,
      ok: false as const,
      reason: 'unreachable: refused',
    };
    const first = modelService(failed, null);
    expect(first).toMatchObject({ level: 'degraded', observed: 1, note: 'unreachable: refused' });
    expect(modelService(failed, 2)).toMatchObject({ level: 'failing', observed: 3 });
    expect(modelService({ configured: true, ok: true }, 5)).toMatchObject({
      level: 'ok',
      observed: 0,
    });
    expect(MODEL_SERVICE_THRESHOLD.failing).toBe(3);
  });

  it('is unknown when the deployment has no model service', () => {
    expect(modelService({ configured: false }, null).level).toBe('unknown');
  });
});

describe('elo_source (T-920, D-111)', () => {
  const DAY = 24 * 60 * 60;
  const failingSince = (seconds: number, succeeded: boolean) => ({
    source: {
      refresh: true,
      state: 'recorded' as const,
      last_succeeded_day: succeeded ? '2026-09-24' : null,
      last_error: "HTTPStatusError: Server error '502 Bad Gateway'",
      last_error_at: '2026-09-28T06:00:12.000Z',
      unanswered_since: ago(seconds).toISOString(),
      detail: null,
    },
  });

  it('is degraded after three days without an answer, failing after fourteen', () => {
    expect(eloSource(failingSince(3 * DAY - 60, true), NOW).level).toBe('ok');
    const degraded = eloSource(failingSince(3 * DAY, true), NOW);
    expect(degraded).toMatchObject({ key: 'elo_source', level: 'degraded', observed: 3 * DAY });
    expect(degraded.note).toContain('Club Elo last answered for 2026-09-24');
    expect(degraded.note).toContain('last error 2026-09-28 06:00 UTC');
    expect(degraded.note).toContain('502 Bad Gateway');
    expect(eloSource(failingSince(14 * DAY, true), NOW).level).toBe('failing');
    expect(ELO_SOURCE_THRESHOLD.degraded).toBe(3 * DAY);
  });

  it('counts from the first failed ask when the source never answered', () => {
    const reading = eloSource(failingSince(4 * DAY, false), NOW);
    expect(reading).toMatchObject({ level: 'degraded' });
    expect(reading.note).toContain('never answered');
  });

  it('is ok when the source is retired on purpose, unknown when it cannot be judged', () => {
    const off = failingSince(30 * DAY, false);
    expect(eloSource({ source: { ...off.source, refresh: false } }, NOW)).toMatchObject({
      level: 'ok',
      observed: null,
    });
    expect(eloSource({ configured: false }, NOW).level).toBe('unknown');
    expect(eloSource({ unreadable: 'unreachable: refused' }, NOW).level).toBe('unknown');
    expect(eloSource({ source: null }, NOW).level).toBe('unknown');
    const never = { ...off.source, unanswered_since: null };
    expect(eloSource({ source: never }, NOW).level).toBe('unknown');
    const blind = { ...off.source, state: 'unreadable' as const, detail: 'connection refused' };
    expect(eloSource({ source: blind }, NOW)).toMatchObject({ level: 'unknown' });
  });

  it('a loader failing for days raises one incident, however many ticks see it, and recovers once', () => {
    // The health check every minute, over four days of 502s: one raised
    // event, then the same level again and again, which is no event (D-095).
    let previous: StoredCondition | null = null;
    const events: string[] = [];
    for (let minute = 0; minute <= 4 * 24 * 60; minute += 30) {
      const at = new Date(NOW.getTime() + minute * 60_000);
      const reading = eloSource(failingSince(3 * DAY - 3600 + minute * 60, true), at);
      const next = step(previous, reading, at);
      if (next.event !== null) events.push(next.event.kind);
      previous = {
        key: 'elo_source',
        level: next.level,
        since: next.since,
        observed: reading.observed,
        incidentId: next.incident === 'new' ? 1 : next.incident,
      };
    }
    expect(events).toEqual(['raised']);
    // Club Elo answers again: the count restarts from the new success.
    const answered = eloSource(failingSince(60, true), NOW);
    expect(step(previous, answered, NOW).event?.kind).toBe('recovered');
  });
});

describe('delivery:<channel>', () => {
  it('is unknown for a channel with no provider', () => {
    expect(deliveryChannel('email', { configured: false })).toMatchObject({
      key: 'delivery:email',
      level: 'unknown',
    });
  });

  it('does not judge fewer than three deliveries', () => {
    expect(deliveryChannel('push', { configured: true, sent: 0, failed: 2 })).toMatchObject({
      level: 'ok',
      observed: null,
    });
  });

  it('is the failed share: a quarter degraded, three quarters failing', () => {
    expect(deliveryChannel('push', { configured: true, sent: 9, failed: 1 }).level).toBe('ok');
    expect(deliveryChannel('push', { configured: true, sent: 3, failed: 1 })).toMatchObject({
      level: 'degraded',
      observed: 25,
    });
    expect(deliveryChannel('push', { configured: true, sent: 1, failed: 3 }).level).toBe('failing');
    expect(DELIVERY_THRESHOLD.unit).toBe('percent');
  });
});

describe('delivery:<channel> with hysteresis (T-1967)', () => {
  type Attempt = { at: Date; outcome: 'sent' | 'failed'; account?: boolean };
  const T0 = new Date('2026-11-20T00:00:00Z');
  const at = (minutes: number): Date => new Date(T0.getTime() + minutes * 60_000);
  const failing = (incidentId: number | null = 7) => ({
    level: 'failing' as const,
    observed: 100,
    incidentId,
  });

  /** What the probe reads at `now` from these attempts: the store's query, in memory. */
  function seenAt(
    attempts: readonly Attempt[],
    now: Date,
  ): Extract<DeliverySeen, { configured: true }> {
    const age = (a: Attempt) => now.getTime() - a.at.getTime();
    const past = attempts.filter((a) => age(a) >= 0);
    const hour = past.filter((a) => age(a) <= 3600_000);
    const day = past
      .filter((a) => age(a) <= 24 * 3600_000)
      .sort((a, b) => b.at.getTime() - a.at.getTime());
    return {
      configured: true,
      sent: hour.filter((a) => a.outcome === 'sent').length,
      failed: hour.filter((a) => a.outcome === 'failed').length,
      recent: day.slice(0, DELIVERY_RECENT_KEPT).map((a) => a.outcome),
      accountMailFailing: day.find((a) => a.account === true)?.outcome === 'failed',
    };
  }

  /**
   * A tick a minute through the transition rule, as the service runs it, and
   * the alerts it sends. `legacy` reads the way the condition did before:
   * the hour alone, no stored state.
   */
  function alertsOver(
    attempts: readonly Attempt[],
    minutes: number,
    legacy = false,
  ): { kind: string; minute: number }[] {
    let stored: StoredCondition | null = null;
    let incidents = 0;
    const alerts: { kind: string; minute: number }[] = [];
    for (let minute = 0; minute <= minutes; minute += 1) {
      const now = at(minute);
      const seen = seenAt(attempts, now);
      const reading: Reading = legacy
        ? deliveryChannel('email', { ...seen, recent: [], accountMailFailing: false })
        : deliveryChannel('email', seen, stored);
      const next = step(stored, reading, now);
      if (next.event !== null && isAlert(next.event.kind)) {
        alerts.push({ kind: next.event.kind, minute });
      }
      stored = {
        key: reading.key,
        level: next.level,
        since: next.since,
        observed: reading.observed,
        incidentId: next.incident === 'new' ? (incidents += 1) : next.incident,
      };
    }
    return alerts;
  }

  it('a seeded run of three failures in a row and a week of them raises one alert and one recovery', () => {
    // The week of ops-2026-11-27-01: every evening three failures in half an
    // hour, two stragglers a day, the provider never fixed; then three sends.
    const attempts: Attempt[] = [];
    const DAY = 24 * 60;
    for (let day = 0; day < 7; day += 1) {
      for (const minute of [18 * 60 + 10, 18 * 60 + 20, 18 * 60 + 30, 2 * 60, 10 * 60]) {
        attempts.push({ at: at(day * DAY + minute), outcome: 'failed' });
      }
    }
    const fixed = 7 * DAY + 9 * 60;
    for (const minute of [0, 40, 80]) attempts.push({ at: at(fixed + minute), outcome: 'sent' });

    const alerts = alertsOver(attempts, fixed + 120);
    // Raised at the third failure in a row (the first evening's first one),
    // held through the week, recovered at the third send in a row.
    expect(alerts).toEqual([
      { kind: 'raised', minute: 18 * 60 + 10 },
      { kind: 'recovered', minute: fixed + 80 },
    ]);
    // Read the old way, the same week is a raise and a recovery every evening.
    const legacy = alertsOver(attempts, fixed + 120, true);
    expect(legacy.filter((a) => a.kind === 'raised')).toHaveLength(7);
    expect(legacy.filter((a) => a.kind === 'recovered')).toHaveLength(7);
  });

  it('three failures in a row raise failing however spread over the day', () => {
    expect(
      deliveryChannel('email', {
        configured: true,
        sent: 0,
        failed: 1,
        recent: ['failed', 'failed', 'failed', 'sent'],
      }),
    ).toMatchObject({
      level: 'failing',
      observed: 100,
      note: 'the newest 3 deliveries failed in a row (1 in the last hour)',
    });
  });

  it('too few to judge is not a recovery after a failing state', () => {
    const held = deliveryChannel(
      'email',
      { configured: true, sent: 0, failed: 2, recent: ['failed', 'failed', 'sent'] },
      failing(),
    );
    expect(held).toMatchObject({ level: 'failing', observed: 100 });
    expect(held.note).toBe(
      '2 deliveries in the last hour, too few to judge; held until 3 in a row are sent',
    );
    expect(
      step({ key: 'delivery:email', since: at(0), ...failing() }, held, at(60)).event,
    ).toBeNull();
    // Two sends in a row are not yet three.
    expect(
      deliveryChannel(
        'email',
        { configured: true, sent: 2, failed: 0, recent: ['sent', 'sent', 'failed'] },
        failing(),
      ).level,
    ).toBe('failing');
  });

  it('recovers on three sends in a row, or on an hour with three or more and few failed', () => {
    expect(
      deliveryChannel(
        'email',
        { configured: true, sent: 1, failed: 0, recent: ['sent', 'sent', 'sent', 'failed'] },
        failing(),
      ),
    ).toMatchObject({
      level: 'ok',
      observed: 0,
      note: 'the newest 3 deliveries were sent in a row',
    });
    expect(
      deliveryChannel(
        'email',
        { configured: true, sent: 9, failed: 1, recent: ['sent', 'failed'] },
        failing(),
      ).level,
    ).toBe('ok');
  });

  it('a failing sign-up, verification or reset mail keeps an open incident from recovering', () => {
    const account = {
      configured: true as const,
      sent: 5,
      failed: 0,
      recent: ['sent', 'sent', 'sent', 'sent', 'sent'] as const,
      accountMailFailing: true,
    };
    const held = deliveryChannel('email', account, failing());
    expect(held.level).toBe('failing');
    expect(held.note).toBe(
      '0 of 5 deliveries failed in the last hour; held until 3 in a row are sent; the newest sign-up, verification or reset mail failed',
    );
    expect(
      deliveryChannel('email', { ...account, sent: 1, recent: ['sent', 'sent', 'sent'] }, failing())
        .level,
    ).toBe('failing');
    // With nothing open it is stated, not raised on one member's mail.
    const quiet = deliveryChannel('email', { ...account, sent: 1, recent: ['sent'] });
    expect(quiet).toMatchObject({ level: 'ok' });
    expect(quiet.note).toContain('the newest sign-up, verification or reset mail failed');
  });

  it('a condition that could not be read keeps its incident open as unknown', () => {
    expect(
      deliveryChannel(
        'push',
        { configured: true, sent: 0, failed: 0, recent: [] },
        { level: 'unknown', observed: null, incidentId: 4 },
      ),
    ).toMatchObject({ level: 'unknown', observed: null });
  });

  it('readingsOf hands the stored condition on: a quiet hour after failures reads no recovery', () => {
    const stored: StoredCondition = {
      key: 'delivery:email',
      since: at(0),
      ...failing(),
    };
    const reading = readingsOf(
      {
        ...observationsForBudget(),
        delivery: {
          email: { configured: true, sent: 0, failed: 2, recent: ['failed', 'failed'] },
          push: { configured: false },
        },
      },
      new Map([['delivery:email', stored]]),
      at(60),
      [],
    ).find((r) => r.key === 'delivery:email');
    expect(reading?.level).toBe('failing');
  });
});

const NONE: RunRecord = { lastSucceededAt: null, newest: null };
const passed = (at: Date): RunRecord => ({
  lastSucceededAt: at,
  newest: { at, ok: true, detail: null },
});

describe('backup', () => {
  it('is unknown when the record cannot be read, or nothing was ever recorded here', () => {
    expect(backup(undefined, NOW)).toMatchObject({ level: 'unknown', observed: null });
    expect(backup(NONE, NOW)).toMatchObject({ level: 'unknown', observed: null });
    expect(backup(NONE, NOW).note).toMatch(/fmip-backup\.timer/);
  });

  it('is measured from the newest successful backup: 26 hours degraded, 50 failing', () => {
    expect(backup(passed(ago(3600)), NOW)).toMatchObject({ level: 'ok', observed: 3600 });
    expect(backup(passed(ago(BACKUP_THRESHOLD.degraded)), NOW).level).toBe('degraded');
    expect(backup(passed(ago(BACKUP_THRESHOLD.failing)), NOW).level).toBe('failing');
  });

  it('is failing when runs are on record and none succeeded', () => {
    const seen: RunRecord = {
      lastSucceededAt: null,
      newest: { at: ago(60), ok: false, detail: 'backup.sh stopped with status 1 during: pg_dump' },
    };
    expect(backup(seen, NOW)).toMatchObject({ level: 'failing', observed: null });
    expect(backup(seen, NOW).note).toMatch(/pg_dump/);
  });

  it('a newest run that failed is degraded at once, not when the age catches up (T-805)', () => {
    const seen = (lastOk: Date): RunRecord => ({
      lastSucceededAt: lastOk,
      newest: { at: ago(60), ok: false, detail: 'during: off-provider copy' },
    });
    expect(backup(seen(ago(3600)), NOW)).toMatchObject({ level: 'degraded', observed: 3600 });
    expect(backup(seen(ago(3600)), NOW).note).toMatch(/newest backup failed: during: off-provider/);
    expect(backup(seen(ago(BACKUP_THRESHOLD.failing)), NOW).level).toBe('failing');
  });

  it('keeps a long failure detail to a readable note', () => {
    const seen: RunRecord = {
      lastSucceededAt: ago(60),
      newest: { at: ago(10), ok: false, detail: 'x'.repeat(2000) },
    };
    expect(backup(seen, NOW).note?.length).toBeLessThan(400);
  });
});

describe('backup: the WAL archive of point-in-time recovery (T-845, D-157)', () => {
  const archiving = (over: Partial<WalArchiveRecord>): WalArchiveRecord => ({
    on: true,
    lastArchivedAt: ago(120),
    lastFailedAt: null,
    lastFailedWal: null,
    waiting: 0,
    ...over,
  });
  const fresh = passed(ago(3600));

  it('changes nothing while archiving is off, or its state was not read', () => {
    expect(backup(fresh, NOW, { ...archiving({}), on: false })).toEqual(backup(fresh, NOW));
    expect(backup(fresh, NOW, undefined)).toEqual(backup(fresh, NOW));
  });

  it('is ok, saying how old the newest archived segment is, when nothing waits', () => {
    const r = backup(fresh, NOW, archiving({ lastArchivedAt: ago(3 * 3600), waiting: 0 }));
    // A quiet database archives nothing because it has nothing to archive.
    expect(r).toMatchObject({ level: 'ok', observed: 3600 });
    expect(r.note).toMatch(/newest WAL segment archived 180 min ago/);
  });

  it('is measured from the newest archived segment while segments wait: 30 minutes degraded, 2 hours failing', () => {
    expect(backup(fresh, NOW, archiving({ lastArchivedAt: ago(600), waiting: 3 })).level).toBe(
      'ok',
    );
    const late = backup(
      fresh,
      NOW,
      archiving({ lastArchivedAt: ago(WAL_ARCHIVE_THRESHOLD.degraded), waiting: 3 }),
    );
    expect(late).toMatchObject({ level: 'degraded', observed: 3600 });
    expect(late.note).toMatch(/3 WAL segment\(s\) waiting/);
    expect(
      backup(
        fresh,
        NOW,
        archiving({ lastArchivedAt: ago(WAL_ARCHIVE_THRESHOLD.failing), waiting: 9 }),
      ).level,
    ).toBe('failing');
  });

  it('a refusal newer than the newest success is degraded at once, and names the segment', () => {
    const r = backup(
      fresh,
      NOW,
      archiving({
        lastArchivedAt: ago(300),
        lastFailedAt: ago(20),
        lastFailedWal: '000000010000000000000042',
      }),
    );
    expect(r.level).toBe('degraded');
    expect(r.note).toMatch(/000000010000000000000042 was refused/);
    expect(r.note).toMatch(/fmip-wal-ship\.timer/);
    // Refused, then archived again: recovered.
    expect(
      backup(fresh, NOW, archiving({ lastArchivedAt: ago(20), lastFailedAt: ago(300) })).level,
    ).toBe('ok');
    // Refused for two hours: failing.
    expect(
      backup(
        fresh,
        NOW,
        archiving({ lastArchivedAt: ago(WAL_ARCHIVE_THRESHOLD.failing), lastFailedAt: ago(20) }),
      ).level,
    ).toBe('failing');
  });

  it('never makes a worse dump reading better', () => {
    const stale = passed(ago(BACKUP_THRESHOLD.failing));
    expect(backup(stale, NOW, archiving({})).level).toBe('failing');
    expect(backup(NONE, NOW, archiving({})).level).toBe('unknown');
  });
});

describe('restore_drill', () => {
  const DAY = 24 * 3600;

  it('is unknown when the record cannot be read, or no drill was ever recorded here', () => {
    expect(restoreDrill(undefined, NOW)).toMatchObject({ key: 'restore_drill', level: 'unknown' });
    expect(restoreDrill(NONE, NOW)).toMatchObject({ level: 'unknown', observed: null });
    expect(restoreDrill(NONE, NOW).note).toMatch(/fmip-restore-drill\.timer/);
  });

  it('is measured from the newest drill that passed: degraded past 35 days, failing past 70', () => {
    expect(RESTORE_DRILL_THRESHOLD).toEqual({
      unit: 'seconds',
      degraded: 35 * DAY,
      failing: 70 * DAY,
    });
    expect(restoreDrill(passed(ago(7 * DAY)), NOW)).toMatchObject({
      level: 'ok',
      observed: 7 * DAY,
    });
    expect(restoreDrill(passed(ago(35 * DAY)), NOW).level).toBe('degraded');
    expect(restoreDrill(passed(ago(70 * DAY)), NOW).level).toBe('failing');
  });

  it('is failing when the newest drill failed, however recent the last pass', () => {
    const seen: RunRecord = {
      lastSucceededAt: ago(28 * DAY),
      newest: { at: ago(60), ok: false, detail: 'offsite; row counts differ from the manifest' },
    };
    expect(restoreDrill(seen, NOW)).toMatchObject({ level: 'failing', observed: 28 * DAY });
    expect(restoreDrill(seen, NOW).note).toMatch(/row counts differ/);
    expect(
      restoreDrill(
        { lastSucceededAt: null, newest: { at: ago(60), ok: false, detail: null } },
        NOW,
      ),
    ).toMatchObject({ level: 'failing', observed: null });
  });

  it('an unreadable record makes both backup conditions unknown with the reason', () => {
    const readings = readingsOf(
      {
        ingest: [],
        live: [],
        budget: { requestsToday: 0, budget: null },
        queues: [],
        model: { configured: false },
        delivery: { email: { configured: false }, push: { configured: false } },
        dataQuality: { open: 0, sweptAt: ago(60) },
        backups: { unreadable: 'relation "backup_run" does not exist' },
      },
      new Map(),
      NOW,
      [],
    );
    for (const key of [
      'backup',
      'restore_drill',
      'person_adoption',
      'training_aliases',
      'practice',
    ]) {
      expect(readings.find((r) => r.key === key)).toMatchObject({
        level: 'unknown',
        note: 'relation "backup_run" does not exist',
      });
    }
  });
});

describe('what the data’s own rules say (T-2515)', () => {
  it('one kind of unexpected error must come back before it is a condition', () => {
    expect(ingestErrors([])).toMatchObject({ key: 'ingest_errors', level: 'ok', observed: 0 });
    const met = (runs: number) => ({
      job: 'live',
      kind: '#: transport: aborted',
      sample: '1234: transport: aborted',
      runs,
    });
    expect(ingestErrors([met(2)]).level).toBe('ok');
    expect(ingestErrors([met(3)]).level).toBe('degraded');
    expect(ingestErrors([met(12)]).level).toBe('failing');
    // The worst one is named, whatever the order.
    const reading = ingestErrors([{ job: 'squads', kind: 'x', sample: 'x', runs: 1 }, met(4)]);
    expect(reading).toMatchObject({ observed: 4, level: 'degraded' });
    expect(reading.note).toMatch(/live job .*1234: transport: aborted/);
  });

  it('a table behind is named, and so is a competition without one', () => {
    expect(tableBehind({ clubs: [], competitions: [] })).toMatchObject({
      key: 'table_behind',
      level: 'ok',
      observed: 0,
    });
    const reading = tableBehind({ clubs: ['A', 'B', 'C', 'D', 'E'], competitions: ['Cup'] });
    expect(reading).toMatchObject({ level: 'failing', observed: 6 });
    expect(reading.note).toContain('last 12 runs: A, B, C, D and 1 more; played');
    expect(tableBehind({ clubs: [], competitions: ['Cup'] }).level).toBe('degraded');
  });

  it('a round without a stage is a warning and never a failure', () => {
    expect(stageGap({ matches: 0, rounds: [] }).level).toBe('ok');
    expect(stageGap({ matches: 64, rounds: ['Cup: Round of 128'] })).toMatchObject({
      key: 'stage_gap',
      level: 'degraded',
      observed: 64,
      note: 'matches in a round with no stage yet: Cup: Round of 128',
    });
  });
});

describe('person_adoption and training_aliases (T-2123)', () => {
  const DAY = 24 * 3600;
  const HOUR = 3600;

  it('is unknown when the record cannot be read, or the timer never recorded a run here', () => {
    expect(dataJob('person_adoption', undefined, NOW)).toMatchObject({
      key: 'person_adoption',
      level: 'unknown',
    });
    expect(dataJob('training_aliases', NONE, NOW)).toMatchObject({
      key: 'training_aliases',
      level: 'unknown',
      observed: null,
    });
    expect(dataJob('training_aliases', NONE, NOW).note).toMatch(/fmip-training-aliases\.timer/);
  });

  it('ages from the newest finished run: adoption daily (2 / 4 days), aliases weekly (8 / 15)', () => {
    expect(DATA_JOB_THRESHOLDS.person_adoption).toEqual({
      unit: 'seconds',
      degraded: 2 * DAY + HOUR,
      failing: 4 * DAY,
    });
    expect(DATA_JOB_THRESHOLDS.training_aliases).toEqual({
      unit: 'seconds',
      degraded: 8 * DAY,
      failing: 15 * DAY,
    });
    expect(dataJob('person_adoption', passed(ago(DAY)), NOW)).toMatchObject({
      level: 'ok',
      observed: DAY,
    });
    // A day skipped for a rollout is two days, and the timer may start ten minutes late.
    expect(dataJob('person_adoption', passed(ago(2 * DAY + 600)), NOW).level).toBe('ok');
    expect(dataJob('person_adoption', passed(ago(2 * DAY + HOUR)), NOW).level).toBe('degraded');
    expect(dataJob('person_adoption', passed(ago(4 * DAY)), NOW).level).toBe('failing');
    expect(dataJob('training_aliases', passed(ago(7 * DAY)), NOW).level).toBe('ok');
    expect(dataJob('training_aliases', passed(ago(8 * DAY)), NOW).level).toBe('degraded');
    expect(dataJob('training_aliases', passed(ago(15 * DAY)), NOW).level).toBe('failing');
  });

  it("carries a passing run's detail, such as a skip's reason or a division short of agreement", () => {
    const seen: RunRecord = {
      lastSucceededAt: ago(60),
      newest: { at: ago(60), ok: true, detail: 'skipped: the detail backlog is unfinished' },
    };
    expect(dataJob('person_adoption', seen, NOW).note).toMatch(/backlog is unfinished/);
  });

  it('is at least degraded when the newest run failed, failing when the last pass is old too', () => {
    const recent: RunRecord = {
      lastSucceededAt: ago(DAY),
      newest: { at: ago(60), ok: false, detail: '--adopt-people exited 1: boom' },
    };
    expect(dataJob('person_adoption', recent, NOW)).toMatchObject({
      level: 'degraded',
      observed: DAY,
    });
    expect(dataJob('person_adoption', recent, NOW).note).toMatch(/exited 1: boom/);
    const never: RunRecord = {
      lastSucceededAt: null,
      newest: { at: ago(60), ok: false, detail: null },
    };
    expect(dataJob('training_aliases', never, NOW)).toMatchObject({
      level: 'failing',
      observed: null,
    });
  });
});

describe('practice (T-2507): the matches to come of the console’s practice page', () => {
  const HOUR = 3600;

  it('is late a day and an hour after the last run that ended, and failing after two days', () => {
    for (const [hours, level] of [
      [12, 'ok'],
      [24, 'ok'],
      [25, 'degraded'],
      [47, 'degraded'],
      [48, 'failing'],
    ] as const) {
      expect(dataJob('practice', passed(ago(hours * HOUR)), NOW), String(hours)).toMatchObject({
        key: 'practice',
        level,
        observed: hours * HOUR,
      });
    }
  });

  it('is degraded at once when the newest run failed, and says why', () => {
    const failed: RunRecord = {
      lastSucceededAt: ago(12 * HOUR),
      newest: { at: ago(60), ok: false, detail: 'practice.sh coming exited 1' },
    };
    const reading = dataJob('practice', failed, NOW);
    expect(reading.level).toBe('degraded');
    expect(reading.note).toMatch(/practice\.sh coming exited 1/);
  });

  it('takes a run skipped for a rollout for neither a pass nor a failure', () => {
    const skipped = (hours: number) => ({
      at: ago(hours * HOUR),
      detail: 'skipped: a rollout holds its lock',
    });
    // One skip after a pass is within the day; a second one is not, whatever it was recorded as.
    const one = dataJob('practice', { ...passed(ago(13 * HOUR)), skipped: skipped(1) }, NOW);
    expect(one).toMatchObject({ level: 'ok', observed: 13 * HOUR });
    expect(one.note).toMatch(/the one after it did nothing: skipped: a rollout holds its lock$/);
    for (const [hours, level] of [
      [37, 'degraded'],
      [49, 'failing'],
    ] as const)
      expect(
        dataJob('practice', { ...passed(ago(hours * HOUR)), skipped: skipped(1) }, NOW).level,
      ).toBe(level);
    // A failure before it is still the newest thing that happened to the work.
    const failed = {
      lastSucceededAt: ago(25 * HOUR - 60),
      newest: { at: ago(13 * HOUR), ok: false, detail: 'practice.sh coming exited 1' },
    };
    expect(dataJob('practice', { ...failed, skipped: skipped(1) }, NOW)).toMatchObject({
      level: 'degraded',
      note: expect.stringMatching(/^the newest run failed: practice\.sh coming exited 1; the one/),
    });
    // Nothing but skips since the timer was installed: no question whether it is.
    const only = dataJob('practice', { ...NONE, skipped: skipped(1) }, NOW);
    expect(only).toMatchObject({ level: 'degraded', observed: null });
    expect(only.note).toMatch(/^no run has done its work yet/);
    // An older skip says nothing of the run after it.
    expect(
      dataJob('practice', { ...passed(ago(HOUR)), skipped: skipped(13) }, NOW).note,
    ).not.toMatch(/rollout/);
  });

  it('names its timer while none has run here', () => {
    expect(dataJob('practice', NONE, NOW)).toMatchObject({ level: 'unknown', observed: null });
    expect(dataJob('practice', NONE, NOW).note).toMatch(/fmip-practice\.timer/);
  });
});

describe('the transition rule', () => {
  const reading = (level: Reading['level']): Reading => ({
    key: 'live_feed',
    level,
    observed: 1,
    threshold: LIVE_FEED_THRESHOLD,
    note: null,
  });
  const stored = (level: StoredCondition['level'], incidentId: number | null): StoredCondition => ({
    key: 'live_feed',
    level,
    since: ago(600),
    observed: 1,
    incidentId,
  });

  it('a first ok or unknown reading is a baseline, not an event', () => {
    expect(step(null, reading('ok'), NOW)).toEqual({
      level: 'ok',
      since: NOW,
      incident: null,
      event: null,
    });
    expect(step(null, reading('unknown'), NOW).event).toBeNull();
  });

  it('a first bad reading raises', () => {
    const next = step(null, reading('failing'), NOW);
    expect(next.event).toEqual({ from: 'unknown', to: 'failing', kind: 'raised', incident: 'new' });
    expect(next.incident).toBe('new');
  });

  it('the same level again is no event and keeps since', () => {
    const next = step(stored('degraded', 7), reading('degraded'), NOW);
    expect(next).toEqual({ level: 'degraded', since: ago(600), incident: 7, event: null });
  });

  it('ok to bad raises and opens an incident', () => {
    expect(step(stored('ok', null), reading('degraded'), NOW).event).toEqual({
      from: 'ok',
      to: 'degraded',
      kind: 'raised',
      incident: 'new',
    });
  });

  it('moves inside an open incident are escalated and eased, not raised again', () => {
    expect(step(stored('degraded', 7), reading('failing'), NOW).event).toEqual({
      from: 'degraded',
      to: 'failing',
      kind: 'escalated',
      incident: 7,
    });
    expect(step(stored('failing', 7), reading('degraded'), NOW).event?.kind).toBe('eased');
  });

  it('back to ok recovers and closes the incident', () => {
    const next = step(stored('failing', 7), reading('ok'), NOW);
    expect(next.event).toEqual({ from: 'failing', to: 'ok', kind: 'recovered', incident: 7 });
    expect(next.incident).toBeNull();
  });

  it('unknown keeps the incident open, and bad again after it is not a second alert', () => {
    const blind = step(stored('failing', 7), reading('unknown'), NOW);
    expect(blind.event?.kind).toBe('unobservable');
    expect(blind.incident).toBe(7);
    const again = step(stored('unknown', 7), reading('failing'), NOW);
    expect(again.event?.kind).toBe('escalated');
    expect(again.incident).toBe(7);
  });

  it('unknown to ok with no incident is observable, not a recovery', () => {
    expect(step(stored('unknown', null), reading('ok'), NOW).event?.kind).toBe('observable');
  });

  it('only raised and recovered are alerts', () => {
    expect(isAlert('raised')).toBe(true);
    expect(isAlert('recovered')).toBe(true);
    for (const kind of ['escalated', 'eased', 'unobservable', 'observable'] as const) {
      expect(isAlert(kind)).toBe(false);
    }
  });

  it('an incident that lasts an hour of ticks is one alert and one recovery', () => {
    const levels: Reading['level'][] = [
      'ok',
      ...Array<Reading['level']>(20).fill('degraded'),
      ...Array<Reading['level']>(20).fill('failing'),
      'unknown',
      ...Array<Reading['level']>(17).fill('failing'),
      'ok',
      'ok',
    ];
    let state: StoredCondition | null = null;
    const kinds: string[] = [];
    let nextId = 1;
    levels.forEach((level, i) => {
      const at = new Date(NOW.getTime() + i * 60_000);
      const next = step(state, reading(level), at);
      let incident = next.incident === 'new' ? null : next.incident;
      if (next.event !== null) {
        kinds.push(next.event.kind);
        const id = nextId++;
        if (next.incident === 'new') incident = id;
      }
      state = {
        key: 'live_feed',
        level: next.level,
        since: next.since,
        observed: 1,
        incidentId: incident,
      };
    });
    expect(kinds.filter((k) => isAlert(k as 'raised'))).toEqual(['raised', 'recovered']);
  });
});

describe('data_quality', () => {
  it('counts open findings about live matches: one is degraded, three failing', () => {
    expect(DATA_QUALITY_THRESHOLD).toEqual({ unit: 'count', degraded: 1, failing: 3 });
    expect(dataQuality({ open: 0, sweptAt: ago(60) }, NOW)).toMatchObject({
      key: 'data_quality',
      level: 'ok',
      observed: 0,
    });
    expect(dataQuality({ open: 1, sweptAt: ago(60) }, NOW).level).toBe('degraded');
    expect(dataQuality({ open: 3, sweptAt: ago(60) }, NOW).level).toBe('failing');
  });

  it('is unknown, not ok, when the sweep never ran or stopped', () => {
    expect(dataQuality({ open: 0, sweptAt: null }, NOW)).toMatchObject({
      level: 'unknown',
      note: 'the data-quality checks have not run yet',
    });
    expect(
      dataQuality({ open: 5, sweptAt: ago(DATA_QUALITY_STALE_SECONDS + 60) }, NOW),
    ).toMatchObject({
      level: 'unknown',
      observed: null,
      note: 'the newest data-quality sweep is 16 minutes old',
    });
  });
});

describe('readingsOf', () => {
  const observations = (over: Partial<Observations> = {}): Observations => ({
    ingest: [
      {
        job: 'live',
        provider: 'api_football',
        reason: null,
        lastCompletedAt: ago(30),
        lastStartedAt: ago(30),
      },
    ],
    live: [],
    budget: { requestsToday: 10, budget: 100 },
    queues: [{ queue: 'ingestion', failedLastHour: 0 }],
    model: { configured: true, ok: true },
    delivery: { email: { configured: false }, push: { configured: true, sent: 5, failed: 0 } },
    dataQuality: { open: 0, sweptAt: ago(60) },
    backups: { backup: NONE, drill: NONE },
    ...over,
  });

  it('gives every condition a reading, keyed', () => {
    const keys = readingsOf(observations(), new Map(), NOW, ['live']).map((r) => r.key);
    expect(keys).toEqual([
      'ingest:live',
      'live_feed',
      'request_budget',
      'api_football_refused',
      'highlightly_budget',
      'highlightly_refused',
      'jobs:ingestion',
      'db_pool_wait',
      'model_service',
      'elo_source',
      'forecast_gap',
      'delivery:email',
      'delivery:push',
      'data_quality',
      'moderation_waiting',
      'backup',
      'backup_size',
      'restore_drill',
      'person_adoption',
      'training_aliases',
      'practice',
      'cloudflare_ranges',
    ]);
  });

  it('an unreadable view makes its own conditions unknown with the reason, and nothing else', () => {
    const readings = readingsOf(
      observations({
        ingest: { unreadable: 'connection refused' },
        live: { unreadable: 'timeout' },
      }),
      new Map(),
      NOW,
      ['live', 'fixtures'],
    );
    const byKey = new Map(readings.map((r) => [r.key, r]));
    expect(byKey.get('ingest:live')).toMatchObject({
      level: 'unknown',
      note: 'connection refused',
    });
    expect(byKey.get('ingest:fixtures')).toMatchObject({ level: 'unknown' });
    expect(byKey.get('live_feed')).toMatchObject({ level: 'unknown', note: 'timeout' });
    expect(byKey.get('request_budget')?.level).toBe('ok');
  });

  it('each of the data’s own rules (T-2515) is unknown, with the reason, when it could not be read', () => {
    const seen = observations({
      followUp: {
        errors: { unreadable: 'timeout' },
        tables: { clubs: [], competitions: [] },
        stages: { unreadable: 'refused' },
      },
    });
    const byKey = new Map(readingsOf(seen, new Map(), NOW, []).map((r) => [r.key, r]));
    expect(byKey.get('ingest_errors')).toMatchObject({
      level: 'unknown',
      observed: null,
      note: 'timeout',
    });
    expect(byKey.get('table_behind')?.level).toBe('ok');
    expect(byKey.get('stage_gap')).toMatchObject({ level: 'unknown', note: 'refused' });
    // An observation without them lists none.
    const keys = readingsOf(observations({}), new Map(), NOW, []).map((r) => r.key);
    expect(keys).not.toContain('ingest_errors');
  });

  it('an unreadable data-quality view is unknown with the reason', () => {
    const reading = readingsOf(
      observations({ dataQuality: { unreadable: 'relation does not exist' } }),
      new Map(),
      NOW,
      [],
    ).find((r) => r.key === 'data_quality');
    expect(reading).toMatchObject({ level: 'unknown', note: 'relation does not exist' });
  });

  it('carries the model service failure count from the previous bad reading', () => {
    const previous = new Map<string, StoredCondition>([
      [
        'model_service',
        { key: 'model_service', level: 'degraded', since: ago(120), observed: 2, incidentId: 4 },
      ],
    ]);
    const failed = observations({ model: { configured: true, ok: false, reason: 'http: 500' } });
    const model = readingsOf(failed, previous, NOW, []).find((r) => r.key === 'model_service');
    expect(model).toMatchObject({ level: 'failing', observed: 3 });
  });

  it('reads through readingsOf from the model health check, unknown when that check failed', () => {
    const seen = readingsOf(
      observations({
        elo: {
          source: {
            refresh: true,
            state: 'recorded',
            last_succeeded_day: '2026-09-24',
            last_error: null,
            last_error_at: null,
            unanswered_since: ago(5 * 24 * 3600).toISOString(),
            detail: null,
          },
        },
      }),
      new Map(),
      NOW,
      [],
    ).find((r) => r.key === 'elo_source');
    expect(seen?.level).toBe('degraded');
    const blind = readingsOf(
      observations({ elo: { unreadable: 'http: 500' } }),
      new Map(),
      NOW,
      [],
    ).find((r) => r.key === 'elo_source');
    expect(blind?.level).toBe('unknown');
  });

  describe('once Club Elo is retired (T-947, D-162)', () => {
    const retired = observations({
      elo: {
        source: {
          refresh: false,
          retired: true,
          state: 'recorded',
          last_succeeded_day: '2026-09-24',
          last_error: null,
          last_error_at: null,
          unanswered_since: ago(20 * 24 * 3600).toISOString(),
          detail: null,
        },
      },
    });
    const stored = (level: StoredCondition['level'], incidentId: number | null) =>
      new Map<string, StoredCondition>([
        ['elo_source', { key: 'elo_source', level, since: ago(3600), observed: null, incidentId }],
      ]);
    const eloOf = (previous: Map<string, StoredCondition>) =>
      readingsOf(retired, previous, NOW, []).filter((r) => r.key === 'elo_source');

    it('has no condition at all, and a stored one without an incident is removed', () => {
      expect(eloOf(new Map())).toEqual([]);
      expect(retiredConditions(retired, new Map())).toEqual([]);
      for (const level of ['ok', 'unknown'] as const) {
        expect(eloOf(stored(level, null))).toEqual([]);
        expect(retiredConditions(retired, stored(level, null))).toEqual(['elo_source']);
      }
    });

    it('closes an open incident with one ok first, then removes the condition', () => {
      const open = stored('failing', 7);
      const [closing] = eloOf(open);
      expect(closing).toMatchObject({ key: 'elo_source', level: 'ok' });
      expect(closing?.note).toContain('retired (D-162)');
      expect(retiredConditions(retired, open)).toEqual([]);
      const next = step(open.get('elo_source') ?? null, closing as Reading, NOW);
      expect(next.event).toMatchObject({ kind: 'recovered', incident: 7 });
      expect(retiredConditions(retired, stored('ok', null))).toEqual(['elo_source']);
    });

    it('keeps the condition while the published version reads Club Elo', () => {
      const published = observations({
        elo: { source: { ...(retired.elo as { source: EloSourceSeen }).source, retired: false } },
      });
      expect(readingsOf(published, new Map(), NOW, []).map((r) => r.key)).toContain('elo_source');
      expect(retiredConditions(published, stored('ok', null))).toEqual([]);
    });
  });
});

describe('candidate:<version> (T-1165)', () => {
  const health = (asked: number, failed: number): CandidateShadowHealth => ({
    first_answered_at: ago(10 * 24 * 3600).toISOString(),
    last_answered_at: ago(3600).toISOString(),
    day: { asked, failed },
    last_failure: failed === 0 ? null : { at: ago(60).toISOString(), fixture_id: 'f' },
  });
  const inShadow = (h: CandidateShadowHealth | undefined) =>
    ({ state: 'in_shadow', health: h }) as const;

  it('raises only when every forecast of the day stored nothing', () => {
    expect(CANDIDATE_SHADOW_THRESHOLD).toEqual({ unit: 'percent', degraded: 100, failing: 100 });
    const all = candidateShadow('c@0.6.0', inShadow(health(4, 4)));
    expect(all).toMatchObject({ key: 'candidate:c@0.6.0', level: 'failing', observed: 100 });
    expect(all.note).toContain('4 of 4');
    expect(all.note).toContain('forecast.shadow_failed');
    expect(candidateShadow('c@0.6.0', inShadow(health(4, 3)))).toMatchObject({
      level: 'ok',
      observed: 75,
    });
    // 299 of 300 is not every forecast, however it rounds.
    expect(candidateShadow('c@0.6.0', inShadow(health(300, 299))).level).toBe('ok');
  });

  it('says a candidate that has never answered, never zero failures', () => {
    for (const h of [undefined, { ...health(0, 0), first_answered_at: null }]) {
      const reading = candidateShadow('c@0.6.0', inShadow(h));
      expect(reading).toMatchObject({ level: 'unknown', observed: null });
      expect(reading.note).toContain('never answered');
    }
  });

  it('is ok with no forecast asked in the day, ok when it left shadow, unknown when unreadable', () => {
    expect(candidateShadow('c@0.6.0', inShadow(health(0, 0)))).toMatchObject({
      level: 'ok',
      observed: null,
    });
    expect(candidateShadow('c@0.6.0', { state: 'left' })).toMatchObject({
      level: 'ok',
      note: 'no longer in shadow',
    });
    expect(
      candidateShadow('c@0.6.0', { state: 'unreadable', reason: 'relation does not exist' }),
    ).toMatchObject({ level: 'unknown', note: 'relation does not exist' });
  });

  it('is one alert for a day of failures and one recovery on the first answer', () => {
    let state: StoredCondition | null = null;
    const kinds: string[] = [];
    for (const [asked, failed] of [
      [1, 0],
      [2, 1],
      [3, 3],
      [5, 5],
      [6, 5],
    ] as const) {
      const reading = candidateShadow('c@0.6.0', inShadow(health(asked, failed)));
      const next = step(state, reading, NOW);
      if (next.event !== null) kinds.push(next.event.kind);
      state = {
        key: reading.key,
        level: next.level,
        since: next.since,
        observed: reading.observed,
        incidentId: next.incident === 'new' ? 1 : next.incident,
      };
    }
    expect(kinds).toEqual(['raised', 'recovered']);
  });

  describe('through readingsOf', () => {
    const base: Observations = {
      ingest: [],
      live: [],
      budget: { requestsToday: 0, budget: 100 },
      queues: [],
      model: { configured: true, ok: true },
      delivery: { email: { configured: false }, push: { configured: false } },
      dataQuality: { open: 0, sweptAt: ago(60) },
      backups: { unreadable: 'n/a' },
    };
    const candidates = (seen: Observations['candidates'], previous = new Map()) =>
      readingsOf({ ...base, candidates: seen }, previous, NOW, []).filter((r) =>
        r.key.startsWith('candidate:'),
      );

    it('reads each listed candidate, and nothing from a service that lists none', () => {
      const readings = candidates({
        offered: ['a@0.5.0', 'b@0.6.0'],
        health: new Map([['a@0.5.0', health(2, 2)]]),
      });
      expect(readings.map((r) => [r.key, r.level])).toEqual([
        ['candidate:a@0.5.0', 'failing'],
        ['candidate:b@0.6.0', 'unknown'],
      ]);
      expect(candidates({ offered: null, health: new Map() })).toEqual([]);
      expect(candidates(undefined)).toEqual([]);
      expect(candidates({ configured: false })).toEqual([]);
    });

    it('closes the incident of a candidate that left shadow; reads nothing while the list is unreadable', () => {
      const previous = new Map<string, StoredCondition>([
        [
          'candidate:gone@0.4.0',
          {
            key: 'candidate:gone@0.4.0',
            level: 'failing',
            since: ago(60),
            observed: 100,
            incidentId: 9,
          },
        ],
        [
          'candidate:old@0.3.0',
          {
            key: 'candidate:old@0.3.0',
            level: 'ok',
            since: ago(60),
            observed: null,
            incidentId: null,
          },
        ],
      ]);
      const readings = candidates({ offered: [], health: new Map() }, previous);
      expect(readings).toEqual([
        expect.objectContaining({ key: 'candidate:gone@0.4.0', level: 'ok' }),
      ]);
      expect(candidates({ unreadable: 'http: 500' }, previous)).toEqual([]);
      expect(
        candidates({ offered: ['gone@0.4.0'], health: { unreadable: 'timeout' } }, previous),
      ).toEqual([expect.objectContaining({ level: 'unknown', note: 'timeout' })]);
    });
  });
});

describe('the report freshness', () => {
  it('is never_run with no tick, current within three intervals, stale after', () => {
    expect(freshnessOf(null, NOW)).toBe('never_run');
    expect(freshnessOf(ago(170).toISOString(), NOW)).toBe('current');
    expect(freshnessOf(ago(181).toISOString(), NOW)).toBe('stale');
  });
});
