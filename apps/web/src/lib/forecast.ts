import type {
  ForecastKind,
  MatchOutcome,
  ForecastUnavailableReason,
  ForecastVersion,
  ModelLeadingFactorKind,
  ModelProbabilities,
} from '@fmip/contracts';
import { DEFAULT_LOCALE, directionOf, isLocale, type Locale } from '@/i18n/locales';
import { interpolate, t, type MessageKey } from '@/i18n/messages';
import { FORECAST_REASON_KEY, formatFixed, formatPercent } from './words';
import { sharesToPercentages } from './triple';

/** The page's locale as the catalogue takes it. */
const asLocale = (locale: string): Locale => (isLocale(locale) ? locale : DEFAULT_LOCALE);

/**
 * Pure helpers for the forecast panel (T-065, blueprint 6.1–6.4). The panel
 * explains and never asserts certainty: every number here is a probability
 * with its wording, every version carries its computation time, and what
 * changed between versions is computed, not guessed.
 */

/** Percent to one decimal, e.g. 46.4. */
export const toPercent = (p: number): number => Math.round(p * 1000) / 10;

/**
 * The three probabilities as percentages that total exactly 100.0 (blueprint
 * 6.2: "must always total 100% after rounding"). The largest absorbs the
 * rounding gap, as the API does at four decimals.
 */
export function percentages(p: ModelProbabilities): ModelProbabilities {
  // The arithmetic itself lives in `lib/triple.ts` since T-135, because it
  // belongs to neither product: the community consensus needs the same
  // rounding, and calling a function typed to `ModelProbabilities` from that
  // panel would put a model type on the community surface (rule 6).
  return sharesToPercentages(p);
}

/**
 * One outcome of a stored triple as the page writes it (T-2052): always from
 * `percentages`, so every surface that names the same version's outcome --
 * the bar, the verdict, the versions list, the post-match evaluation -- shows
 * the same figure (`44.0%` everywhere, never `44.1%` in one place because the
 * raw probability was rounded on its own).
 */
export function formatOutcomePercent(
  locale: string,
  p: ModelProbabilities,
  outcome: MatchOutcome,
): string {
  return formatPercent(locale, percentages(p)[outcome]);
}

const KIND_KEY = {
  early: 'forecast.kind.early',
  lineups_predicted: 'forecast.kind.lineupsPredicted',
  lineups_confirmed: 'forecast.kind.lineupsConfirmed',
  manual: 'forecast.kind.manual',
} as const satisfies Record<ForecastKind, MessageKey>;

const FACTOR_KEY = {
  team_strength: 'forecast.factor.teamStrength',
  home_advantage: 'forecast.factor.homeAdvantage',
  attack_vs_defence: 'forecast.factor.attackVsDefence',
} as const satisfies Record<ModelLeadingFactorKind, MessageKey>;

/** Which kind of version it is, in the reader's words (T-1303). */
export function kindLabel(kind: ForecastKind, locale = 'en'): string {
  return t(asLocale(locale), KIND_KEY[kind]);
}

/** A leading factor's name, in the reader's words. */
export function factorLabel(factor: ModelLeadingFactorKind, locale = 'en'): string {
  return t(asLocale(locale), FACTOR_KEY[factor]);
}

/**
 * The leading factors a page lists, each measure once (T-2273). The model's
 * "attack against defence" is its "team strength" written another way: both
 * are the difference of the two sides' attack minus defence, so a version
 * stores one number twice. The stored version is untouched (rule 5); the page
 * says the number once.
 */
export function distinctFactors(
  factors: ForecastVersion['leading_factors'],
): NonNullable<ForecastVersion['leading_factors']> {
  const all = factors ?? [];
  const strength = all.find((f) => f.factor === 'team_strength');
  return all.filter((f) => f.factor !== 'attack_vs_defence' || f.magnitude !== strength?.magnitude);
}

/**
 * What a leading factor measures, in the reader's words (T-1552). The model
 * service writes the same English sentence for each factor kind, so the
 * panel says it from the catalogue by the kind instead of showing the
 * service's English on every page; team strength names the Elo prior only
 * when the version's stored inputs say it was used.
 */
export function factorNote(
  factor: ModelLeadingFactorKind,
  version: Pick<ForecastVersion, 'inputs'>,
  locale = 'en',
): string {
  const key =
    factor === 'team_strength' && version.inputs?.elo_used === true
      ? 'forecast.factorNote.teamStrengthElo'
      : FACTOR_NOTE_KEY[factor];
  return t(asLocale(locale), key);
}

