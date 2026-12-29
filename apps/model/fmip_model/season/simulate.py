"""Playing the rest of a league season from one day's fit.

Each run plays every match left once, in order of date, and ranks the table by
the league's own rules. Three things make it differ from adding up forecasts:

- **Strengths move.** The fit is of one day; played forward unchanged it is too
  sure of itself. In each run every club's attack and defence take a random
  walk of ``drift`` a week (a standard deviation on the model's log scale),
  one path a run, so a club that slumps slumps for the rest of that run. The
  expected goals are held level: the walk widens them, it adds none.
- **The low scores** follow the fit's own correction, exactly (a drawn pair of
  Poisson goals is kept with probability tau over its largest value).
- **The runs are repeatable**: the same season, fit, drift, seed and numpy give
  the same places, whatever order the matches came in.

A season whose clubs do not all meet equally often is refused, not guessed at
(rule 3): a missing match would move every chance and look like any other.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from datetime import date
from itertools import combinations

import numpy as np
from numpy.typing import NDArray

from ..model.dixon_coles import FittedModel, MatchObservation
from .rules import Ints, SeasonRules, Tallies, rank

RUNS = 10_000
#: Runs held in memory at a time; twenty-four clubs' pairs are 9 MB a thousand.
SLICE = 2_500

Floats = NDArray[np.float64]


class IncompleteSeasonError(ValueError):
    """The season's list of matches is not whole, so its end cannot be played."""


@dataclass(frozen=True)
class Fixture:
    date: date
    home: str
    away: str


@dataclass(frozen=True)
class Season:
    """One league season on one day: what was played, and all that is left."""

    as_of: date
    played: tuple[MatchObservation, ...]
    left: tuple[Fixture, ...]

    @property
    def _matches(self) -> tuple[MatchObservation | Fixture, ...]:
        return (*self.played, *self.left)

    @property
    def teams(self) -> tuple[str, ...]:
        return tuple(sorted({club for m in self._matches for club in (m.home, m.away)}))

    def check(self) -> None:
        if any(m.date > self.as_of for m in self.played):
            raise ValueError("a result after the day would be a leak from the future")
        if any(m.home == m.away for m in self._matches):
            raise IncompleteSeasonError("a club is down to play itself")
        teams = self.teams
        if len(teams) < 2:
            raise IncompleteSeasonError("a season needs two clubs")
        met = Counter(frozenset((m.home, m.away)) for m in self._matches)
        times = {met[frozenset(pair)] for pair in combinations(teams, 2)}
        if len(times) != 1 or times == {0}:
            raise IncompleteSeasonError(
                f"the clubs do not all meet equally often: between {min(times)} and "
                f"{max(times)} matches a pair"
            )


@dataclass(frozen=True)
class SeasonOutlook:
    """How often each club finished in each place."""

    as_of: date
    teams: tuple[str, ...]
    #: (club, place): runs in which the club finished there; every row and column sums to ``runs``.
    counts: Ints
    runs: int
    seed: int
    drift: float

    def chance(self, team: str, first: int, last: int) -> float:
        """The share of runs with ``team`` in places ``first`` to ``last``, both included."""
        if not 1 <= first <= last <= len(self.teams):
            raise ValueError(f"no places {first} to {last} in a table of {len(self.teams)}")
        row = self.counts[self.teams.index(team)]
        return float(row[first - 1 : last].sum()) / self.runs


def simulate(
    season: Season,
    model: FittedModel,
    rules: SeasonRules,
    *,
    drift: float,
    seed: int,
    runs: int = RUNS,
) -> SeasonOutlook:
    """Play what is left of ``season`` ``runs`` times.

    ``model`` must know every club: a club it does not is a ``KeyError``, as in
    the match forecast. ``drift`` has no default, for a drift of zero is a
    claim that no club will change.
    """
    season.check()
    if drift < 0 or runs < 1:
        raise ValueError("the drift is not negative and there is at least one run")
    teams = season.teams
    index = {team: i for i, team in enumerate(teams)}
    strangers = [t for t in rules.deductions if t not in index]
    if strangers:
        raise ValueError(f"points taken off a club that is not in the league: {strangers[0]}")

    counts = np.zeros((len(teams), len(teams)), dtype=np.int64)
    rng = np.random.default_rng(seed)
    for start in range(0, runs, SLICE):
        size = min(SLICE, runs - start)
        table = _Table(teams, index, size, rules.mutual)
        for m in season.played:
            table.add(m.home, m.away, m.home_goals, m.away_goals)
        _play(season, model, drift, rng, size, table)
        places = rank(table.tallies(rules), rules, rng.random((size, len(teams))))
        for i in range(len(teams)):
            counts[i] += np.bincount(places[:, i] - 1, minlength=len(teams))
    return SeasonOutlook(season.as_of, teams, counts, runs, seed, drift)


