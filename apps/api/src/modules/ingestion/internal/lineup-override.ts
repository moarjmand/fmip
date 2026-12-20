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
import type { NormalisedLineup, NormalisedPlayerStat, Position, Side } from '@fmip/ingestion';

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

/** The other side of a match. */
export function otherSide(side: Side): Side {
  return side === 'home' ? 'away' : 'home';
}

/**
 * Whose rules name an own goal's scorer (T-2192): the scorer's own side,
 * which is not always the side the incident is filed under. The contract
 * files an incident under the side credited (`NormalisedIncident.side`), so
 * an own goal's scorer is the other side's player; some feeds file it under
 * the scorer's own side instead (`goals_disagree` accepts both). The stored
 * line-ups decide when they can: `listed.filed` says the filed side's reading
 * of the id (its rule's person, else the mapping) is in the filed side's
 * line-up, `listed.other` the same for the other side. Only a reading found
 * on the filed side and not on the other says the feed filed it under the
 * scorer; otherwise, including the same id on both line-ups, the contract's
 * reading stands. `lineup-fix.mjs` keeps an identical copy,
 * `ownGoalScorerSide` (T-2194, a plain script cannot import this): change
 * both together.
 */
export function ownGoalRuleSide(filed: Side, listed: { filed: boolean; other: boolean }): Side {
  return listed.filed && !listed.other ? filed : otherSide(filed);
}

/**
 * A line-up answer whose two lists were filed under the wrong teams (T-1628,
 * D-294), put the right way round so an editor's rules (keyed to a club) are
 * applied to the club the rows end under (T-2192). Only the players move, as
 * `align_lineup_sides` moves only the rows: the formation, coach and shirt
 * colour stay with their half. A moved player is no captain and has no place
 * in the shape, as that function writes him: the armband and the grid were
 * the other list's.
 */
export function lineupTurned(lineup: NormalisedLineup): NormalisedLineup {
  const moved = (players: NormalisedLineup['home']['players']) =>
    players.map((player) => ({ ...player, isCaptain: false, grid: null }));
  return {
    ...lineup,
    home: { ...lineup.home, players: moved(lineup.away.players) },
    away: { ...lineup.away, players: moved(lineup.home.players) },
  };
}

/** Who one row of a player-statistics answer names on each side, and whether a rule names its id. */
export interface StatReading {
  /** The id's person on the side the row is filed under. */
  filed: string | null;
  /** The id's person on the other side. */
  other: string | null;
  ruled: boolean;
}

/**
 * A player-statistics answer put on the sides the match's own stored minutes
 * give (T-2192): a row stays where it is filed when its person there has
 * stored minutes on that side, goes to the other side when the id's person
 * there has them there, and otherwise stays. Nothing else decides here: the
 * first write is left to `align_lineup_sides` (D-294), and these minutes are
 * what it arbitrated. `turnRuled` (the redo of a first write the function
 * found the wrong way round) also turns each row whose id a rule names: such
 * an id names different people on the two sides, so the function could not
 * move its rows itself.
 */
export function statisticsOnStoredSides(
  statistics: readonly NormalisedPlayerStat[],
  readings: readonly StatReading[],
  minutes: ReadonlyMap<Side, ReadonlySet<string>>,
  options: { turnRuled?: boolean } = {},
): NormalisedPlayerStat[] {
  const has = (side: Side, person: string | null) =>
    person !== null && (minutes.get(side)?.has(person) ?? false);
  return statistics.map((stat, i) => {
    const reading = readings[i];
    if (reading === undefined) return stat;
    const other = otherSide(stat.side);
    if (options.turnRuled === true && reading.ruled) return { ...stat, side: other };
    if (has(stat.side, reading.filed)) return stat;
    return has(other, reading.other) ? { ...stat, side: other } : stat;
  });
}
