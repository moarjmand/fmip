import type {
  SocialAnyPostKind,
  SocialCardPayload,
  SocialConsolePost,
  SocialConsoleVideo,
  SocialConsoleView,
  SocialPostState,
} from '@fmip/contracts';

/**
 * The social tab's answer (T-1836) for `social.spec.tsx` and the console's
 * Persian scan: the approved design's matches (2026-11-15), one post of each
 * state, with the English the API really sends (captions, the job's reasons,
 * the publisher's error) and a person's Persian reasons.
 */

const team = (id: string, name: string, code: string | null) => ({
  id,
  name,
  short_name: null,
  code,
});
const NEW = team('t-new', 'Newcastle United', 'NEW');
const ARS = team('t-ars', 'Arsenal', 'ARS');
const NOR = team('t-nor', 'Norway', 'NOR');
const WAL = team('t-wal', 'Wales', 'WAL');
const model = {
  name: 'The Stadiomind model' as const,
  version: 'dixon-coles-elo@0.7.0',
  forecast_id: 'fc-1',
  computed_at: '2026-11-14T17:32:00Z',
};

const FORECAST: SocialCardPayload = {
  kind: 'forecast_pre_match',
  fixture_id: 'fx-1',
  competition: { id: 'c-pl', name: 'Premier League' },
  round: 'Matchday 11',
  kick_off: '2026-11-21T17:30:00Z',
  home: NEW,
  away: ARS,
  model,
  percent: { home: 17.7, draw: 25.3, away: 57 },
};
const RESULT: SocialCardPayload = {
  kind: 'result',
  fixture_id: 'fx-2',
  competition: { id: 'c-nl', name: 'UEFA Nations League A' },
  round: null,
  kick_off: '2026-11-14T19:45:00Z',
  home: NOR,
  away: WAL,
  score: { home: 3, away: 1 },
  after_extra_time: false,
  penalties: null,
};

const FORECAST_X = [
  'Newcastle United v Arsenal',
  'Premier League · Kick-off 17:30 UK time',
  '',
  'The Stadiomind model (dixon-coles-elo@0.7.0):',
  'Newcastle United win 17.7% · Draw 25.3% · Arsenal win 57%',
  '',
  'https://traveltohormuz.ir/en/match/fx-1',
].join('\n');
const FORECAST_IG = FORECAST_X.split('\n').slice(0, 5).join('\n');
const RESULT_X = [
  'Full time: Norway 3–1 Wales',
  'UEFA Nations League A',
  '',
  'https://traveltohormuz.ir/en/match/fx-2',
].join('\n');

let n = 0;
function post(
  kind: SocialAnyPostKind,
  network: 'x' | 'instagram',
  state: SocialPostState,
  payload: SocialCardPayload,
  body: string,
  extra: Partial<SocialConsolePost> = {},
): SocialConsolePost {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    fixture_id: payload.fixture_id,
    kind,
    video: null,
    network,
    state,
    origin: 'template',
    body,
    payload,
    failed_gates: [],
    sensitive: null,
    edited_from: null,
    created_at: '2026-11-16T07:05:00Z',
    expires_at: '2026-11-21T17:30:00Z',
    approved_by: null,
    approved_at: null,
    decided_by: null,
    decided_at: null,
    decided_reason: null,
    post_day: null,
    slot: null,
    published_at: null,
    last_error: null,
    updated_at: '2026-11-16T07:05:00Z',
    ...extra,
  };
}

