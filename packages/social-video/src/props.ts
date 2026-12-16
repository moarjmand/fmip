/**
 * The matchday preview's props (T-1931, the spike's seed of T-1935's
 * `props.ts`): what one clip is drawn from, and the check that refuses a
 * clip the rules forbid before a frame is rendered.
 *
 * - Rule 6, D-454 point 6: one prediction product a clip. The preview is the
 *   statistical model's; the founder's analysis and the community's picks
 *   never share its props.
 * - Rule 5: the model's figures arrive with their model name and version and
 *   the time they were computed; a clip without a version is refused.
 * - A team may carry its club's colour (`#rrggbb` and nothing else, T-2140).
 * - D-454 point 5: no crest, logo, photo or address of one. The check is an
 *   allow-list at every depth (T-2120): a key outside this type's shape is
 *   refused whatever its name, and so is any string that reads as an address.
 * - The on-frame attribution line is a constant (`DISCLOSURE`), never a prop.
 * - Each frame is a pure function of the frame number and these props, so
 *   the clip's "now" (`as_of`) is a prop, never the clock.
 */

export const LOCALES = ['en', 'fa'] as const;
export type ClipLocale = (typeof LOCALES)[number];

/** The three prediction products (rule 6). A clip names exactly one. */
export const PREDICTION_PRODUCTS = [
  'statistical_model',
  'founder_analysis',
  'community_consensus',
] as const;
export type PredictionProduct = (typeof PREDICTION_PRODUCTS)[number];

export type Outcome = 'home' | 'draw' | 'away';

export interface Localised {
  en: string;
  /** Absent where the site holds no Persian name; a Persian clip then refuses. */
  fa?: string;
}

export interface ClipTeam {
  name: Localised;
  /** The site's three-letter code, where it has one. */
  code: string | null;
  /**
   * The club's own colour as the post's payload froze it (T-2140): a lower-case `#rrggbb`,
   * or null or absent where none is held. A colour, never an address: it
   * paints the team's mark, its half of the frame and its share of the bar.
   */
  colour?: string | null;
}

/** A type alias, not an interface: Remotion's props must fit `Record<string, unknown>`. */
export type MatchdayPreviewProps = {
  format: 'matchday-preview';
  locale: ClipLocale;
  /** The canonical fixture id (rule 1). */
  fixture_id: string;
  competition: { name: Localised; round: Localised | null };
  home: ClipTeam;
  away: ClipTeam;
  kickoff_at: string;
  /** The instant the clip was made for; a forecast computed after it is refused. */
  as_of: string;
  prediction: {
    product: 'statistical_model';
    model: { name: string; version: string; computed_at: string };
    percent: Record<Outcome, number>;
  };
};

export type Side = 'home' | 'away';
export type GoalKind = 'goal' | 'penalty' | 'own_goal';
export const GOAL_KINDS: readonly GoalKind[] = ['goal', 'penalty', 'own_goal'];
type Pair = { home: number; away: number };

/** One goal of a finished match, on the side it counted for. */
export type ClipGoal = {
  side: Side;
  player: Localised;
  minute: number;
  /** Added time, as in 45+2; null without it. */
  added: number | null;
  kind: GoalKind;
};

/**
 * The full-time result's props (T-1936): the result card's frozen facts. No
 * prediction of any product is in it (rule 6). `goals` is the whole list, in
 * the order they were scored, or null when not every goal's scorer is held
 * with coverage `available`: the clip then shows the score alone, never a
 * partial list (rule 3).
 */
export type FullTimeResultProps = {
  format: 'full-time-result';
  locale: ClipLocale;
  fixture_id: string;
  competition: { name: Localised; round: Localised | null };
  home: ClipTeam;
  away: ClipTeam;
  kickoff_at: string;
  /** The final score, extra time included, a shoot-out not. */
  score: Pair;
  after_extra_time: boolean;
  penalties: Pair | null;
  half_time: Pair | null;
  goals: ClipGoal[] | null;
};

/**
 * Format 3, the weekly model check (T-1937): the statistical model's record
 * over one complete ISO week, as `/model/accuracy?period=week` counts it. Only
 * the model (rule 6); no match, so no team.
 */
export type WeeklyModelCheckProps = {
  format: 'weekly-model-check';
  locale: ClipLocale;
  /** The ISO week and its first and last day (`YYYY-MM-DD`, UTC). */
  week: { key: string; from: string; to: string };
  record: {
    product: 'statistical_model';
    model: { name: string; versions: string[] };
    matches: number;
    hits: number;
    misses: number;
    brier: number;
  };
};

export type ClipProps = MatchdayPreviewProps | FullTimeResultProps | WeeklyModelCheckProps;
export const FORMATS = ['matchday-preview', 'full-time-result', 'weekly-model-check'] as const;
export type ClipFormat = (typeof FORMATS)[number];

