"""The practice page's fit, its refit from stored sums, and its judgement (T-2498, D-662)."""

from __future__ import annotations

import math

import numpy as np
import pytest

from fmip_model.practice.families import FAMILIES, NUMBERS, Floats, Ints, Table
from fmip_model.practice.fit import (
    LEARN_FROM,
    fit,
    forecast,
    half_years,
    learn,
    learn_scale,
    log_chances,
    losses,
    numbers_of,
    practise,
    refit,
    score,
    sums,
)
from fmip_model.practice.judge import answer, bar, spread, weeks_of

DAY = 86_400
ON_TARGET = NUMBERS.index(("shots", "on_target"))


def a_table(matches: int = 9000, known: float = 0.8) -> Table:
    """Four years of made-up matches that strength and shots on target both bear on."""
    rng = np.random.default_rng(11)
    values = np.full((matches, len(NUMBERS)), np.nan)
    strength = rng.normal(0, 160, matches)
    shots = 0.6 * strength / 160 + rng.normal(0, 1, matches)
    values[:, 0] = strength
    values[:, 1] = np.where(rng.random(matches) < known, shots, np.nan)
    # A number too seldom known to speak.
    values[:500, 5] = rng.normal(0, 1, 500)
    bases = np.log(np.tile([0.45, 0.27, 0.28], (matches, 1)))
    pull = strength / 400 + 0.15 * shots
    logs = log_chances(bases + np.column_stack([pull, np.zeros(matches), -pull]))
    outcomes = (np.exp(logs).cumsum(1) < rng.random((matches, 1))).sum(1)
    kickoffs = np.linspace(LEARN_FROM, half_years()[-1].ends - DAY, matches).astype(np.int64)
    return Table(
        tuple(map(str, range(matches))), values, outcomes, bases, kickoffs, ("x",) * matches
    )


@pytest.fixture(scope="module")
def table() -> Table:
    return a_table()


def test_an_unknown_number_is_silent_and_a_known_one_repeats_nothing_of_strength(
    table: Table,
) -> None:
    scale = learn_scale(table.values)
    scaled = scale.apply(table.values)
    unknown = np.isnan(table.values[:, ON_TARGET])
    assert unknown.any()
    assert (scaled[unknown, ON_TARGET] == 0).all()
    known = scaled[~unknown]
    assert abs(np.corrcoef(known[:, 0], known[:, ON_TARGET])[0, 1]) < 0.01
    assert known[:, ON_TARGET].std() == pytest.approx(1, abs=0.01)
    assert scale.silent[5]
    assert (scaled[:, 5] == 0).all()
    assert np.abs(scaled).max() <= 4
    assert np.isfinite(scaled).all()


def test_a_number_held_to_nothing_leaves_strengths_own_fit(table: Table) -> None:
    scaled = learn_scale(table.values).apply(table.values)
    alone = fit(scaled[:, :1], table.bases, table.outcomes)
    both = fit(scaled[:, :2], table.bases, table.outcomes, penalty=1e9)
    assert both[[0, 2, 3, 5]] == pytest.approx(alone, abs=1e-3)
    assert both[[1, 4]] == pytest.approx([0, 0], abs=1e-3)


def test_one_step_from_the_sums_is_the_fit_to_within_a_fifth_of_a_point(table: Table) -> None:
    scaled = learn_scale(table.values).apply(table.values)
    stored = sums(scaled, table.bases, table.outcomes)
    strength = refit(stored, [0])
    assert strength == pytest.approx(fit(scaled[:, :1], table.bases, table.outcomes), abs=1e-9)

    def loss(weights: Floats, columns: list[int]) -> float:
        logs = forecast(scaled[:, columns], table.bases, weights, [1.0] * len(columns))
        return float(losses(logs, table.outcomes).mean())

    for columns in ([0, ON_TARGET], list(range(len(NUMBERS)))):
        whole = loss(fit(scaled[:, columns], table.bases, table.outcomes), columns)
        quick = loss(refit(stored, columns), columns)
        assert abs(quick - whole) < 0.0002
        # And what shots say is worth having.
        assert loss(strength, [0]) - quick > 0.003


def test_a_family_at_nothing_is_not_in_the_fit(table: Table) -> None:
    halves = practise(table, half_years())
    rows, strength = score(table, halves, {"strength": 100})
    _, off = score(table, halves, {"strength": 100, "shots": 0})
    _, on = score(table, halves, {"strength": 100, "shots": 100})
    _, turned = score(table, halves, {"strength": 100, "shots": 150})
    assert np.array_equal(strength, off)
    assert strength.mean() - on.mean() > 0.003
    assert not np.array_equal(on, turned)
    assert len(rows) == len(set(rows.tolist())) == sum(len(h.rows) for h in halves)
    for refused in ({}, {"shots": 100}, {"strength": 0, "shots": 100}):
        with pytest.raises(ValueError, match="strength"):
            score(table, halves, refused)
    with pytest.raises(ValueError, match="no such family: luck"):
        numbers_of(["strength", "luck"])
    with pytest.raises(ValueError, match="no such family: luck"):
        score(table, halves, {"strength": 100, "luck": 50})
    with pytest.raises(ValueError, match="strength"):
        refit(halves[0].sums, [1])