export const SOCIAL_VIEW: SocialConsoleView = {
  checked_at: '2026-11-16T10:00:00Z',
  viewer: { name: 'مصطفی', owner: true },
  switch: { stopped: false, changed_at: null, changed_by: null, reason: null },
  // T-2144, T-2145: everything generated; one match skipped, one added, one off the list.
  generation: {
    clips_on: true,
    cards_on: true,
    pairs_off: ['result:x'],
    server_video: true,
    llm_captions: false,
    language_model: true,
    changed_at: '2026-11-16T09:00:00Z',
    changed_by: 'mostafa',
    reason: 'نتیجه فقط در اینستاگرام',
  },
  matches: [
    {
      fixture_id: '11111111-1111-4111-8111-111111111111',
      home: 'Benfica',
      away: 'Braga',
      competition: 'Primeira Liga',
      kick_off: '2026-11-16T20:15:00Z',
      status: 'scheduled',
      shortlisted: true,
      choice: null,
    },
    {
      fixture_id: '22222222-2222-4222-8222-222222222222',
      home: 'Hull City',
      away: 'Tottenham',
      competition: 'Premier League',
      kick_off: '2026-11-16T20:00:00Z',
      status: 'scheduled',
      shortlisted: true,
      choice: {
        value: 'skip',
        by: 'mostafa',
        at: '2026-11-16T09:30:00Z',
        reason: 'بازی دوستانه نیست؛ تست',
      },
    },
    {
      fixture_id: '33333333-3333-4333-8333-333333333333',
      home: 'Gaziantep',
      away: 'Besiktas',
      competition: 'Super Lig',
      kick_off: '2026-11-16T17:00:00Z',
      status: 'scheduled',
      shortlisted: false,
      choice: { value: 'add', by: 'mohammad', at: '2026-11-16T09:40:00Z', reason: 'بازی بزرگ' },
    },
    {
      fixture_id: '44444444-4444-4444-8444-444444444444',
      home: 'Sanat Naft',
      away: 'Gol Gohar',
      competition: 'Persian Gulf Pro League',
      kick_off: '2026-11-16T13:00:00Z',
      status: 'finished',
      shortlisted: false,
      choice: null,
    },
  ],
  // T-2146: thirty London days, newest first; today's clips measured, the days before not.
  usage: {
    days: Array.from({ length: 30 }, (_, i) => ({
      day: new Date(Date.parse('2026-11-16T12:00:00Z') - i * 86_400_000).toISOString().slice(0, 10),
      clips:
        i === 0
          ? { rendered: 12, discarded: 10, failed: 0, measured: 6 }
          : { rendered: 0, discarded: 0, failed: 0, measured: 0 },
      render_ms: i === 0 ? 246_000 : null,
      cpu_ms: i === 0 ? 372_000 : null,
      peak_memory_bytes: i === 0 ? 734_003_200 : null,
      posts: i === 0 ? { card: 4, clip: 12 } : { card: i < 7 ? 30 : 0, clip: 0 },
      publish_calls:
        i === 0
          ? { published: 0, refused: 12, unanswered: 0 }
          : { published: i === 1 ? 2 : 0, refused: 0, unanswered: 0 },
    })),
    disk: { files: 12, bytes: 19_431_475 },
    measured_since: '2026-11-16T09:00:00Z',
    // T-2150: the server's language-model calls, today and the day before.
    llm: {
      since: '2026-11-15T08:00:00Z',
      days: Array.from({ length: 30 }, (_, i) => ({
        day: new Date(Date.parse('2026-11-16T12:00:00Z') - i * 86_400_000)
          .toISOString()
          .slice(0, 10),
        purposes:
          i === 0
            ? [
                {
                  purpose: 'summary',
                  model: 'ministral-14b-latest',
                  calls: 12,
                  failed: 1,
                  input_tokens: 48_000,
                  output_tokens: 6_000,
                },
                {
                  purpose: 'ask',
                  model: 'ministral-14b-latest',
                  calls: 3,
                  failed: 0,
                  input_tokens: 9_000,
                  output_tokens: 1_500,
                },
              ]
            : i === 1
              ? [
                  {
                    purpose: 'summary',
                    model: 'ministral-14b-latest',
                    calls: 10,
                    failed: 0,
                    input_tokens: 40_000,
                    output_tokens: 5_000,
                  },
                ]
              : [],
      })),
    },
  },
  key: { state: 'set', set_at: '2026-11-15T20:00:00Z', set_by: 'mostafa' },
  daily_limits: [
    {
      network: 'x',
      limit: 4,
      changed_at: '2026-11-16T09:20:00Z',
      changed_by: 'mostafa',
      reason: 'هفته‌ی شلوغ',
    },
    { network: 'instagram', limit: 2, changed_at: null, changed_by: null, reason: null },
  ],
  health: {
    checked_at: '2026-11-16T10:00:00Z',
    publisher: 'buffer',
    key: 'set',
    stopped: false,
    scheduled: true,
    paused_until: null,
    networks: [
      {
        network: 'x',
        last_published_at: '2026-11-16T08:30:00Z',
        last_attempt: { state: 'published', at: '2026-11-16T08:30:05Z' },
        readiness: {
          reason: 'channel_none',
          since: '2026-11-16T09:05:00Z',
          checked_at: '2026-11-16T09:55:00Z',
        },
      },
      { network: 'instagram', last_published_at: null, last_attempt: null, readiness: null },
    ],
  },
  today: {
    day: '2026-11-16',
    networks: [
      { network: 'x', used: 2, cap: 4 },
      { network: 'instagram', used: 3, cap: 2 },
    ],
  },
  automation: [
    {
      kind: 'forecast_pre_match',
      level: 'approval',
      clean_run: 9,
      eligible: false,
      level_changed_at: null,
      level_changed_by: null,
    },
    {
      kind: 'model_verdict',
      level: 'approval',
      clean_run: 14,
      eligible: true,
      level_changed_at: null,
      level_changed_by: null,
    },
    {
      kind: 'result',
      level: 'automatic',
      clean_run: 16,
      eligible: true,
      level_changed_at: '2026-11-15T21:00:00Z',
      level_changed_by: 'mostafa',
    },
  ],
  queue: [
    post('forecast_pre_match', 'x', 'pending_approval', FORECAST, FORECAST_X, {
      sensitive: 'betting',
    }),
    post('forecast_pre_match', 'instagram', 'pending_approval', FORECAST, FORECAST_IG, {
      sensitive: 'betting',
      failed_gates: ['freshness'],
    }),
    post('result', 'x', 'unknown', RESULT, RESULT_X, {
      approved_by: 'automation',
      approved_at: '2026-11-15T07:00:00Z',
      post_day: '2026-11-16',
      slot: 1,
      last_error: 'buffer did not answer: TimeoutError',
    }),
  ],
  history: [
    post('result', 'instagram', 'published', RESULT, RESULT_X.split('\n').slice(0, 2).join('\n'), {
      approved_by: 'mostafa',
      approved_at: '2026-11-15T07:00:00Z',
      published_at: '2026-11-15T08:30:02Z',
      post_day: '2026-11-15',
      slot: 1,
    }),
    post('forecast_pre_match', 'x', 'rejected', FORECAST, FORECAST_X, {
      decided_by: 'maryam',
      decided_at: '2026-11-15T09:00:00Z',
      decided_reason: 'متن یا لحن: خط دوم بهتر شود',
    }),
    post('result', 'x', 'expired', RESULT, RESULT_X, {
      decided_reason: null,
      updated_at: '2026-11-15T16:30:00Z',
    }),
  ],
  audit: [
    {
      at: '2026-11-16T08:30:05Z',
      actor: 'automation',
      action: 'social.claim',
      target: 'social_post:p1',
      reason: 'claimed slot 3 of 2026-11-16',
      previous: { state: 'approved' },
    },
    {
      at: '2026-11-16T08:00:00Z',
      actor: 'maryam',
      action: 'social.reject',
      target: 'social_post:p2',
      reason: 'متن یا لحن: خط دوم بهتر شود',
      previous: { state: 'pending_approval', clean_run: 9 },
    },
    {
      at: '2026-11-15T20:00:00Z',
      actor: 'mostafa',
      action: 'social.credential',
      target: 'social_credential:buffer',
      reason: 'the publisher key was entered',
      previous: { key: 'not set' },
    },
    {
      at: '2026-11-15T19:00:00Z',
      actor: 'automation',
      action: 'social.expire',
      target: 'social_post:p3',
      reason: 'a gate failed at publishing: freshness',
      previous: { state: 'approved' },
    },
  ],
};

