"""The fit of the practice page and the sums it refits from (T-2498, D-662).

Three outcomes, the draw as the zero, the league's usual rates as the offset,
and one set of weights for every league. Strength and the constant are free;
every other weight pays ``PENALTY`` times its square. Each half-year is scored
by the fit made on the matches before it.

**A press of the button refits without the matches.** An edition stores, for
each half-year, the strength-only fit and the first and second derivatives of
the log loss there over all the numbers, without the penalty (``Sums``).
Choosing some families takes their rows and columns, adds ``PENALTY`` to the
second derivative of each but strength and the constant, and solves once
(``refit``). That step *is* the page's fit, here and in the API's TypeScript:
its score is within 0.2 points of the fit iterated to the end, and the tests
hold it there.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime

import numpy as np
from numpy.typing import NDArray

from .families import AWAY_WIN, FAMILIES, HOME_WIN, STRENGTH, Family, Floats, Ints, Table

Rows = NDArray[np.intp]

#: Chosen on the matches of 2021/22 alone, before the practice period, and never again.
PENALTY = 1000.0
#: A scaled number goes no further than this from nothing.
LIMIT = 4.0
#: Known for fewer training matches than this, a number is silent in that half-year.
FEWEST_KNOWN = 1000
STEPS = 12


def _month(year: int, month: int) -> int:
    return int(datetime(year, month, 1, tzinfo=UTC).timestamp())


#: Learned from this day on; what is older only warms the numbers up.
LEARN_FROM = _month(2020, 7)
#: The first practice half-year, and the day the sealed matches begin: no run scores them.
PRACTICE_FROM = (2022, 7)
SEALED_FROM = (2026, 7)


@dataclass(frozen=True, slots=True)
class HalfYear:
    """One stretch of matches scored by the fit made before it."""

    name: str
    begins: int
    #: The first second after it.
    ends: int


def half_years(
    first: tuple[int, int] = PRACTICE_FROM, end: tuple[int, int] = SEALED_FROM
) -> tuple[HalfYear, ...]:
    """The half-years from one January or July to another, e.g. ``2022-H2`` to ``2026-H1``."""
    out: list[HalfYear] = []
    year, month = first
    while (year, month) < end:
        name = f"{year}-H{1 if month == 1 else 2}"
        after = (year, 7) if month == 1 else (year + 1, 1)
        out.append(HalfYear(name, _month(year, month), _month(*after)))
        year, month = after
    return tuple(out)


@dataclass(frozen=True, slots=True)
class Scale:
    """How a number is brought to the others' size, learned from the training matches.

    Less its mean, over its spread; then less what strength already says of it,
    over what spread is left. One array an item, by ``NUMBERS``.
    """

    mean: Floats
    spread: Floats
    #: The straight line from strength, and strength's mean where the number is known.
    slope: Floats
    centre: Floats
    rest: Floats
    #: Too seldom known, or always the same: it says nothing.
    silent: NDArray[np.bool_]

    def apply(self, values: Floats, unknown: float = 0.0) -> Floats:
        """The scaled numbers; 0, which adds nothing, where a number is unknown or silent."""
        out = np.full_like(values, unknown)
        strength = (values[:, 0] - self.mean[0]) / self.spread[0]
        for j in np.flatnonzero(~self.silent):
            scaled = (values[:, j] - self.mean[j]) / self.spread[j]
            if j != 0:
                scaled = (scaled - self.slope[j] * (strength - self.centre[j])) / self.rest[j]
            out[:, j] = np.where(np.isnan(scaled), unknown, np.clip(scaled, -LIMIT, LIMIT))
        return out


def learn_scale(values: Floats) -> Scale:
    """The scale of the numbers over these training matches. Strength is known for every match."""
    n = values.shape[1]
    mean, slope, centre = np.zeros(n), np.zeros(n), np.zeros(n)
    spread, rest = np.ones(n), np.ones(n)
    silent = np.ones(n, dtype=np.bool_)
    strength = (values[:, 0] - values[:, 0].mean()) / values[:, 0].std()
    for j in range(n):
        known = ~np.isnan(values[:, j])
        number = values[known, j]
        if len(number) < FEWEST_KNOWN or number.std() == 0:
            continue
        silent[j] = False
        mean[j], spread[j] = number.mean(), number.std()
        if j == 0:
            continue
        scaled = (number - mean[j]) / spread[j]
        centre[j] = strength[known].mean()
        beside = strength[known] - centre[j]
        slope[j] = (scaled @ beside) / (beside @ beside)
        rest[j] = (scaled - slope[j] * beside).std()
    return Scale(mean, spread, slope, centre, rest, silent)


def log_chances(scores: Floats) -> Floats:
    """The logs of the three chances from their scores, a row a match."""
    scores = scores - scores.max(axis=1, keepdims=True)
    out: Floats = scores - np.log(np.exp(scores).sum(axis=1, keepdims=True))
    return out


def _penalties(numbers: int, penalty: float) -> Floats:
    """What each weight of one side pays: strength, the first, and the constant nothing."""
    return np.array([0.0, *[2 * penalty] * (numbers - 1), 0.0])


def _derivatives(
    design: Floats, base: Floats, outcomes: Ints, weights: Floats
) -> tuple[Floats, Floats]:
    """Of the summed log loss, without the penalty: home weights first, then away."""
    m = design.shape[1]
    scores = base.copy()
    scores[:, HOME_WIN] += design @ weights[:m]
    scores[:, AWAY_WIN] += design @ weights[m:]
    chances = np.exp(log_chances(scores))
    home, away = chances[:, HOME_WIN], chances[:, AWAY_WIN]
    first = np.concatenate(
        [design.T @ (home - (outcomes == HOME_WIN)), design.T @ (away - (outcomes == AWAY_WIN))]
    )
    second = np.empty((2 * m, 2 * m))
    second[:m, :m] = design.T @ (design * (home * (1 - home))[:, None])
    second[m:, m:] = design.T @ (design * (away * (1 - away))[:, None])
    second[:m, m:] = -(design.T @ (design * (home * away)[:, None]))
    second[m:, :m] = second[:m, m:].T
    return first, second


def _design(scaled: Floats) -> Floats:
    return np.column_stack([scaled, np.ones(len(scaled))])


def fit(scaled: Floats, base: Floats, outcomes: Ints, penalty: float = PENALTY) -> Floats:
    """The weights, fitted to the end: a column's home and away weights, the constant's last.

    The first column is strength and is free, as the constant is. Returns
    ``2 x (columns + 1)`` weights in one row, the home side's first.
    """
    design = _design(scaled)
    pays = np.tile(_penalties(scaled.shape[1], penalty), 2)
    weights = np.zeros(len(pays))
    for _ in range(STEPS):
        first, second = _derivatives(design, base, outcomes, weights)
        # A column of nothing but zeros has no second derivative of its own.
        step = np.linalg.solve(second + np.diag(pays + 1e-9), first + pays * weights)
        weights = weights - step
        if np.abs(step).max() < 1e-6:
            break
    return weights


@dataclass(frozen=True, slots=True)
class Sums:
    """What an edition stores of one half-year's training matches: no match, and no result.

    The weights of strength fitted alone (0 for every other number), and the
    derivatives of the log loss there.
    """

    start: Floats
    first: Floats
    second: Floats


def sums(scaled: Floats, base: Floats, outcomes: Ints) -> Sums:
    m = scaled.shape[1] + 1
    alone = fit(scaled[:, :1], base, outcomes)
    start = np.zeros(2 * m)
    start[[0, m - 1, m, 2 * m - 1]] = alone
    first, second = _derivatives(_design(scaled), base, outcomes, start)
    return Sums(start, first, second)


def numbers_of(keys: Collection[str], families: Sequence[Family] = FAMILIES) -> list[int]:
    """The columns of these families, in the table's order."""
    unknown = set(keys) - {f.key for f in families}
    if unknown:
        raise ValueError(f"no such family: {', '.join(sorted(unknown))}")
    owners = [family.key for family in families for _ in family.numbers]
    return [j for j, owner in enumerate(owners) if owner in keys]