class _Table:
    """The running table of a slice of runs."""

    def __init__(
        self, teams: tuple[str, ...], index: dict[str, int], size: int, pairs: bool
    ) -> None:
        n = len(teams)
        self.index = index
        self.points, self.wins, self.scored, self.conceded = (
            np.zeros((size, n), dtype=np.int64) for _ in range(4)
        )
        self.pair_points = np.zeros((size, n, n), dtype=np.int64) if pairs else None
        self.pair_goals = np.zeros((size, n, n), dtype=np.int64) if pairs else None
        self.pair_away = np.zeros((size, n, n), dtype=np.int64) if pairs else None

    def add(self, home: str, away: str, home_goals: Ints | int, away_goals: Ints | int) -> None:
        i, j = self.index[home], self.index[away]
        h, a = np.asarray(home_goals, dtype=np.int64), np.asarray(away_goals, dtype=np.int64)
        for club, other, own, against in ((i, j, h, a), (j, i, a, h)):
            taken = 3 * (own > against) + (own == against)
            self.points[:, club] += taken
            self.wins[:, club] += own > against
            self.scored[:, club] += own
            self.conceded[:, club] += against
            if self.pair_points is not None and self.pair_goals is not None:
                self.pair_points[:, club, other] += taken
                self.pair_goals[:, club, other] += own
        if self.pair_away is not None:
            self.pair_away[:, j, i] += a

    def tallies(self, rules: SeasonRules) -> Tallies:
        points = self.points.copy()
        for team, off in rules.deductions.items():
            points[:, self.index[team]] -= off
        return Tallies(
            points,
            self.wins,
            self.scored,
            self.conceded,
            self.pair_points,
            self.pair_goals,
            self.pair_away,
        )


def _play(
    season: Season,
    model: FittedModel,
    drift: float,
    rng: np.random.Generator,
    size: int,
    table: _Table,
) -> None:
    n = len(season.teams)
    attack, defence = np.zeros((size, n)), np.zeros((size, n))
    walked = 0.0  # weeks the strengths have walked so far
    for m in sorted(season.left, key=lambda f: (f.date, f.home, f.away)):
        # A match put off past its day is played now: it is left, whatever its date says.
        weeks = max((m.date - season.as_of).days, 0) / 7
        if weeks > walked:
            step = drift * np.sqrt(weeks - walked)
            attack += step * rng.standard_normal((size, n))
            defence += step * rng.standard_normal((size, n))
            walked = weeks
        lam, mu = model.expected_goals(m.home, m.away)
        i, j = table.index[m.home], table.index[m.away]
        level = drift * drift * walked  # half the variance of an attack plus a defence
        home, away = scores(
            lam * np.exp(attack[:, i] + defence[:, j] - level),
            mu * np.exp(attack[:, j] + defence[:, i] - level),
            model.rho,
            rng,
        )
        table.add(m.home, m.away, home, away)


def scores(lam: Floats, mu: Floats, rho: float, rng: np.random.Generator) -> tuple[Ints, Ints]:
    """One scoreline for each pair of expected goals, with the low-score correction."""
    home = np.empty(lam.shape, dtype=np.int64)
    away = np.empty(lam.shape, dtype=np.int64)
    todo = np.arange(lam.size)
    while todo.size:
        lm, m = lam[todo], mu[todo]
        x, y = rng.poisson(lm), rng.poisson(m)
        # The same four cells as poisson.dixon_coles_tau; below zero it is no chance at all.
        cells = np.clip(
            np.stack([1 - lm * m * rho, 1 + lm * rho, 1 + m * rho, np.full(lm.shape, 1 - rho)]),
            0.0,
            None,
        )
        tau = np.ones(lm.shape)
        for cell, (cx, cy) in enumerate(((0, 0), (0, 1), (1, 0), (1, 1))):
            tau = np.where((x == cx) & (y == cy), cells[cell], tau)
        kept = rng.random(lm.shape) * np.maximum(cells.max(axis=0), 1.0) < tau
        home[todo[kept]], away[todo[kept]] = x[kept], y[kept]
        todo = todo[~kept]
    return home, away


def table_on(season: Season, rules: SeasonRules) -> tuple[Ints, Ints]:
    """Each club's points and place on the day itself, in the order of ``season.teams``.

    Clubs level on every rule stand in the order of their names.
    """
    teams = season.teams
    table = _Table(teams, {t: i for i, t in enumerate(teams)}, 1, rules.mutual)
    for m in season.played:
        table.add(m.home, m.away, m.home_goals, m.away_goals)
    tallies = table.tallies(rules)
    by_name = np.arange(len(teams), 0, -1, dtype=np.float64)[None, :]
    return tallies.points[0], rank(tallies, rules, by_name)[0]


def places_within_reach(season: Season, rules: SeasonRules) -> dict[str, tuple[int, int]]:
    """Each club's best and worst possible place by arithmetic alone (D-143, D-171).

    A club level with another may still finish either side of it, so the range is
    never too narrow; it can be a place too wide where two rivals of a club have
    yet to meet. Only this may be called certain or impossible, never a count.
    """
    season.check()
    points = {t: -rules.deductions.get(t, 0) for t in season.teams}
    left: Counter[str] = Counter()
    for m in season.played:
        points[m.home] += _points(m.home_goals, m.away_goals)
        points[m.away] += _points(m.away_goals, m.home_goals)
    for f in season.left:
        left.update((f.home, f.away))
    most = {t: points[t] + 3 * left[t] for t in points}
    return {
        t: (
            1 + sum(points[u] > most[t] for u in points if u != t),
            1 + sum(most[u] >= points[t] for u in points if u != t),
        )
        for t in points
    }


def _points(own: int, against: int) -> int:
    return 3 if own > against else int(own == against)