/** A clip as the API answers it beside its post (T-1940): a template's, and one the language model directed. */
const clip = (
  id: string,
  aspect: SocialConsoleVideo['aspect'],
  extra: Partial<SocialConsoleVideo> = {},
): SocialConsoleVideo => ({
  id,
  format: 'matchday-preview',
  aspect,
  origin: 'template',
  duration_ms: 15000,
  bytes: 1068936,
  script: {
    variant: 'fixed',
    scenes: ['fixture', 'probabilities', 'model'],
    emphasis: null,
    caption: FORECAST_X,
  },
  facts: {
    card_kind: 'forecast_pre_match',
    home: 'Newcastle United',
    away: 'Arsenal',
    forecast: {
      model_version: 'dixon-coles-elo@0.7.0',
      percent: { home: 17.7, draw: 25.3, away: 57 },
    },
  },
  file_deleted: false,
  ...extra,
});

export const VIDEO_CLIP_X = '0d9c8b7a-6f5e-4d3c-9b2a-1f0e9d8c7b6a';
export const VIDEO_CLIP_IG = '1e0d9c8b-7a6f-4e5d-8c3b-2a1f0e9d8c7b';

/** The tab with a video post waiting on each network and the video kinds' levels (T-1940). */
export const SOCIAL_VIDEO_VIEW: SocialConsoleView = {
  ...SOCIAL_VIEW,
  automation: [
    ...SOCIAL_VIEW.automation,
    ...(
      ['video_matchday_preview', 'video_full_time_result', 'video_weekly_model_check'] as const
    ).map((kind, i) => ({
      kind,
      level: 'approval' as const,
      clean_run: i === 0 ? 3 : 0,
      eligible: false,
      level_changed_at: null,
      level_changed_by: null,
    })),
  ],
  queue: [
    post('video_matchday_preview', 'x', 'pending_approval', FORECAST, FORECAST_X, {
      video: clip(VIDEO_CLIP_X, '4:5'),
    }),
    post('video_matchday_preview', 'instagram', 'pending_approval', FORECAST, FORECAST_IG, {
      origin: 'llm',
      video: clip(VIDEO_CLIP_IG, '9:16', {
        origin: 'llm',
        script: {
          variant: 'directed',
          scenes: ['fixture', 'probabilities', 'model', 'crowd'],
          emphasis: 'away',
          caption: FORECAST_IG,
        },
      }),
    }),
  ],
  history: [
    post('video_full_time_result', 'x', 'published', RESULT, RESULT_X, {
      approved_by: 'mostafa',
      approved_at: '2026-11-15T07:00:00Z',
      published_at: '2026-11-15T08:30:02Z',
      post_day: '2026-11-15',
      slot: 2,
      video: clip('2f1e0d9c-8b7a-4f6e-9d4c-3b2a1f0e9d8c', '4:5', {
        format: 'full-time-result',
        file_deleted: true,
      }),
    }),
  ],
};
