/**
 * Short videos for the social posts (T-1934, D-454): the formats, the aspects,
 * a clip's states, the props each format may carry, and the render queue's job
 * between the API and the render worker.
 *
 * A clip is one `social_video` row, frozen when it is stored: its facts, its
 * props, its script, its origin and its template's version. Only the render's
 * outcome and the file's deletion time change afterwards, so a clip can be
 * rendered again from its row. A video kind's `social_post` carries the clip
 * by `video_id`; a card kind carries none.
 *
 * The runtime values are exported on the console's entry point
 * (`@fmip/contracts/console`) beside the social posts' own; the types are in
 * the barrel.
 */
import type { SocialNetwork, SocialPostKind } from './social-publishing';

/** The BullMQ queue the API fills and the render worker consumes, one job at a time. */
export const SOCIAL_VIDEO_QUEUE = 'social-video-render';

/** The first three formats (D-454 point 11); each is a Remotion composition of the same name. */
export const SOCIAL_VIDEO_FORMATS = [
  'matchday-preview',
  'full-time-result',
  'weekly-model-check',
] as const;
export type SocialVideoFormat = (typeof SOCIAL_VIDEO_FORMATS)[number];

export const SOCIAL_VIDEO_ASPECTS = ['9:16', '4:5'] as const;
export type SocialVideoAspect = (typeof SOCIAL_VIDEO_ASPECTS)[number];

/** The frame of each aspect, in pixels. */
export const SOCIAL_VIDEO_DIMENSIONS: Readonly<
  Record<SocialVideoAspect, { width: number; height: number }>
> = {
  '9:16': { width: 1080, height: 1920 },
  '4:5': { width: 1080, height: 1350 },
};

/**
 * The aspect each network is sent (D-454 point 10): Instagram takes every
 * video as a Reel at 9:16; X is sent 4:5 until Buffer's own page says it takes
 * 9:16.
 */
export const SOCIAL_VIDEO_NETWORK_ASPECT: Readonly<Record<SocialNetwork, SocialVideoAspect>> = {
  instagram: '9:16',
  x: '4:5',
};

/**
 * Where a clip stands.
 * - `queued`: stored, waiting for the quiet window and its turn.
 * - `rendering`: handed to the renderer; never two at once.
 * - `rendered`: the file and its poster exist; the outcome is on the row.
 * - `failed`: the render failed or was late. Final; the card post goes out instead.
 * - `discarded`: no longer wanted (its post was superseded, rejected or expired). Final.
 */
export const SOCIAL_VIDEO_STATES = [
  'queued',
  'rendering',
  'rendered',
  'failed',
  'discarded',
] as const;
export type SocialVideoState = (typeof SOCIAL_VIDEO_STATES)[number];

/** What a clip is about: one fixture, or one ISO week (`2026-W50`; Monday first, UTC). */
export const SOCIAL_VIDEO_SUBJECTS = ['fixture', 'week'] as const;
export type SocialVideoSubject = (typeof SOCIAL_VIDEO_SUBJECTS)[number];

/** `2026-W50`: the ISO week `/model/accuracy?period=week` buckets by. */
export const SOCIAL_VIDEO_WEEK_KEY = /^[0-9]{4}-W(0[1-9]|[1-4][0-9]|5[0-3])$/;

/** The video kinds of `social_post.kind`, one per format, each with its own automation level. */
export const SOCIAL_VIDEO_KINDS = [
  'video_matchday_preview',
  'video_full_time_result',
  'video_weekly_model_check',
] as const;
export type SocialVideoKind = (typeof SOCIAL_VIDEO_KINDS)[number];

export const SOCIAL_VIDEO_KIND_OF: Readonly<Record<SocialVideoFormat, SocialVideoKind>> = {
  'matchday-preview': 'video_matchday_preview',
  'full-time-result': 'video_full_time_result',
  'weekly-model-check': 'video_weekly_model_check',
};

/**
 * The card post a clip's post stands in for: a failed or late render drafts
 * that card instead, and a fixture never has both live on one network
 * (T-1938). The weekly check has no card.
 */
