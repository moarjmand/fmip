import type { LeaderboardScope } from '@fmip/contracts';
import { RATING_FORMULA_V1 } from './formula';

/**
 * Leaderboard rules (blueprint 9.3), version 1. The board ranks members by
 * their current rating; the minimum-sample filter is what keeps a member with
 * one lucky result from ranking above established performers, so it has a
 * floor the request cannot go under. The floor is the formula's version-1
 * provisional threshold, a constant: the console's provisional count
 * (`rating_threshold_version`, D-152) can later move apart from it, so the
 * site words the floor as "ranked from", never as "provisional until".
 */
export interface LeaderboardRules {
  version: string;
  /** The lowest minimum-sample filter the board accepts. */
  floor: number;
  /** Filter values the UI offers. All at or above the floor. */
  presets: number[];
  defaultLimit: number;
  maxLimit: number;
  /**
   * The all-time board's recency rule (T-2061, D-500, from 1.1.0): a member
   * is listed only with a settled prediction settled within this many days
   * of now. The rating itself is untouched and stays on the profile; the
   * month, season and competition boards are computed over their own
   * settlements and do not apply it.
   */
  activeWithinDays: number;
}

/**
 * Version 1 of the rules. 1.0.0 (T-055) ranked the newest snapshot of every
 * active account behind the floor, with no recency condition, so a member who
 * stopped after a lucky run stayed on top for good (sec-2026-12-08-01). 1.1.0
 * (T-2061, D-500) adds `activeWithinDays`: blueprint 9.1, the score reflects
 * current performance. The floor, presets and page sizes are unchanged.
 */
export const LEADERBOARD_RULES_V1: LeaderboardRules = {
  version: 'leaderboard@1.1.0',
  floor: RATING_FORMULA_V1.provisionalBelow,
  presets: [RATING_FORMULA_V1.provisionalBelow, RATING_FORMULA_V1.establishedAt, 100],
  defaultLimit: 50,
  maxLimit: 100,
  activeWithinDays: 60,
};

const DAY_MS = 86_400_000;

/**
 * The earliest `settled_at` that keeps a member on the all-time board at
 * `now` (T-2061): exactly `activeWithinDays` days before it, inclusive. One
 * clock -- the caller's -- decides, never the database's.
 */
export function activeSince(now: Date, rules: LeaderboardRules = LEADERBOARD_RULES_V1): Date {
  return new Date(now.getTime() - rules.activeWithinDays * DAY_MS);
}

/**
 * Which settlements a board ranks (T-641). `month` is `YYYY-MM`, UTC; a
 * missing month means the current one. `season` is a season label; `null`
 * means the newest season with a settled prediction.
 */
export type PeriodQuery =
  | { kind: 'all' }
  | { kind: 'month'; month: string | null }
  | { kind: 'season'; label: string | null };

export interface LeaderboardQuery {
  minSettled: number;
  limit: number;
  offset: number;
  scope: LeaderboardScope;
  period: PeriodQuery;
  /** T-843: rate only the settlements on this competition's fixtures; null for all. */
  competition: string | null;
  /** T-844: rank only members whose interface language has this primary subtag; null for all. */
  language: string | null;
}

/** `2026-09` from 2000-01 to 2999-12, or null. */
export function monthOf(value: string): string | null {
  const match = /^(2\d{3})-(0[1-9]|1[0-2])$/.exec(value);
  return match === null ? null : value;
}

/** A month's bounds, UTC: `from` inclusive, `to` exclusive. */
export function monthBounds(month: string): { from: string; to: string } {
  const [year, index] = month.split('-').map(Number) as [number, number];
  return {
    from: new Date(Date.UTC(year, index - 1, 1)).toISOString(),
    to: new Date(Date.UTC(year, index, 1)).toISOString(),
  };
}

/** The calendar month `now` falls in, UTC. */
export function currentMonth(now: Date): string {
  return now.toISOString().slice(0, 7);
}

