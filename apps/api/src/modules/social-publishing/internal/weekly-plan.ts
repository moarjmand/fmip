import type {
  PublicModelAccuracyResponse,
  SocialNetwork,
  SocialVideoWeeklyModelCheckProps,
  SocialWeekPayload,
} from '@fmip/contracts';
import { SOCIAL_VIDEO_WEEK_MINIMUM_MATCHES } from '@fmip/contracts/console';
import { fitsNetwork } from './social-rules';

/**
 * The weekly model check (T-1937, D-454 point 11): the statistical model's
 * record over one ISO week, exactly as the public accuracy page counts it
 * (`GET /model/accuracy?period=week`, `EvaluationService.publicAccuracy`):
 * matches scored, how often the most likely outcome happened, the Brier
 * score, the published versions that scored that week. Read, never computed
 * again; only the model (rule 6).
 *
 * Only a week the page calls complete is drawn -- every match of it scored or
 * past the evaluation window -- so a clip's figures never change after it is
 * made; and only one with at least `SOCIAL_VIDEO_WEEK_MINIMUM_MATCHES`. The
 * newest such week of the last three not yet drawn is the one.
 */

/** How far back a week may still be drawn: a complete week can take about ten days to close. */
export const WEEK_LOOKBACK_DAYS = 21;
/** A Brier score a uniform forecast (one in three each) scores on any match: 2/3. */
export const UNIFORM_BRIER = 2 / 3;

export interface WeekPlan {
  key: string;
  props: SocialVideoWeeklyModelCheckProps;
  facts: Record<string, unknown>;
}

const DAY = 86_400_000;
const dayBefore = (day: string): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) - DAY).toISOString().slice(0, 10);

/** `dixon-coles-elo@0.7.0` as a name and a version. */
function splitVersion(version: string): { name: string; version: string } {
  const at = version.lastIndexOf('@');
  return at <= 0
    ? { name: 'The Stadiomind model', version }
    : { name: version.slice(0, at), version: version.slice(at + 1) };
}

/** The week to draw now, or null. `drawn` holds the ISO weeks that already have a clip. */
export function weekPlan(
  accuracy: PublicModelAccuracyResponse,
  drawn: ReadonlySet<string>,
  now: Date,
): WeekPlan | null {
  const since = now.getTime() - WEEK_LOOKBACK_DAYS * DAY;
  const point = [...accuracy.overall.points]
    .reverse()
    .find(
      (p) =>
        p.complete &&
        p.matches >= SOCIAL_VIDEO_WEEK_MINIMUM_MATCHES &&
        p.accuracy !== null &&
        p.brier !== null &&
        Date.parse(`${p.period_start}T00:00:00Z`) >= since &&
        !drawn.has(p.period),
    );
  if (point === undefined) return null;
  const versions = accuracy.versions
    .filter((v) => v.points.some((p) => p.period === point.period && p.matches > 0))
    .map((v) => splitVersion(v.model_version));
  if (versions.length === 0) return null;
  const names = new Set(versions.map((v) => v.name));
  const name = names.size === 1 ? versions[0]!.name : 'The Stadiomind model';
  const hits = Math.round(point.accuracy! * point.matches);
  const props: SocialVideoWeeklyModelCheckProps = {
    format: 'weekly-model-check',
    locale: 'en',
    week: { key: point.period, from: point.period_start, to: dayBefore(point.period_end) },
    record: {
      product: 'statistical_model',
      model: {
        name,
        versions: versions.map((v) => (names.size === 1 ? v.version : `${v.name}@${v.version}`)),
      },
      matches: point.matches,
      hits,
      misses: point.matches - hits,
      brier: Math.round(point.brier! * 1000) / 1000,
    },
  };
  return {
    key: point.period,
    props,
    facts: {
      week: props.week,
      product: 'statistical_model',
      source: 'model_accuracy_week',
      accuracy: point.accuracy,
      record: props.record,
    },
  };
}

/** The post's frozen payload: the week and its record, and the week's end as its moment. */
export function weekPayload(props: SocialVideoWeeklyModelCheckProps): SocialWeekPayload {
  return {
    kind: 'weekly_model_check',
    week: props.week,
    record: props.record,
    kick_off: `${props.week.to}T23:59:59.000Z`,
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayText = (day: string): string => {
  const d = new Date(`${day}T00:00:00Z`);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
};

/** The week as words: "30 Nov – 6 Dec 2026". */
export function weekText(week: { from: string; to: string }): string {
  return `${dayText(week.from)} – ${dayText(week.to)} ${week.to.slice(0, 4)}`;
}

/**
 * The fixed English caption of a network (T-1937): the model named with its
 * version or versions, the record as the page counts it, the uniform guess
 * beside each figure, the page's link on X, the handle on Instagram. Null when
 * it does not fit the network.
 */
export function weekCaption(
  props: SocialVideoWeeklyModelCheckProps,
  network: SocialNetwork,
  link: string,
  host: string | null,
): string | null {
  const { record } = props;
  const share = (Math.round((record.hits / record.matches) * 1000) / 10).toFixed(1);
  const model = `${record.model.name} ${record.model.versions.join(', ')}`;
  const lines = [
    `The Stadiomind model's week, ${weekText(props.week)}`,
    '',
    `Most likely outcome happened in ${record.hits} of ${record.matches} matches (${share}%; a uniform guess gets one in three).`,
    `Brier score ${record.brier.toFixed(3)} (lower is better; a uniform guess scores ${UNIFORM_BRIER.toFixed(3)}).`,
    `Model: ${model}`,
    '',
    network === 'x' ? link : host === null ? '' : `Stadiomind · ${host}`,
  ];
  const body = lines.join('\n').trim();
  return fitsNetwork(body, network) ? body : null;
}