export const SOCIAL_VIDEO_CARD_KIND: Readonly<Record<SocialVideoFormat, SocialPostKind | null>> = {
  'matchday-preview': 'forecast_pre_match',
  'full-time-result': 'result',
  'weekly-model-check': null,
};

/** The current template of each format; stored on the clip as `<format>@<n>`. */
export const SOCIAL_VIDEO_TEMPLATE_VERSIONS: Readonly<Record<SocialVideoFormat, number>> = {
  // 2: no countdown (T-2142). 3: the cut bends down the centre, never across a name (T-1937).
  // 4: the hundred squares on the light ground (T-2216, D-540).
  'matchday-preview': 4,
  // 2: the same bend (T-1937).
  // 3: the score as it grew, step by step (T-2216, D-540).
  'full-time-result': 3,
  // 1: first drawn (T-1937).
  // 2: the light ground (T-2216, D-540).
  'weekly-model-check': 2,
};

/** English first (D-454 point 11); `fa` is ready and waits for the maintainer's answer. */
export const SOCIAL_VIDEO_LOCALES = ['en', 'fa'] as const;
export type SocialVideoLocale = (typeof SOCIAL_VIDEO_LOCALES)[number];

/** A name in the clip's languages. `fa` is absent where the site holds no Persian name. */
export interface SocialVideoName {
  en: string;
  fa?: string;
}

/** A team as a clip names it. No crest, logo or photo: there is no image field in any props. */
export interface SocialVideoTeam {
  name: SocialVideoName;
  /** The site's three-letter code, where it has one. */
  code: string | null;
  /**
   * The club's own colour as the cards paint it (T-2140): `#rrggbb`, lower
   * case, or null or absent where the site holds none. Text, not an image.
   */
  colour?: string | null;
}

/** A team's colour: `#rrggbb`, lower case. */
export const SOCIAL_VIDEO_COLOUR = /^#[0-9a-f]{6}$/;

// Type aliases, not interfaces: Remotion's props must fit `Record<string, unknown>`.
type SocialVideoMatch = {
  locale: SocialVideoLocale;
  /** The canonical fixture id (rule 1). */
  fixture_id: string;
  competition: { name: SocialVideoName; round: SocialVideoName | null };
  home: SocialVideoTeam;
  away: SocialVideoTeam;
  kickoff_at: string;
};

/** Format 1: the statistical model's three probabilities before kick-off (rule 6: only the model). */
export type SocialVideoMatchdayPreviewProps = SocialVideoMatch & {
  format: 'matchday-preview';
  /** The instant the clip's first frame stands for; a frame never reads the clock. */
  as_of: string;
  prediction: {
    product: 'statistical_model';
    /** The stored forecast's model, version and computation time, read and never recomputed (rule 5). */
    model: { name: string; version: string; computed_at: string };
    /** Percentages with one decimal, as the forecast card rounds them. */
    percent: { home: number; draw: number; away: number };
  };
};

/** A goal on the full-time clip's timeline, as the result card lists it. */
export type SocialVideoGoal = {
  /** The side the goal counted for (an own goal counts for the other side). */
  side: 'home' | 'away';
  player: SocialVideoName;
  minute: number;
  /** Added time ("45+2"), when the minute is in it. */
  added: number | null;
  kind: 'goal' | 'penalty' | 'own_goal';
};

/** Format 2: the result, with the scorers' timeline. No prediction product on it. */
export type SocialVideoFullTimeResultProps = SocialVideoMatch & {
  format: 'full-time-result';
  /** The final score: after extra time when it was played, never a shoot-out's kicks. */
  score: { home: number; away: number };
  after_extra_time: boolean;
  penalties: { home: number; away: number } | null;
  half_time: { home: number; away: number } | null;
  /**
   * Every goal in order, or null: the timeline is drawn only when every goal
   * has its scorer held `available`, never a partial list (rule 3).
   */
  goals: SocialVideoGoal[] | null;
};