const FACTOR_NOTE_KEY = {
  team_strength: 'forecast.factorNote.teamStrength',
  home_advantage: 'forecast.factorNote.homeAdvantage',
  attack_vs_defence: 'forecast.factorNote.attackVsDefence',
} as const satisfies Record<ModelLeadingFactorKind, MessageKey>;

/** Why a version has no probabilities, in the reader's words. */
export function unavailableLabel(reason: ForecastUnavailableReason, locale = 'en'): string {
  return t(asLocale(locale), FORECAST_REASON_KEY[reason]);
}

/**
 * The line the factor list adds when a version was computed without the Elo
 * prior (T-920, D-111), read from the inputs stored with it, never from the
 * source's state now. `null` when the prior was used, or when the version
 * reported no inputs (an unavailable one has no factors to qualify).
 */
export function priorNote(version: Pick<ForecastVersion, 'inputs'>, locale = 'en'): string | null {
  if (version.inputs === null || version.inputs.elo_used) return null;
  return t(asLocale(locale), 'forecast.noEloPrior');
}

/** The outcome the model gives the most probability, and whether it is a clear lead. */
export function favourite(p: ModelProbabilities): {
  outcome: 'home' | 'draw' | 'away';
  margin: number;
} {
  const entries: ['home' | 'draw' | 'away', number][] = [
    ['home', p.home],
    ['draw', p.draw],
    ['away', p.away],
  ];
  entries.sort((a, b) => b[1] - a[1]);
  const [first, second] = entries;
  return {
    outcome: first?.[0] ?? 'draw',
    margin: toPercent((first?.[1] ?? 0) - (second?.[1] ?? 0)),
  };
}

/**
 * The wording under the probabilities. Never "X will win": the model gives
 * every outcome a chance, and the sentence says how far apart they are.
 */
export function framing(p: ModelProbabilities, home: string, away: string, locale = 'en'): string {
  const l = asLocale(locale);
  const { outcome, margin } = favourite(p);
  const side = outcome === 'home' ? home : outcome === 'away' ? away : t(l, 'forecast.aDraw');
  return interpolate(t(l, margin < 5 ? 'forecast.framing.close' : 'forecast.framing.clear'), {
    side,
    margin: formatFixed(locale, margin, 1),
  });
}

export interface VersionChange {
  version: ForecastVersion;
  /** Percentage-point change of each outcome against the previous available version; null for the first. */
  delta: ModelProbabilities | null;
}

/** Oldest first; each available version compared with the previous available one. */
export function versionChanges(versions: ForecastVersion[]): VersionChange[] {
  let previous: ModelProbabilities | null = null;
  return versions.map((version) => {
    if (version.probabilities === null) return { version, delta: null };
    const current = percentages(version.probabilities);
    const delta =
      previous === null
        ? null
        : {
            home: Math.round((current.home - previous.home) * 10) / 10,
            draw: Math.round((current.draw - previous.draw) * 10) / 10,
            away: Math.round((current.away - previous.away) * 10) / 10,
          };
    previous = current;
    return { version, delta };
  });
}

/** "Liverpool +3.2, draw −1.0, Manchester United −2.2 after confirmed line-ups". */
export function describeChange(
  change: VersionChange,
  home: string,
  away: string,
  locale = 'en',
): string | null {
  if (change.delta === null) return null;
  const l = asLocale(locale);
  // `+3.2` / `−1.0` / `0.0` in the locale's digits, the minus U+2212 as the
  // tables write it (T-2028). On a right-to-left page each one is isolated
  // left to right, or the sign moves to the far side of its number.
  const rtl = directionOf(locale) === 'rtl';
  const sign = (n: number): string => {
    const text = `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatFixed(locale, Math.abs(n), 1)}`;
    return rtl ? `⁦${text}⁩` : text;
  };
  const d = change.delta;
  const kind = kindLabel(change.version.kind, locale).toLowerCase();
  if (d.home === 0 && d.draw === 0 && d.away === 0) {
    return interpolate(t(l, 'forecast.change.none'), { kind });
  }
  return interpolate(t(l, 'forecast.change.moved'), {
    home,
    homeDelta: sign(d.home),
    drawDelta: sign(d.draw),
    away,
    awayDelta: sign(d.away),
    kind,
  });
}