def test_a_half_year_is_scored_by_what_came_before_it_and_the_seal_by_nobody(table: Table) -> None:
    periods = half_years()
    assert [p.name for p in periods] == [
        "2022-H2",
        "2023-H1",
        "2023-H2",
        "2024-H1",
        "2024-H2",
        "2025-H1",
        "2025-H2",
        "2026-H1",
    ]
    sealed = np.arange(3) * DAY + periods[-1].ends
    later = Table(
        (*table.ids, "a", "b", "c"),
        np.vstack([table.values, table.values[:3]]),
        np.append(table.outcomes, [0, 0, 0]),
        np.vstack([table.bases, table.bases[:3]]),
        np.append(table.kickoffs, sealed),
        (*table.competitions, "x", "x", "x"),
    )
    plain, more = practise(table, periods), practise(later, periods)
    for own, other in zip(plain, more, strict=True):
        assert np.array_equal(own.rows, other.rows)
        assert np.array_equal(own.sums.second, other.sums.second)
        assert (table.kickoffs[own.rows] >= own.half_year.begins).all()
    # Changing what a half-year scores changes nothing it is scored by.
    other = table.outcomes.copy()
    other[plain[3].rows] = 0
    changed = practise(
        Table(table.ids, table.values, other, table.bases, table.kickoffs, table.competitions),
        periods,
    )
    for i in range(4):
        assert np.array_equal(plain[i].sums.first, changed[i].sums.first)
    assert not np.array_equal(plain[4].sums.first, changed[4].sums.first)


def test_the_loss_is_the_log_of_the_chance_given() -> None:
    logs = log_chances(np.log(np.array([[0.5, 0.3, 0.2]])))
    assert losses(logs, np.array([2]))[0] == pytest.approx(-math.log(0.2))


def test_the_error_takes_a_week_as_one_block() -> None:
    gain, error = spread(np.array([1.0, 3, -1, 1]), np.array([7, 7, 9, 9]))
    # sqrt((2 * 2 + 2 * 2) * 2 / 1) / 4
    assert (gain, error) == (pytest.approx(1), pytest.approx(1))
    thursday = 1_704_326_400  # 2024-01-04 00:00 UTC
    weeks: Ints = weeks_of(np.array([thursday - 1, thursday, thursday + 7 * DAY - 1]))
    assert weeks[0] + 1 == weeks[1] == weeks[2]


@pytest.mark.parametrize(
    ("run", "weeks", "want"),
    [(1, 205, 1.9717), (10, 205, 3.3667), (100, 205, 4.5330), (1, 40, 2.0227)],
)
def test_the_bar_rises_with_every_run(run: int, weeks: int, want: float) -> None:
    assert bar(run, weeks) == pytest.approx(want, abs=1e-4)


def test_an_answer_needs_the_bar_a_point_and_enough_matches() -> None:
    assert answer(0.0021, 0.001, 1, 5000, 205) == "better"
    assert answer(-0.0021, 0.001, 1, 5000, 205) == "worse"
    assert answer(0.0021, 0.001, 2, 5000, 205) == "no_difference"
    assert answer(0.0009, 0.0001, 1, 5000, 205) == "no_difference"
    assert answer(0.05, 0.001, 1, 2499, 205) == "too_few"
    assert answer(0.05, 0.001, 1, 5000, 39) == "too_few"


def test_every_family_has_its_columns_together() -> None:
    for family in FAMILIES:
        columns = numbers_of([family.key])
        assert columns == list(range(columns[0], columns[0] + len(family.numbers)))


def test_a_finished_fit_pays_the_penalty_on_all_but_strength(table: Table) -> None:
    """Where the fit ends, each weight pulls back by the slope of 1,000 times its square."""
    scaled = learn_scale(table.values).apply(table.values)
    weights = fit(scaled, table.bases, table.outcomes)
    m = len(NUMBERS) + 1
    chances = np.exp(forecast(scaled, table.bases, weights, [1.0] * (m - 1)))
    design = np.column_stack([scaled, np.ones(len(scaled))])
    for side, outcome in ((0, 0), (m, 2)):
        pull = design.T @ (chances[:, outcome] - (table.outcomes == outcome))
        own = weights[side : side + m]
        assert pull[[0, m - 1]] == pytest.approx([0, 0], abs=0.01)
        assert pull[1 : m - 1] == pytest.approx(-2 * 1000 * own[1 : m - 1], abs=0.01)


def test_the_sealed_matches_are_refused_and_so_are_too_few(table: Table) -> None:
    with pytest.raises(ValueError, match="sealed"):
        practise(table, half_years(end=(2027, 1)))
    with pytest.raises(ValueError, match="too few"):
        learn(a_table(900), half_years()[-1].ends)
