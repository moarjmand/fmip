"""The rest of a season, played many times (T-2428, D-655), on small invented leagues."""

from __future__ import annotations

from datetime import date, timedelta
from itertools import permutations

import numpy as np
import pytest

from fmip_model.model.dixon_coles import FittedModel, MatchObservation
from fmip_model.model.poisson import score_matrix
from fmip_model.season import (
    Fixture,
    IncompleteSeasonError,
    Season,
    SeasonRules,
    places_within_reach,
    simulate,
)
from fmip_model.season.simulate import scores

DAY = date(2026, 1, 1)
RULES = SeasonRules(("goal_difference", "goals_for"))
CLUBS = ("ash", "birch", "cedar", "elm")


def model(strength: dict[str, float], home: float = 0.25, rho: float = -0.08) -> FittedModel:
    return FittedModel(
        fit_date=DAY,
        teams=tuple(sorted(strength)),
        attack={t: s / 2 for t, s in strength.items()},
        defence={t: -s / 2 for t, s in strength.items()},
        home_advantage=home,
        rho=rho,
        xi=0.0065,
        matches_used=0,
        log_likelihood=0.0,
    )


LEVEL = model(dict.fromkeys(CLUBS, 0.0))


def season(
    played: dict[tuple[str, str], tuple[int, int]], clubs: tuple[str, ...] = CLUBS
) -> Season:
    """A double round robin, a match a week after the day for all that is not played."""
    left = [p for p in permutations(clubs, 2) if p not in played]
    return Season(
        DAY,
        tuple(MatchObservation(DAY - timedelta(days=7), h, a, *s) for (h, a), s in played.items()),
        tuple(Fixture(DAY + timedelta(weeks=i + 1), h, a) for i, (h, a) in enumerate(left)),
    )


def test_every_club_finishes_once_in_every_run() -> None:
    out = simulate(season({}), LEVEL, RULES, drift=0.02, seed=1, runs=3_000)
    assert out.teams == CLUBS
    assert (out.counts.sum(axis=1) == 3_000).all()
    assert (out.counts.sum(axis=0) == 3_000).all()
    assert out.chance("ash", 1, 4) == 1.0


def test_equal_clubs_have_equal_chances_and_a_stronger_one_more() -> None:
    even = simulate(season({}), LEVEL, RULES, drift=0.0, seed=2)
    assert np.allclose(even.counts / even.runs, 0.25, atol=0.025)
    ahead = simulate(
        season({}), model({**dict.fromkeys(CLUBS, 0.0), "elm": 1.0}), RULES, drift=0.0, seed=2
    )
    assert ahead.chance("elm", 1, 1) > 0.75
    assert ahead.chance("elm", 4, 4) < 0.03


def test_a_finished_season_is_its_table_and_a_deduction_moves_the_club() -> None:
    order = {t: i for i, t in enumerate(CLUBS)}
    done = season(
        {(h, a): (2, 0) if order[h] < order[a] else (0, 2) for h, a in permutations(CLUBS, 2)}
    )
    out = simulate(done, LEVEL, RULES, drift=0.1, seed=3, runs=50)
    assert [out.chance(t, i + 1, i + 1) for i, t in enumerate(CLUBS)] == [1.0] * 4
    # Eighteen, twelve, six and none: with seven taken off, the first falls to second.
    docked = SeasonRules(RULES.tie_breaks, {"ash": 7})
    after = simulate(done, LEVEL, docked, drift=0.1, seed=3, runs=50)
    assert after.chance("birch", 1, 1) == 1.0
    assert after.chance("ash", 2, 2) == 1.0


def test_the_same_seed_gives_the_same_places_whatever_the_order_of_the_matches() -> None:
    one = season({("ash", "birch"): (1, 0), ("cedar", "elm"): (0, 0)})
    other = Season(DAY, one.played[::-1], one.left[::-1])
    a = simulate(one, LEVEL, RULES, drift=0.03, seed=11, runs=4_000)
    b = simulate(other, LEVEL, RULES, drift=0.03, seed=11, runs=4_000)
    c = simulate(one, LEVEL, RULES, drift=0.03, seed=12, runs=4_000)
    assert (a.counts == b.counts).all()
    assert (a.counts != c.counts).any()