/**
 * The on-frame attribution line (D-454's open question 2). A constant, so no
 * caller can put other words, or an address, in its place (T-2120).
 */
export const DISCLOSURE: Readonly<Required<Localised>> = {
  en: 'Automated graphic · data: Stadiomind',
  fa: 'گرافیک خودکار · داده: Stadiomind',
};

/**
 * The shape of each format's props, key by key: `true` marks a leaf (a
 * string, a number, a boolean or null), an object a nested bag, a one-item
 * list a list of such bags. Any key not named here
 * is refused at every depth (T-2120), so a picture or a second prediction
 * product cannot ride along under a name nobody thought to forbid.
 */
type Shape = { readonly [key: string]: true | Shape | readonly [Shape] | readonly [true] };
const LOCALISED: Shape = { en: true, fa: true };
const TEAM: Shape = { name: LOCALISED, code: true, colour: true };
const PAIR: Shape = { home: true, away: true };
const RESULT_SHAPE: Shape = {
  format: true,
  locale: true,
  fixture_id: true,
  competition: { name: LOCALISED, round: LOCALISED },
  home: TEAM,
  away: TEAM,
  kickoff_at: true,
  score: PAIR,
  after_extra_time: true,
  penalties: PAIR,
  half_time: PAIR,
  // A list of goals, each of this shape.
  goals: [{ side: true, player: LOCALISED, minute: true, added: true, kind: true }],
};
const WEEKLY_SHAPE: Shape = {
  format: true,
  locale: true,
  week: { key: true, from: true, to: true },
  record: {
    product: true,
    // A list of plain values: the versions' names.
    model: { name: true, versions: [true] },
    matches: true,
    hits: true,
    misses: true,
    brier: true,
  },
};
const PREVIEW_SHAPE: Shape = {
  format: true,
  locale: true,
  fixture_id: true,
  competition: { name: LOCALISED, round: LOCALISED },
  home: TEAM,
  away: TEAM,
  kickoff_at: true,
  as_of: true,
  prediction: {
    product: true,
    model: { name: true, version: true, computed_at: true },
    percent: { home: true, draw: true, away: true },
  },
};
/** A string that reads as an address of something to fetch (D-454 point 5). */
const ADDRESS = /^\s*(https?:|\/\/|data:|file:)|(https?|file):\/\//i;
/** The only value a team's `colour` may hold besides null: lower case, as `team.colour` is stored (D-218). */
const COLOUR = /^#[0-9a-f]{6}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Bag = Record<string, unknown>;
const isBag = (value: unknown): value is Bag =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
const instant = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && !Number.isNaN(Date.parse(value));

/** Every key outside the shape, every misplaced bag or list, every address. */
function shapeProblems(
  value: unknown,
  shape: true | Shape | readonly [Shape] | readonly [true],
  path: string,
  format: string,
): string[] {
  if (Array.isArray(shape)) {
    if (value == null) return [];
    if (!Array.isArray(value)) return [`${path}: not a list`];
    if (shape[0] === true)
      return value.flatMap((item, i) =>
        isBag(item) || Array.isArray(item)
          ? [`${path}[${i}]: an object where a single value belongs`]
          : typeof item === 'string' && ADDRESS.test(item)
            ? [`${path}[${i}]: an address is not allowed (D-454 point 5)`]
            : [],
      );
    return value.flatMap((item, i) =>
      isBag(item)
        ? shapeProblems(item, (shape as readonly [Shape])[0], `${path}[${i}]`, format)
        : [`${path}[${i}]: not an object`],
    );
  }
  if (Array.isArray(value)) return [`${path}: a list is not a ${format} prop`];
  if (typeof value === 'string' && ADDRESS.test(value))
    return [`${path}: an address is not allowed (D-454 point 5)`];
  if (shape === true) {
    return isBag(value) ? [`${path}: an object where a single value belongs`] : [];
  }
  if (!isBag(value)) return []; // missing or wrong-typed: the field checks name it
  const problems: string[] = [];
  for (const [key, inner] of Object.entries(value)) {
    const at = path === '' ? key : `${path}.${key}`;
    const allowed = Object.hasOwn(shape, key) ? (shape as Shape)[key] : undefined;
    if (allowed === undefined) {
      problems.push(
        `${at}: not a ${format} prop; no picture, address or second prediction product (rule 6) rides along`,
      );
    } else {
      problems.push(...shapeProblems(inner, allowed, at, format));
    }
  }
  return problems;
}

