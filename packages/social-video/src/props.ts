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
 *   the countdown's "now" (`as_of`) is a prop, never the clock.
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
  /** The instant the clip's first frame stands for; the countdown runs from it. */
  as_of: string;
  prediction: {
    product: 'statistical_model';
    model: { name: string; version: string; computed_at: string };
    percent: Record<Outcome, number>;
  };
};

/**
 * The on-frame attribution line (D-454's open question 2). A constant, so no
 * caller can put other words, or an address, in its place (T-2120).
 */
export const DISCLOSURE: Readonly<Required<Localised>> = {
  en: 'Automated graphic · data: Stadiomind',
  fa: 'گرافیک خودکار · داده: Stadiomind',
};

/**
 * The shape of `MatchdayPreviewProps`, key by key: `true` marks a leaf (a
 * string, a number or null), an object a nested bag. Any key not named here
 * is refused at every depth (T-2120), so a picture or a second prediction
 * product cannot ride along under a name nobody thought to forbid.
 */
type Shape = { readonly [key: string]: true | Shape };
const LOCALISED: Shape = { en: true, fa: true };
const TEAM: Shape = { name: LOCALISED, code: true, colour: true };
const SHAPE: Shape = {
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
function shapeProblems(value: unknown, shape: true | Shape, path: string): string[] {
  if (Array.isArray(value)) return [`${path}: a list is not a matchday-preview prop`];
  if (typeof value === 'string' && ADDRESS.test(value))
    return [`${path}: an address is not allowed (D-454 point 5)`];
  if (shape === true) {
    return isBag(value) ? [`${path}: an object where a single value belongs`] : [];
  }
  if (!isBag(value)) return []; // missing or wrong-typed: the field checks name it
  const problems: string[] = [];
  for (const [key, inner] of Object.entries(value)) {
    const at = path === '' ? key : `${path}.${key}`;
    const allowed = Object.hasOwn(shape, key) ? shape[key] : undefined;
    if (allowed === undefined) {
      problems.push(
        `${at}: not a matchday-preview prop; no picture, address or second prediction product (rule 6) rides along`,
      );
    } else {
      problems.push(...shapeProblems(inner, allowed, at));
    }
  }
  return problems;
}

/**
 * Every reason these props may not become a clip; empty when they may. Takes
 * `unknown` because the props come from a file or a queue, not from a type.
 */
export function clipProblems(input: unknown): string[] {
  if (!isBag(input)) return ['props: not an object'];
  const problems: string[] = [];
  const need = (ok: boolean, message: string): void => {
    if (!ok) problems.push(message);
  };

  need(input.format === 'matchday-preview', 'format: not "matchday-preview"');
  need(LOCALES.includes(input.locale as ClipLocale), 'locale: not "en" or "fa"');
  need(
    typeof input.fixture_id === 'string' && UUID.test(input.fixture_id),
    'fixture_id: not a UUID',
  );

  problems.push(...shapeProblems(input, SHAPE, ''));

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
  need(instant(input.as_of), 'as_of: not an instant');
  if (instant(input.kickoff_at) && instant(input.as_of))
    need(
      Date.parse(input.as_of) < Date.parse(input.kickoff_at),
      'as_of: a preview is made before kick-off',
    );

  return problems;
}

/** The props, checked; throws with every problem named. */
export function parseClipProps(input: unknown): MatchdayPreviewProps {
  const problems = clipProblems(input);
  if (problems.length > 0) throw new Error(`Refused clip props:\n- ${problems.join('\n- ')}`);
  return input as MatchdayPreviewProps;
}
