"""A league's own order of clubs level on points (T-2428, D-655)."""

from __future__ import annotations

from collections.abc import Sequence
from itertools import permutations

import numpy as np
import pytest

from fmip_model.season import CRITERIA, SeasonRules
from fmip_model.season.rules import Tallies, rank

Score = tuple[int, int, int, int]  # home, away, home goals, away goals


def tallies(runs: Sequence[Sequence[Score]], clubs: int) -> Tallies:
    size = len(runs)
    points, wins, scored, conceded = (np.zeros((size, clubs), dtype=np.int64) for _ in range(4))
    pair_points, pair_goals, pair_away = (
        np.zeros((size, clubs, clubs), dtype=np.int64) for _ in range(3)
    )
    for r, matches in enumerate(runs):
        for home, away, h, a in matches:
            pair_away[r, away, home] += a
            for club, other, own, against in ((home, away, h, a), (away, home, a, h)):
                taken = 3 if own > against else int(own == against)
                points[r, club] += taken
                wins[r, club] += own > against
                scored[r, club] += own
                conceded[r, club] += against
                pair_points[r, club, other] += taken
                pair_goals[r, club, other] += own
    return Tallies(points, wins, scored, conceded, pair_points, pair_goals, pair_away)


def places(matches: Sequence[Score], clubs: int, *tie_breaks: str) -> list[int]:
    lots = np.arange(clubs, 0, -1, dtype=np.float64)[None, :]  # the lot favours the first named
    rules = SeasonRules(tie_breaks)  # type: ignore[arg-type]
    return [int(p) for p in rank(tallies([matches], clubs), rules, lots)[0]]


def test_two_level_clubs_are_split_by_goals_or_by_their_own_matches_as_the_league_says() -> None:
    # 0 and 1 end on seven points and 2 on three. 0 took four points from 1; 1 has the goals.
    matches = [
        (0, 1, 1, 0),
        (1, 0, 1, 1),
        (0, 2, 1, 0),
        (2, 0, 1, 0),
        (1, 2, 4, 0),
        (2, 1, 0, 1),
    ]
    assert places(matches, 3, "goal_difference") == [2, 1, 3]
    assert places(matches, 3, "mutual_points", "goal_difference") == [1, 2, 3]
    assert places(matches, 3, "goal_difference", "mutual_points") == [2, 1, 3]


def test_the_mutual_table_is_of_all_the_clubs_that_were_level_when_it_began() -> None:
    # A ring: each beat the next at home, and by more goals than the last did.
    ring = [(0, 1, 1, 0), (1, 2, 2, 0), (2, 0, 4, 0)]
    # Level on mutual points too; the second mutual criterion still reads all three.
    assert places(ring, 3, "mutual_points", "mutual_goal_difference") == [3, 2, 1]
    assert places(ring, 3, "mutual_points", "mutual_goals_for") == [3, 2, 1]
    # Each scored at home alone but 2, who did it away.
    away = [(0, 1, 1, 0), (1, 2, 1, 0), (0, 2, 0, 1)]
    assert places(away, 3, "mutual_points", "mutual_away_goals")[2] == 1
    assert places(ring, 3, "wins") == [1, 2, 3], "nothing splits them: the lot does"


def test_points_come_first_and_everybody_has_a_place_of_their_own() -> None:
    rng = np.random.default_rng(1)
    pairs = list(permutations(range(5), 2))
    runs = [
        [(h, a, int(rng.integers(3)), int(rng.integers(3))) for h, a in pairs] for _ in range(200)
    ]
    table = tallies(runs, 5)
    result = rank(table, SeasonRules(CRITERIA), rng.random((200, 5)))
    for r in range(200):
        assert sorted(result[r]) == [1, 2, 3, 4, 5]
        assert (np.diff(table.points[r][np.argsort(result[r])]) <= 0).all()


def slow_order(matches: Sequence[Score], clubs: list[int], lots: np.ndarray) -> list[int]:
    """The rule written out club by club: points, then the level clubs' own table, then goals."""

    def table(among: list[int]) -> dict[int, tuple[int, int, int]]:
        out = {c: [0, 0, 0] for c in among}
        for home, away, h, a in matches:
            if home not in among or away not in among:
                continue
            for club, own, against in ((home, h, a), (away, a, h)):
                out[club][0] += 3 if own > against else int(own == against)
                out[club][1] += own - against
                out[club][2] += own
        return {c: (v[0], v[1], v[2]) for c, v in out.items()}

    whole = table(clubs)
    out: list[int] = []
    for points in sorted({whole[c][0] for c in clubs}, reverse=True):
        level = [c for c in clubs if whole[c][0] == points]
        own = table(level)
        out += sorted(
            level,
            key=lambda c: (own[c][0], own[c][1], whole[c][1], whole[c][2], lots[c]),
            reverse=True,
        )
    return out


def test_it_agrees_with_the_rule_written_out_club_by_club() -> None:
    rng = np.random.default_rng(7)
    pairs = list(permutations(range(6), 2))
    # Few goals, so most seasons have clubs level on points.
    runs = [
        [(h, a, int(rng.integers(2)), int(rng.integers(2))) for h, a in pairs] for _ in range(300)
    ]
    lots = rng.random((300, 6))
    rules = SeasonRules(("mutual_points", "mutual_goal_difference", "goal_difference", "goals_for"))
    result = rank(tallies(runs, 6), rules, lots)
    for r, matches in enumerate(runs):
        order = [int(c) for c in np.argsort(result[r])]
        assert order == slow_order(matches, list(range(6)), lots[r])


def test_rules_that_name_nothing_known_are_refused() -> None:
    with pytest.raises(ValueError, match="no such tie-break: fair_play"):
        SeasonRules(("fair_play",))  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="twice"):
        SeasonRules(("wins", "wins"))
    with pytest.raises(ValueError, match="positive"):
        SeasonRules((), {"a": -3})