def refit(stored: Sums, columns: Sequence[int], penalty: float = PENALTY) -> Floats:
    """The weights of these columns and the constant, in one step from strength alone.

    Same layout as ``fit``'s. ``columns`` has strength first: the others are
    learned as what they add to it.
    """
    if not columns or columns[0] != 0:
        raise ValueError("strength is always in the fit")
    m = len(stored.start) // 2
    side = [*columns, m - 1]
    chosen = np.array([*side, *(m + j for j in side)])
    pays = np.tile(_penalties(len(columns), penalty), 2)
    second = stored.second[np.ix_(chosen, chosen)] + np.diag(pays)
    # Where the start is not 0 nothing is paid, so the penalty adds nothing to the first.
    step = np.linalg.solve(second, stored.first[chosen])
    out: Floats = stored.start[chosen] - step
    return out


def forecast(scaled: Floats, base: Floats, weights: Floats, dials: Sequence[float]) -> Floats:
    """The logs of the three chances; ``dials`` turns each column (1 is as learned)."""
    m = scaled.shape[1] + 1
    turned = _design(scaled * np.asarray(dials, dtype=np.float64))
    scores = base.copy()
    scores[:, HOME_WIN] += turned @ weights[:m]
    scores[:, AWAY_WIN] += turned @ weights[m:]
    return log_chances(scores)