/** Format 3: the model's week as `/model/accuracy?period=week` counts it. Only the model. */
export type SocialVideoWeeklyModelCheckProps = {
  format: 'weekly-model-check';
  locale: SocialVideoLocale;
  /** The ISO week and its first and last day (`YYYY-MM-DD`, UTC). */
  week: { key: string; from: string; to: string };
  record: {
    product: 'statistical_model';
    /** Every published version with a counted match in the week. */
    model: { name: string; versions: string[] };
    /** Evaluated matches; no clip below `SOCIAL_VIDEO_WEEK_MINIMUM_MATCHES`. */
    matches: number;
    hits: number;
    misses: number;
    brier: number;
  };
};

/**
 * No weekly clip for a week with fewer evaluated matches (D-454 point 11; 50
 * by the maintainer's answer of 2026-12-16, T-1937: a holiday week's handful of
 * matches says little).
 */
export const SOCIAL_VIDEO_WEEK_MINIMUM_MATCHES = 50;

export type SocialVideoProps =
  | SocialVideoMatchdayPreviewProps
  | SocialVideoFullTimeResultProps
  | SocialVideoWeeklyModelCheckProps;

/**
 * A props shape, key by key: `true` is a leaf (a string, a number, a boolean
 * or null), an object names a bag's allowed keys, a one-item list is a list of
 * that item. A bag or a list may be null.
 */
export type SocialVideoShape = true | readonly [SocialVideoShape] | SocialVideoShapeBag;
export interface SocialVideoShapeBag {
  readonly [key: string]: SocialVideoShape;
}

const NAME: SocialVideoShape = { en: true, fa: true };
const TEAM: SocialVideoShape = { name: NAME, code: true, colour: true };
const PAIR: SocialVideoShape = { home: true, away: true };
const MATCH: SocialVideoShapeBag = {
  format: true,
  locale: true,
  fixture_id: true,
  competition: { name: NAME, round: NAME },
  home: TEAM,
  away: TEAM,
  kickoff_at: true,
};

/**
 * The keys each format's props may carry, at every depth (rev-2026-11-20-03:
 * an allow-list, never a list of forbidden names). `social_video_props_ok` in
 * migration `1765901934000` is the same list; the schema spec holds the two
 * together.
 */
export const SOCIAL_VIDEO_PROPS_SHAPES: Readonly<Record<SocialVideoFormat, SocialVideoShapeBag>> = {
  'matchday-preview': {
    ...MATCH,
    as_of: true,
    prediction: {
      product: true,
      model: { name: true, version: true, computed_at: true },
      percent: { home: true, draw: true, away: true },
    },
  },
  'full-time-result': {
    ...MATCH,
    score: PAIR,
    after_extra_time: true,
    penalties: PAIR,
    half_time: PAIR,
    goals: [{ side: true, player: NAME, minute: true, added: true, kind: true }],
  },
  'weekly-model-check': {
    format: true,
    locale: true,
    week: { key: true, from: true, to: true },
    record: {
      product: true,
      model: { name: true, versions: [true] },
      matches: true,
      hits: true,
      misses: true,
      brier: true,
    },
  },
};

/** A string that reads as an address of something to fetch (D-454 point 5). */
const ADDRESS = /^\s*(https?:|\/\/|data:|file:)|(https?|file):\/\//i;

function shapeProblems(value: unknown, shape: SocialVideoShape, path: string): string[] {
  if (shape === true) {
    if (typeof value === 'object' && value !== null)
      return [`${path}: an object or a list where a single value belongs`];
    if (typeof value === 'string' && ADDRESS.test(value))
      return [`${path}: an address is not allowed (D-454 point 5)`];
    return [];
  }
  if (value === null) return [];
  if (Array.isArray(shape)) {
    if (!Array.isArray(value)) return [`${path}: not a list`];
    const item = (shape as readonly [SocialVideoShape])[0];
    return value.flatMap((inner, index) => shapeProblems(inner, item, `${path}[${index}]`));
  }
  if (typeof value !== 'object' || Array.isArray(value)) return [`${path}: not an object`];
  const bag = shape as SocialVideoShapeBag;
  return Object.entries(value).flatMap(([key, inner]) => {
    const at = path === '' ? key : `${path}.${key}`;
    const allowed = Object.hasOwn(bag, key) ? bag[key] : undefined;
    return allowed === undefined
      ? [`${at}: not a prop of this format; no picture, address or second product rides along`]
      : shapeProblems(inner, allowed, at);
  });
}