/** What every format with a match in it must hold: the locale, the fixture, the teams, the competition. */
function matchProblems(input: Bag): string[] {
  const problems: string[] = [];
  const need = (ok: boolean, message: string): void => {
    if (!ok) problems.push(message);
  };
  need(LOCALES.includes(input.locale as ClipLocale), 'locale: not "en" or "fa"');
  need(
    typeof input.fixture_id === 'string' && UUID.test(input.fixture_id),
    'fixture_id: not a UUID',
  );
  const fa = input.locale === 'fa';
  const named = (value: unknown, path: string): void => {
    const bag = isBag(value) ? value : {};
    need(text(bag.en), `${path}.en: missing`);
    if (fa) need(text(bag.fa), `${path}.fa: missing for a Persian clip`);
  };
  for (const side of ['home', 'away'] as const) {
    const team = isBag(input[side]) ? (input[side] as Bag) : {};
    named(team.name, `${side}.name`);
    need(
      team.colour == null || (typeof team.colour === 'string' && COLOUR.test(team.colour)),
      `${side}.colour: not a lower-case #rrggbb or null`,
    );
  }
  const competition = isBag(input.competition) ? input.competition : {};
  named(competition.name, 'competition.name');
  if (competition.round != null) named(competition.round, 'competition.round');
  need(instant(input.kickoff_at), 'kickoff_at: not an instant');
  return problems;
}

const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 99;
const pair = (value: unknown): value is Pair =>
  isBag(value) && count(value.home) && count(value.away);

/** Every reason these props may not become a full-time result. */
function resultProblems(input: Bag): string[] {
  const problems = [...shapeProblems(input, RESULT_SHAPE, '', 'full-time-result')];
  const need = (ok: boolean, message: string): void => {
    if (!ok) problems.push(message);
  };
  problems.push(...matchProblems(input));
  need(pair(input.score), 'score: home and away must be whole numbers');
  need(typeof input.after_extra_time === 'boolean', 'after_extra_time: not true or false');
  need(input.penalties == null || pair(input.penalties), 'penalties: not a pair of whole numbers');
  need(input.half_time == null || pair(input.half_time), 'half_time: not a pair of whole numbers');
  if (pair(input.penalties))
    need(input.penalties.home !== input.penalties.away, 'penalties: a shoot-out has a winner');
  if (pair(input.score) && pair(input.penalties))
    need(input.score.home === input.score.away, 'penalties: a shoot-out follows a level score');

  const goals = input.goals;
  if (goals != null && Array.isArray(goals)) {
    const scored = { home: 0, away: 0 };
    let last = -1;
    goals.forEach((goal: unknown, i) => {
      const at = `goals[${i}]`;
      if (!isBag(goal)) return;
      const side = goal.side === 'home' || goal.side === 'away' ? goal.side : null;
      need(side !== null, `${at}.side: not "home" or "away"`);
      if (side) scored[side] += 1;
      const player = isBag(goal.player) ? goal.player : {};
      // A goal without its scorer never reaches a frame: the list is whole or absent.
      need(
        text(player.en),
        `${at}.player.en: missing; send goals as null unless every scorer is held`,
      );
      if (input.locale === 'fa' && player.fa != null)
        need(text(player.fa), `${at}.player.fa: empty`);
      need(
        typeof goal.minute === 'number' &&
          Number.isInteger(goal.minute) &&
          goal.minute >= 1 &&
          goal.minute <= 130,
        `${at}.minute: not a minute from 1 to 130`,
      );
      need(
        goal.added === null ||
          (typeof goal.added === 'number' &&
            Number.isInteger(goal.added) &&
            goal.added >= 1 &&
            goal.added <= 30),
        `${at}.added: not null or 1 to 30`,
      );
      need(GOAL_KINDS.includes(goal.kind as GoalKind), `${at}.kind: not goal, penalty or own_goal`);
      if (typeof goal.minute === 'number') {
        const order = goal.minute * 100 + (typeof goal.added === 'number' ? goal.added : 0);
        need(order >= last, `${at}: out of order; the timeline runs by minute`);
        last = Math.max(last, order);
      }
    });
    if (pair(input.score))
      need(
        scored.home === input.score.home && scored.away === input.score.away,
        `goals: ${scored.home}-${scored.away} listed for a ${input.score.home}-${input.score.away} score; a partial list is never drawn`,
      );
  }
  return problems;
}

/**
 * Every reason these props may not become a clip; empty when they may. Takes
 * `unknown` because the props come from a file or a queue, not from a type.
 */
export function clipProblems(input: unknown): string[] {
  if (!isBag(input)) return ['props: not an object'];
  if (input.format === 'full-time-result') return resultProblems(input);
  if (input.format === 'weekly-model-check') return weeklyProblems(input);
  return previewProblems(input);
}

const DAY_TEXT = /^\d{4}-\d\d-\d\d$/;
const WEEK_KEY = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;

