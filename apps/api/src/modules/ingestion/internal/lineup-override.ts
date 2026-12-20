/**
 * A line-up place corrected by an editor (T-2189, D-533).
 *
 * The provider sometimes files a player in one side's line-up under another
 * player's id, or leaves a player out. Our mapping is right -- the id names
 * the right person on his own club -- so the correction is about what the id
 * means on one side: in one match, or in every match of a club in a season.
 * `lineup_override` holds the rules (written only by
 * `packages/db/scripts/lineup-fix.mjs`); the store loads the active ones once
 * per fixture it writes and asks `applyOverride` before it looks an id up, so
 * the next ask keeps the correction instead of writing the feed's person
 * back.
 *
 * Pure: the query is in `IngestStore`; this file only decides.
 */
import type { Position, Side } from '@fmip/ingestion';

/** One active rule as the store reads it; the person already followed through a merge. */
export interface OverrideRow {
  /** The rule's id, recorded where ingestion applies it (`lineup_override_applied`). */
  id: string;
  side: Side;
  /** `match`: this side of this fixture; `club`: the side's club in the fixture's season. */
  scope: 'match' | 'club';
  kind: 'person' | 'drop' | 'add';
  externalId: string | null;
  personId: string | null;
  role: 'starter' | 'bench' | null;
  shirtNumber: number | null;
  position: Position | null;
}

/** What an id means on one side. */
export type Override =
  { kind: 'person'; personId: string; ruleId: string } | { kind: 'drop'; ruleId: string };

/** A player the feed left out, kept on the side with the place the editor gave. */
export interface AddedPlace {
  ruleId: string;
  personId: string;
  role: 'starter' | 'bench';
  shirtNumber: number | null;
  position: Position | null;
}

/** The rules of one side: by provider id, and the players added to it. */
export interface SideOverrides {
  byExternalId: ReadonlyMap<string, Override>;
  adds: readonly AddedPlace[];
}

/** A fixture's rules by side. A side with none is absent. */
export type FixtureOverrides = ReadonlyMap<Side, SideOverrides>;

export const NO_OVERRIDES: FixtureOverrides = new Map();

/**
 * The rules of each side of a fixture from its active rows. A match rule
 * wins over a club-season rule for the same id, whatever order they come in.
 */
export function fixtureOverrides(rows: readonly OverrideRow[]): FixtureOverrides {
  const sides = new Map<Side, { byExternalId: Map<string, Override>; adds: AddedPlace[] }>();
  const decided = new Map<string, OverrideRow['scope']>();
  for (const row of rows) {
    let side = sides.get(row.side);
    if (side === undefined) {
      side = { byExternalId: new Map(), adds: [] };
      sides.set(row.side, side);
    }
    if (row.kind === 'add') {
      // An add is a match rule only (the table's check); a row without its
      // person or role is not one, and is not guessed at.
      if (row.personId === null || row.role === null) continue;
      if (side.adds.some((add) => add.personId === row.personId)) continue;
      side.adds.push({
        ruleId: row.id,
        personId: row.personId,
        role: row.role,
        shirtNumber: row.shirtNumber,
        position: row.position,
      });
      continue;
    }
    if (row.externalId === null) continue;
    const key = `${row.side}:${row.externalId}`;
    const before = decided.get(key);
    if (before === 'match' || (before === 'club' && row.scope === 'club')) continue;
    let override: Override;
    if (row.kind === 'drop') {
      override = { kind: 'drop', ruleId: row.id };
    } else if (row.personId !== null) {
      override = { kind: 'person', personId: row.personId, ruleId: row.id };
    } else {
      continue;
    }
    side.byExternalId.set(row.externalId, override);
    decided.set(key, row.scope);
  }
  return sides;
}

/**
 * What the rules of a side say about a provider id: a person, nobody
 * (`drop`), or nothing, and the id is looked up as usual. An incident with no
 * side, or an id the answer does not give, takes no rule.
 */
export function applyOverride(
  rules: SideOverrides | undefined,
  externalId: string | null | undefined,
): Override | null {
  if (rules === undefined || externalId === null || externalId === undefined) return null;
  if (externalId === '') return null;
  return rules.byExternalId.get(externalId) ?? null;
}

/**
 * A club's squad rules (the club-season rules of its current seasons, never
 * a match's) by provider id. Two seasons naming the same id differently is
 * no rule at all: the listing's own mapping is kept.
 */
export function squadOverrides(
  rows: readonly {
    id: string;
    externalId: string;
    kind: 'person' | 'drop';
    personId: string | null;
  }[],
): ReadonlyMap<string, Override> {
  const rules = new Map<string, Override>();
  const contested = new Set<string>();
  for (const row of rows) {
    const override: Override | null =
      row.kind === 'drop'
        ? { kind: 'drop', ruleId: row.id }
        : row.personId === null
          ? null
          : { kind: 'person', personId: row.personId, ruleId: row.id };
    if (override === null) continue;
    const before = rules.get(row.externalId);
    if (before !== undefined && !sameOverride(before, override)) contested.add(row.externalId);
    rules.set(row.externalId, override);
  }
  for (const id of contested) rules.delete(id);
  return rules;
}

function sameOverride(a: Override, b: Override): boolean {
  if (a.kind === 'drop' || b.kind === 'drop') return a.kind === b.kind;
  return a.personId === b.personId;
}

/**
 * The shirts a side's added players hold (T-2189): a feed place given one of
 * them is written without it, so the shirt does not change hands on every
 * ask. An add the answer lists itself holds nothing here.
 */
export function addedShirts(
  rules: SideOverrides | undefined,
  placedByFeed: ReadonlySet<string>,
): ReadonlySet<number> {
  const shirts = new Set<number>();
  for (const add of rules?.adds ?? []) {
    if (add.shirtNumber !== null && !placedByFeed.has(add.personId)) shirts.add(add.shirtNumber);
  }
  return shirts;
}