export type ParsedLeaderboardQuery =
  { ok: true; query: LeaderboardQuery } | { ok: false; fields: Record<string, string> };

/** Fastify hands a repeated parameter over as an array; the first one counts. */
function first(value: unknown): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function integer(value: string): number | null {
  return /^\d{1,9}$/.test(value) ? Number(value) : null;
}

/**
 * Parses `min_settled`, `limit`, `offset`, `scope`, `period`, `month`,
 * `season`, `competition` (T-843, an id) and `language` (T-844, a primary
 * language subtag such as `ar`), naming every bad field at once. Absent fields take the rules'
 * defaults; a `min_settled` under the floor is refused rather than raised, so
 * the caller learns the rule -- on a month or season board exactly as on the
 * all-time one (D-037, D-060).
 */
export function parseLeaderboardQuery(
  raw: Record<string, unknown>,
  rules: LeaderboardRules = LEADERBOARD_RULES_V1,
): ParsedLeaderboardQuery {
  const fields: Record<string, string> = {};
  let minSettled = rules.floor;
  let limit = rules.defaultLimit;
  let offset = 0;

  const min = first(raw.min_settled);
  if (min !== undefined) {
    const n = integer(min);
    if (n === null) fields.min_settled = 'Must be a whole number.';
    else if (n < rules.floor) fields.min_settled = `Must be at least ${rules.floor}.`;
    else minSettled = n;
  }

  const lim = first(raw.limit);
  if (lim !== undefined) {
    const n = integer(lim);
    if (n === null || n < 1 || n > rules.maxLimit)
      fields.limit = `Must be a whole number from 1 to ${rules.maxLimit}.`;
    else limit = n;
  }

  const off = first(raw.offset);
  if (off !== undefined) {
    const n = integer(off);
    if (n === null) fields.offset = 'Must be a whole number.';
    else offset = n;
  }

  let scope: LeaderboardScope = 'everyone';
  const sc = first(raw.scope);
  if (sc !== undefined) {
    if (sc === 'everyone' || sc === 'friends') scope = sc;
    else fields.scope = 'Must be everyone or friends.';
  }

  let period: PeriodQuery = { kind: 'all' };
  const per = first(raw.period);
  const mon = first(raw.month);
  const sea = first(raw.season);
  if (per === undefined || per === 'all') {
    if (mon !== undefined) fields.month = 'Only with period=month.';
    if (sea !== undefined) fields.season = 'Only with period=season.';
  } else if (per === 'month') {
    const month = mon === undefined ? null : monthOf(mon);
    if (mon !== undefined && month === null) fields.month = 'Must be a month as YYYY-MM.';
    if (sea !== undefined) fields.season = 'Only with period=season.';
    period = { kind: 'month', month };
  } else if (per === 'season') {
    // A label is bound as a parameter and compared, never interpreted; this
    // only keeps the error honest for something no season could be called.
    if (sea !== undefined && !/^[0-9A-Za-z/ ._-]{1,32}$/.test(sea))
      fields.season = 'Must be a season label such as 2025/26.';
    if (mon !== undefined) fields.month = 'Only with period=month.';
    period = { kind: 'season', label: sea ?? null };
  } else {
    fields.period = 'Must be all, month or season.';
  }

  let competition: string | null = null;
  const comp = first(raw.competition);
  if (comp !== undefined) {
    if (UUID.test(comp)) competition = comp.toLowerCase();
    else fields.competition = 'Must be a competition id.';
  }

  let language: string | null = null;
  const lang = first(raw.language);
  if (lang !== undefined) {
    if (/^[a-z]{2,3}$/i.test(lang)) language = lang.toLowerCase();
    else fields.language = 'Must be a language code such as ar.';
  }

  return Object.keys(fields).length > 0
    ? { ok: false, fields }
    : { ok: true, query: { minSettled, limit, offset, scope, period, competition, language } };
}