/**
 * Why these props may not be stored as a clip of `format`; empty when they
 * may. It is the database's own check (`social_video_props_ok`): the format
 * and language named, every key at every depth in the format's shape, no
 * address anywhere, a team's colour as `#rrggbb`, and the model's formats
 * naming the statistical model alone (rule 6). The values' own rules (sums, instants, versions) are the
 * composition's check in `packages/social-video`.
 */
export function socialVideoPropsProblems(format: SocialVideoFormat, props: unknown): string[] {
  if (typeof props !== 'object' || props === null || Array.isArray(props))
    return ['props: not an object'];
  const bag = props as Record<string, unknown>;
  const problems: string[] = [];
  if (bag['format'] !== format) problems.push(`format: not "${format}"`);
  if (!SOCIAL_VIDEO_LOCALES.includes(bag['locale'] as SocialVideoLocale))
    problems.push('locale: not "en" or "fa"');
  const productAt =
    format === 'matchday-preview'
      ? 'prediction'
      : format === 'weekly-model-check'
        ? 'record'
        : null;
  if (productAt !== null) {
    const holder = bag[productAt];
    const product =
      typeof holder === 'object' && holder !== null
        ? (holder as Record<string, unknown>)['product']
        : undefined;
    if (product !== 'statistical_model')
      problems.push(`${productAt}.product: this clip is the statistical model's alone (rule 6)`);
  }
  for (const side of ['home', 'away'] as const) {
    const team = bag[side];
    if (typeof team !== 'object' || team === null || Array.isArray(team)) continue;
    const colour = (team as Record<string, unknown>)['colour'];
    if (colour === undefined || colour === null) continue;
    // A bag or a list here is the shape check's to name.
    if (typeof colour === 'object') continue;
    if (typeof colour !== 'string' || !SOCIAL_VIDEO_COLOUR.test(colour))
      problems.push(`${side}.colour: not #rrggbb in lower case`);
  }
  return [...problems, ...shapeProblems(props, SOCIAL_VIDEO_PROPS_SHAPES[format], '')];
}

/** One render job's data on `SOCIAL_VIDEO_QUEUE`. The worker reads nothing else: no database, no secret. */
export interface SocialVideoRenderJob {
  /** The clip's id (a random UUID); the files are `<video_id>.mp4` and `<video_id>.png`. */
  video_id: string;
  composition: SocialVideoFormat;
  aspect: SocialVideoAspect;
  /** The clip's frozen props, as stored. */
  props: SocialVideoProps;
}

/** What the worker answers once the MP4 and its poster are written. */
export interface SocialVideoRenderResult {
  /** The MP4's SHA-256, lower-case hex. */
  sha256: string;
  bytes: number;
  duration_ms: number;
  /**
   * `template` is the worker's own: the version of the compositions' package
   * in its image (`1.4.0`), raised whenever a frame changes. It is stored as
   * answered, beside the template version the API froze on the clip
   * (`<format>@<n>`): the two differ by design.
   */
  versions: { remotion: string; browser: string; template: string };
  /**
   * What the render cost the worker's container (T-2146, D-522), measured from
   * its cgroup: wall time, CPU time (the browser's included), peak memory. A
   * figure the container does not expose is null. Absent from a worker built
   * before T-2146.
   */
  measure?: SocialVideoMeasure;
}

export interface SocialVideoMeasure {
  render_ms: number;
  cpu_ms: number | null;
  peak_memory_bytes: number | null;
}