/** Every reason these props may not become a weekly model check (T-1937). */
function weeklyProblems(input: Bag): string[] {
  const problems = [...shapeProblems(input, WEEKLY_SHAPE, '', 'weekly-model-check')];
  const need = (ok: boolean, message: string): void => {
    if (!ok) problems.push(message);
  };
  need(LOCALES.includes(input.locale as ClipLocale), 'locale: not "en" or "fa"');
  const week = isBag(input.week) ? input.week : {};
  need(typeof week.key === 'string' && WEEK_KEY.test(week.key), 'week.key: not an ISO week');
  need(typeof week.from === 'string' && DAY_TEXT.test(week.from), 'week.from: not a day');
  need(typeof week.to === 'string' && DAY_TEXT.test(week.to), 'week.to: not a day');
  if (typeof week.from === 'string' && typeof week.to === 'string')
    need(
      Date.parse(week.to) - Date.parse(week.from) === 6 * 86_400_000,
      'week: from and to are not one week apart',
    );
  const record = isBag(input.record) ? input.record : {};
  need(
    record.product === 'statistical_model',
    "record.product: the weekly check is the statistical model's clip (rule 6)",
  );
  const model = isBag(record.model) ? record.model : {};
  need(text(model.name), 'record.model.name: missing');
  need(
    Array.isArray(model.versions) &&
      model.versions.length > 0 &&
      model.versions.every((v) => text(v)),
    'record.model.versions: none named (rule 5)',
  );
  const whole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
  need(whole(record.matches) && record.matches > 0, 'record.matches: not a positive whole number');
  need(whole(record.hits) && whole(record.misses), 'record.hits, misses: not whole numbers');
  if (whole(record.matches) && whole(record.hits) && whole(record.misses))
    need(
      record.hits + record.misses === record.matches,
      `record: ${record.hits} + ${record.misses} is not ${record.matches} matches`,
    );
  need(
    typeof record.brier === 'number' && record.brier >= 0 && record.brier <= 2,
    'record.brier: not a Brier score (0 to 2)',
  );
  return problems;
}

/** Every reason these props may not become a matchday preview. */
function previewProblems(input: Bag): string[] {
  const problems: string[] = [];
  const need = (ok: boolean, message: string): void => {
    if (!ok) problems.push(message);
  };

  need(input.format === 'matchday-preview', 'format: not "matchday-preview"');
  problems.push(...matchProblems(input).filter((problem) => !problem.startsWith('kickoff_at')));
  problems.push(...shapeProblems(input, PREVIEW_SHAPE, '', 'matchday-preview'));

  const prediction = input.prediction;
  if (!isBag(prediction)) {
    problems.push('prediction: missing');
  } else {
    need(
      PREDICTION_PRODUCTS.includes(prediction.product as PredictionProduct),
      'prediction.product: not a known prediction product',
    );
    need(
      prediction.product === 'statistical_model',
      "prediction.product: the matchday preview is the statistical model's clip (rule 6)",
    );
    const model = isBag(prediction.model) ? prediction.model : {};
    need(text(model.name), 'prediction.model.name: missing');
    need(
      typeof model.version === 'string' && SEMVER.test(model.version),
      'prediction.model.version: missing or not x.y.z (rule 5)',
    );
    need(instant(model.computed_at), 'prediction.model.computed_at: not an instant');
    if (instant(model.computed_at) && instant(input.as_of))
      need(
        Date.parse(model.computed_at) <= Date.parse(input.as_of),
        'prediction.model.computed_at: after as_of; a clip cannot show a forecast from its future',
      );
    const percent = isBag(prediction.percent) ? prediction.percent : {};
    const shares = (['home', 'draw', 'away'] as const).map((outcome) => percent[outcome]);
    if (shares.every((p): p is number => typeof p === 'number' && Number.isFinite(p) && p >= 0)) {
      const sum = shares.reduce((a, b) => a + b, 0);
      need(Math.abs(sum - 100) <= 0.2, `prediction.percent: sums to ${sum.toFixed(1)}, not 100`);
    } else {
      problems.push('prediction.percent: home, draw and away must be numbers of at least 0');
    }
  }

  need(instant(input.kickoff_at), 'kickoff_at: not an instant');
  need(instant(input.as_of), 'as_of: not an instant');
  if (instant(input.kickoff_at) && instant(input.as_of))
    need(
      Date.parse(input.as_of) < Date.parse(input.kickoff_at),
      'as_of: a preview is made before kick-off',
    );

  return problems;
}

/** The props, checked; throws with every problem named. */
export function parseClipProps<P extends ClipProps = MatchdayPreviewProps>(input: unknown): P {
  const problems = clipProblems(input);
  if (problems.length > 0) throw new Error(`Refused clip props:\n- ${problems.join('\n- ')}`);
  return input as P;
}