def losses(logs: Floats, outcomes: Ints) -> Floats:
    """The log loss of each match."""
    out: Floats = -logs[np.arange(len(outcomes)), outcomes]
    return out


@dataclass(frozen=True, slots=True)
class Practised:
    """One half-year: the matches it scores, their numbers as scaled before it, and its sums."""

    half_year: HalfYear
    rows: Rows
    scaled: Floats
    scale: Scale
    sums: Sums
    #: How many matches it was learned from.
    learned_from: int


def practise(table: Table, periods: Sequence[HalfYear]) -> tuple[Practised, ...]:
    """Each half-year as the edition keeps it. One that reaches past ``SEALED_FROM`` is refused."""
    if any(period.ends > _month(*SEALED_FROM) for period in periods):
        raise ValueError("the matches from July 2026 on are sealed: no run scores them")
    out: list[Practised] = []
    for period in periods:
        scale, stored, learned = learn(table, period.begins)
        inside = (table.kickoffs >= period.begins) & (table.kickoffs < period.ends)
        rows = np.flatnonzero(inside & (table.outcomes >= 0))
        scaled = scale.apply(table.values[rows])
        out.append(Practised(period, rows, scaled, scale, stored, learned))
    return tuple(out)


def learn(table: Table, before: int) -> tuple[Scale, Sums, int]:
    """The scale and the sums over the played matches from ``LEARN_FROM`` to a day."""
    rows = np.flatnonzero(
        (table.kickoffs >= LEARN_FROM) & (table.kickoffs < before) & (table.outcomes >= 0)
    )
    scale = learn_scale(table.values[rows])
    if scale.silent[0]:
        raise ValueError(f"{len(rows)} matches are too few to learn from")
    scaled = scale.apply(table.values[rows])
    return scale, sums(scaled, table.bases[rows], table.outcomes[rows]), len(rows)


@dataclass(frozen=True, slots=True)
class Turned:
    """The dials of one run as the fit takes them: the columns that are on, and each one's turn."""

    columns: tuple[int, ...]
    dials: tuple[float, ...]


def turned(dials: Mapping[str, float], families: Sequence[Family] = FAMILIES) -> Turned:
    """Dials in percent. A family at 0 or not named is not in the fit at all."""
    unknown = set(dials) - {f.key for f in families}
    if unknown:
        raise ValueError(f"no such family: {', '.join(sorted(unknown))}")
    on = [family for family in families if dials.get(family.key, 0) > 0]
    if STRENGTH not in {family.key for family in on}:
        raise ValueError("strength is always in the fit")
    return Turned(
        tuple(numbers_of([family.key for family in on], families)),
        tuple(dials[family.key] / 100 for family in on for _ in family.numbers),
    )


def score(
    table: Table, practised: Sequence[Practised], dials: Mapping[str, float]
) -> tuple[Rows, Floats]:
    """One run over the half-years: the rows scored, in order, and the log loss of each."""
    on = turned(dials)
    rows = np.concatenate([half.rows for half in practised])
    logs = np.concatenate(
        [
            forecast(
                half.scaled[:, on.columns],
                table.bases[half.rows],
                refit(half.sums, on.columns),
                on.dials,
            )
            for half in practised
        ]
    )
    return rows, losses(logs, table.outcomes[rows])
