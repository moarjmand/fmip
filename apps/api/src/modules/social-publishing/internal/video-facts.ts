import type {
  SocialCardPayload,
  SocialCardTeam,
  SocialPostKind,
  SocialVideoFormat,
  SocialVideoProps,
  SocialVideoScript,
  SocialVideoTeam,
} from '@fmip/contracts';
import {
  SOCIAL_TIME_ZONE,
  isoToDay,
  socialVideoPropsProblems,
  wallClock,
  wallTimeToInstant,
} from '@fmip/contracts/console';
import { RENDER_WINDOW_END } from './render-window';

/**
 * A clip from a post's frozen card payload, the pure part (T-1938, D-454
 * points 5 to 7): its facts, its props and its fixed script. The payload has
 * already passed the post's gates (coverage `available`, the forecast the
 * match page shows, one prediction product), so a clip is built only from
 * data the card itself may show, and nothing is read again here.
 */

/** The card kind each clip stands in for; the model's verdict has no clip. */
export const VIDEO_FORMAT_OF: Readonly<Partial<Record<SocialPostKind, SocialVideoFormat>>> = {
  forecast_pre_match: 'matchday-preview',
  result: 'full-time-result',
};

/**
 * The formats the render worker's image can draw today (T-1935, T-1936). A
 * format joins the list in the task that adds its composition (T-1937 for the
 * weekly check); until then nothing is queued for it.
 */
export const VIDEO_FORMATS_BUILT: readonly SocialVideoFormat[] = [
  'matchday-preview',
  'full-time-result',
  // T-1937: the weekly model check, of a week, planned by `weeklyStep`.
  'weekly-model-check',
];

/** A preview not rendered this long before kick-off gives way to its card, which must still find a slot. */
export const VIDEO_PREVIEW_LEAD_MS = 90 * 60 * 1000;
/** A result's clip not rendered this long after it was queued lets its card be drafted; it stays queued (T-2283). */
export const VIDEO_RESULT_WAIT_MS = 2 * 60 * 60 * 1000;
/** A render handed over this long ago with no answer is given up: twice the worker's 180 s, and a margin. */
export const VIDEO_RENDER_GIVE_UP_MS = 10 * 60 * 1000;

/** The MP4 is deleted this long after its post was final; the row can render it again (D-454 point 7). */
export const VIDEO_FILE_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

export interface VideoPlan {
  format: SocialVideoFormat;
  facts: Record<string, unknown>;
  props: SocialVideoProps;
  script: SocialVideoScript;
}

const team = (t: SocialCardTeam): SocialVideoTeam => ({
  name: { en: t.name },
  code: t.code,
  // The club's own colour, as the card paints it (T-2140); left out where there is none.
  ...(typeof t.colour === 'string' ? { colour: t.colour } : {}),
});

/**
 * The model as the composition takes it. A stored version reads
 * `dixon-coles-elo@0.7.0`; the composition wants `x.y.z` alone and writes
 * `<name>@<version>` on the frame, so the model's own id goes with its name:
 * the frame then reads "The Stadiomind model · dixon-coles-elo@0.7.0", the
 * name and the whole stored version, as the card shows them (rule 5).
 */
function frameModel(name: string, modelVersion: string): { name: string; version: string } {
  const at = modelVersion.lastIndexOf('@');
  return at <= 0
    ? { name, version: modelVersion }
    : { name: `${name} · ${modelVersion.slice(0, at)}`, version: modelVersion.slice(at + 1) };
}

/**
 * The clip for a card payload, or null when it has none: the kind has no
 * format, a preview's kick-off has come, or the props would not pass the
 * contract's own check (the card then goes out as before).
 */