def test_one_match_left_is_the_match_forecast_itself() -> None:
    # ash and birch are level on everything but for their last match; a draw leaves birch above.
    played = {p: (0, 0) for p in permutations(("ash", "birch"), 2) if p != ("ash", "birch")}
    pair = Season(
        DAY,
        tuple(MatchObservation(DAY, h, a, *s) for (h, a), s in played.items()),
        (Fixture(DAY, "ash", "birch"),),
    )
    fitted = model({"ash": 0.5, "birch": 0.0})
    outcome = fitted.predict("ash", "birch")
    out = simulate(pair, fitted, RULES, drift=0.5, seed=4, runs=40_000)
    # A draw is a lot: half of it each.
    assert out.chance("ash", 1, 1) == pytest.approx(outcome.home_win + outcome.draw / 2, abs=0.01)


def test_the_scores_drawn_are_the_score_matrix_of_the_match_forecast() -> None:
    rng = np.random.default_rng(5)
    for lam, mu, rho in ((1.5, 1.1, -0.12), (0.7, 2.1, 0.1)):
        home, away = scores(np.full(200_000, lam), np.full(200_000, mu), rho, rng)
        drawn = np.zeros((11, 11))
        np.add.at(drawn, (np.minimum(home, 10), np.minimum(away, 10)), 1)
        assert np.abs(drawn / 200_000 - score_matrix(lam, mu, rho)).max() < 0.004


def test_the_walk_widens_a_far_match_and_adds_no_goals() -> None:
    far = Season(
        DAY,
        (MatchObservation(DAY, "birch", "ash", 0, 0),),
        (Fixture(DAY + timedelta(weeks=20), "ash", "birch"),),
    )
    strong = model({"ash": 1.2, "birch": 0.0})
    still = simulate(far, strong, RULES, drift=0.0, seed=6, runs=30_000)
    walked = simulate(far, strong, RULES, drift=0.08, seed=6, runs=30_000)
    assert walked.chance("ash", 1, 1) < still.chance("ash", 1, 1) - 0.01
    assert walked.chance("ash", 1, 1) > 0.5
    # The same walk as _play's, on one pair of clubs: the mean goals stay the fit's.
    rng = np.random.default_rng(6)
    spread = 0.08 * np.sqrt(20) * rng.standard_normal((2, 400_000))
    assert np.exp(spread.sum(axis=0) - 0.08**2 * 20).mean() == pytest.approx(1.0, abs=0.01)


def test_a_season_that_is_not_whole_is_refused() -> None:
    whole = season({})
    with pytest.raises(IncompleteSeasonError, match="between 1 and 2 matches a pair"):
        simulate(Season(DAY, (), whole.left[1:]), LEVEL, RULES, drift=0.0, seed=1)
    with pytest.raises(IncompleteSeasonError):
        simulate(Season(DAY, (), ()), LEVEL, RULES, drift=0.0, seed=1)
    with pytest.raises(ValueError, match="future"):
        late = MatchObservation(DAY + timedelta(days=1), "ash", "birch", 1, 0)
        simulate(Season(DAY, (late,), whole.left), LEVEL, RULES, drift=0.0, seed=1)
    with pytest.raises(ValueError, match="not in the league"):
        simulate(whole, LEVEL, SeasonRules((), {"oak": 3}), drift=0.0, seed=1)
    with pytest.raises(KeyError, match="elm"):
        simulate(whole, model({"ash": 0, "birch": 0, "cedar": 0}), RULES, drift=0.0, seed=1)


def test_certain_and_impossible_come_from_arithmetic() -> None:
    # ash has won all but its last match at elm; elm has lost everything.
    played = {
        (h, a): (1, 0) if h == "ash" else (0, 1) if a == "ash" else (0, 0)
        for h, a in permutations(CLUBS, 2)
        if (h, a) != ("elm", "ash")
    }
    reach = places_within_reach(season(played), RULES)
    assert reach["ash"] == (1, 1)
    assert all(best == 2 and worst == 4 for club, (best, worst) in reach.items() if club != "ash")
    # Fifteen points and eleven taken off: four, level with the others, and one match left.
    assert places_within_reach(season(played), SeasonRules((), {"ash": 11}))["ash"] == (1, 4)
    out = simulate(season(played), LEVEL, RULES, drift=0.05, seed=9, runs=500)
    for club, (best, worst) in reach.items():
        assert out.chance(club, best, worst) == 1.0