/**
 * The files the worker writes into the volume the API mounts at
 * `SOCIAL_VIDEO_DIR`: the clip and its poster frame, named by the clip's id.
 */
export const socialVideoFiles = (videoId: string): { video: string; poster: string } => ({
  video: `${videoId}.mp4`,
  poster: `${videoId}.png`,
});

/** The fixed script of a template clip, and what the director may answer (T-1939 closes the lists). */
export interface SocialVideoScript {
  /** The template variant. */
  variant: string;
  /** The scenes in order, from the format's allowed list. */
  scenes: string[];
  /** One emphasis naming an existing fact, or none. */
  emphasis: string | null;
  /** The post's caption. */
  caption: string;
}

/** A worked example of each format's props, a job and its result; the spec and the schema spec check them. */
export const SOCIAL_VIDEO_EXAMPLES = {
  'matchday-preview': {
    format: 'matchday-preview',
    locale: 'en',
    fixture_id: '6f1c2a34-9b7d-4e21-8c55-0a1b2c3d4e5f',
    competition: { name: { en: 'Premier League', fa: 'لیگ برتر' }, round: { en: 'Matchday 16' } },
    home: { name: { en: 'Arsenal', fa: 'آرسنال' }, code: 'ARS', colour: '#ef0107' },
    away: { name: { en: 'Everton', fa: 'اورتون' }, code: 'EVE', colour: null },
    kickoff_at: '2026-12-19T15:00:00.000Z',
    as_of: '2026-12-19T07:00:00.000Z',
    prediction: {
      product: 'statistical_model',
      model: {
        name: 'The Stadiomind model',
        version: '1.4.0',
        computed_at: '2026-12-19T06:10:00.000Z',
      },
      percent: { home: 61.4, draw: 22.1, away: 16.5 },
    },
  },
  'full-time-result': {
    format: 'full-time-result',
    locale: 'en',
    fixture_id: '6f1c2a34-9b7d-4e21-8c55-0a1b2c3d4e5f',
    competition: { name: { en: 'Premier League', fa: 'لیگ برتر' }, round: null },
    home: { name: { en: 'Arsenal', fa: 'آرسنال' }, code: 'ARS' },
    away: { name: { en: 'Everton', fa: 'اورتون' }, code: null },
    kickoff_at: '2026-12-19T15:00:00.000Z',
    score: { home: 2, away: 1 },
    after_extra_time: false,
    penalties: null,
    half_time: { home: 1, away: 0 },
    goals: [
      { side: 'home', player: { en: 'B. Saka' }, minute: 31, added: null, kind: 'goal' },
      { side: 'away', player: { en: 'I. Ndiaye' }, minute: 45, added: 2, kind: 'penalty' },
      { side: 'home', player: { en: 'J. Tarkowski' }, minute: 78, added: null, kind: 'own_goal' },
    ],
  },
  'weekly-model-check': {
    format: 'weekly-model-check',
    locale: 'en',
    week: { key: '2026-W50', from: '2026-12-07', to: '2026-12-13' },
    record: {
      product: 'statistical_model',
      model: { name: 'The Stadiomind model', versions: ['1.4.0'] },
      matches: 42,
      hits: 23,
      misses: 19,
      brier: 0.586,
    },
  },
} as const satisfies { [F in SocialVideoFormat]: Extract<SocialVideoProps, { format: F }> };

export const SOCIAL_VIDEO_EXAMPLE_JOB: SocialVideoRenderJob = {
  video_id: '0d9c8b7a-6f5e-4d3c-9b2a-1f0e9d8c7b6a',
  composition: 'matchday-preview',
  aspect: '9:16',
  props: SOCIAL_VIDEO_EXAMPLES['matchday-preview'],
};

export const SOCIAL_VIDEO_EXAMPLE_RESULT: SocialVideoRenderResult = {
  sha256: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
  bytes: 1068936,
  duration_ms: 15000,
  versions: { remotion: '4.0.541', browser: '158.0.8127.2', template: '1.4.0' },
};