export function videoPlan(
  payload: SocialCardPayload,
  caption: string,
  now: Date,
): VideoPlan | null {
  const format = VIDEO_FORMAT_OF[payload.kind];
  if (format === undefined) return null;
  const match = {
    locale: 'en' as const,
    fixture_id: payload.fixture_id,
    competition: {
      name: { en: payload.competition.name },
      round: typeof payload.round === 'string' ? { en: payload.round } : null,
    },
    home: team(payload.home),
    away: team(payload.away),
    kickoff_at: payload.kick_off,
  };
  const shared = {
    card_kind: payload.kind,
    fixture_id: payload.fixture_id,
    kick_off: payload.kick_off,
    competition: payload.competition.name,
    home: payload.home.name,
    away: payload.away.name,
    coverage: 'available',
    read_at: now.toISOString(),
  };
  let plan: VideoPlan;
  if (payload.kind === 'forecast_pre_match') {
    if (now.getTime() >= Date.parse(payload.kick_off)) return null;
    if (Date.parse(payload.model.computed_at) > now.getTime()) return null;
    plan = {
      format: 'matchday-preview',
      facts: {
        ...shared,
        product: 'statistical_model',
        forecast: {
          id: payload.model.forecast_id,
          model_version: payload.model.version,
          computed_at: payload.model.computed_at,
          percent: payload.percent,
        },
      },
      props: {
        ...match,
        format: 'matchday-preview',
        as_of: now.toISOString(),
        prediction: {
          product: 'statistical_model',
          model: {
            ...frameModel(payload.model.name, payload.model.version),
            computed_at: payload.model.computed_at,
          },
          percent: payload.percent,
        },
      },
      script: {
        variant: 'fixed',
        scenes: ['fixture', 'probabilities', 'model'],
        emphasis: null,
        caption,
      },
    };
  } else if (payload.kind === 'result') {
    const goals = payload.goals ?? null;
    plan = {
      format: 'full-time-result',
      facts: {
        ...shared,
        score: payload.score,
        after_extra_time: payload.after_extra_time,
        penalties: payload.penalties,
        half_time: payload.half_time ?? null,
        goals,
      },
      props: {
        ...match,
        format: 'full-time-result',
        score: payload.score,
        after_extra_time: payload.after_extra_time,
        penalties: payload.penalties,
        half_time: payload.half_time ?? null,
        goals:
          goals === null
            ? null
            : goals.map((g) => ({
                side: g.side,
                player: { en: g.player },
                minute: g.minute,
                added: g.added,
                kind: g.kind,
              })),
      },
      script: {
        variant: 'fixed',
        // The timeline only when every goal has its scorer (the payload lists all of them or none).
        scenes: goals === null ? ['fixture', 'score'] : ['fixture', 'score', 'timeline'],
        emphasis: null,
        caption,
      },
    };
  } else {
    return null;
  }
  return socialVideoPropsProblems(plan.format, plan.props).length === 0 ? plan : null;
}

/** The props with the instant the clip was planned taken out: what two plans of one match are compared by. */
export function propsIdentity(props: unknown): string {
  const { as_of: _asOf, ...rest } = props as Record<string, unknown>;
  return JSON.stringify(rest, Object.keys(flatten(rest)).sort());
}

/** Every key at every depth, so `JSON.stringify`'s key list orders and keeps them all. */
function flatten(value: unknown, keys: Record<string, true> = {}): Record<string, true> {
  if (Array.isArray(value)) value.forEach((inner) => flatten(inner, keys));
  else if (typeof value === 'object' && value !== null)
    for (const [key, inner] of Object.entries(value)) {
      keys[key] = true;
      flatten(inner, keys);
    }
  return keys;
}

/**
 * Until when a queued clip may still be rendered; past it the clip is given
 * up. A preview: 90 minutes before kick-off. A result: the end of the morning
 * window of the London day after the match (T-2283, D-571), because on a day
 * full of matches no quiet window opens before it.
 */
export function videoDeadline(format: SocialVideoFormat, kickOff: string): Date {
  if (format === 'matchday-preview') {
    return new Date(Date.parse(kickOff) - VIDEO_PREVIEW_LEAD_MS);
  }
  const day = isoToDay(wallClock(new Date(kickOff), SOCIAL_TIME_ZONE).date)!;
  return wallTimeToInstant(day + 1, RENDER_WINDOW_END, SOCIAL_TIME_ZONE);
}

/**
 * Whether a result's clip, still queued, has been waited for long enough that
 * its card is drafted meanwhile: a match never goes without its post because
 * a clip was late (D-454 point 3). A preview has no such time: its card comes
 * at its deadline.
 */
export function cardDueMeanwhile(format: SocialVideoFormat, queuedAt: Date, now: Date): boolean {
  return (
    format === 'full-time-result' && now.getTime() - queuedAt.getTime() >= VIDEO_RESULT_WAIT_MS
  );
}
