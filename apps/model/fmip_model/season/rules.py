"""How a league ranks its clubs: the tie-breaks after points, and points taken off.

``rank`` places every club of every run at once. Clubs level on everything so
far are split by the next criterion; a ``mutual_*`` criterion counts only the
matches among the clubs that were level when the first of a row of mutual
criteria was reached, as the leagues that use one write it. Clubs still level
at the end are put in the order of a lot drawn for each run, which is how a
play-off between them at even odds would come out.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Literal, get_args

import numpy as np
from numpy.typing import NDArray

Criterion = Literal[
    "goal_difference",
    "goals_for",
    "wins",
    "mutual_points",
    "mutual_goal_difference",
    "mutual_goals_for",
    "mutual_away_goals",
]
CRITERIA: tuple[Criterion, ...] = get_args(Criterion)

Ints = NDArray[np.int64]


@dataclass(frozen=True)
class SeasonRules:
    """One season's rules. Nothing is assumed: the caller names the tie-breaks."""

    #: The criteria after points, in the league's own order.
    tie_breaks: tuple[Criterion, ...]
    #: Points taken off a club by name, as known on the day; a positive number.
    deductions: Mapping[str, int] = field(default_factory=dict)

    def __post_init__(self) -> None:
        unknown = [c for c in self.tie_breaks if c not in CRITERIA]
        if unknown:
            raise ValueError(f"no such tie-break: {', '.join(unknown)}")
        if len(set(self.tie_breaks)) != len(self.tie_breaks):
            raise ValueError("a tie-break is named twice")
        if any(points <= 0 for points in self.deductions.values()):
            raise ValueError("a deduction is a positive number of points")

    @property
    def mutual(self) -> bool:
        return any(c.startswith("mutual_") for c in self.tie_breaks)


@dataclass(frozen=True)
class Tallies:
    """The finished table of each run: arrays of (run, club), deductions taken off."""

    points: Ints
    wins: Ints
    goals_for: Ints
    goals_against: Ints
    #: (run, club, opponent): what the club took from its matches with the opponent.
    pair_points: Ints | None = None
    pair_goals: Ints | None = None
    #: Of those goals, the ones scored on the opponent's ground.
    pair_away_goals: Ints | None = None


def rank(tallies: Tallies, rules: SeasonRules, lots: NDArray[np.float64]) -> Ints:
    """Each club's finishing place in each run, from 1."""
    points = tallies.points
    above = points[:, :, None] > points[:, None, :]
    level = points[:, :, None] == points[:, None, :]
    among: NDArray[np.bool_] | None = None  # who was level when a row of mutual criteria began
    for criterion in rules.tie_breaks:
        if criterion.startswith("mutual_"):
            if among is None:
                among = level.copy()
            value = _mutual(tallies, criterion, among)
        else:
            among = None
            value = _overall(tallies, criterion)
        above |= level & (value[:, :, None] > value[:, None, :])
        level &= value[:, :, None] == value[:, None, :]
    above |= level & (lots[:, :, None] > lots[:, None, :])
    places: Ints = 1 + above.sum(axis=1, dtype=np.int64)
    return places


def _overall(tallies: Tallies, criterion: Criterion) -> Ints:
    if criterion == "goal_difference":
        return tallies.goals_for - tallies.goals_against
    return tallies.goals_for if criterion == "goals_for" else tallies.wins


def _mutual(tallies: Tallies, criterion: Criterion, among: NDArray[np.bool_]) -> Ints:
    points, goals, away = tallies.pair_points, tallies.pair_goals, tallies.pair_away_goals
    if points is None or goals is None or away is None:
        raise ValueError("a mutual tie-break needs each pair's own results")
    if criterion == "mutual_points":
        each = points
    elif criterion == "mutual_goals_for":
        each = goals
    elif criterion == "mutual_away_goals":
        each = away
    else:
        each = goals - goals.transpose(0, 2, 1)
    summed: Ints = (each * among).sum(axis=2, dtype=np.int64)
    return summed
