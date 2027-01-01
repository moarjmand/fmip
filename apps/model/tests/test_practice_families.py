"""The numbers of the practice table, each worked by hand (T-2498, D-662)."""

from __future__ import annotations

import ast
import json
import math
from collections.abc import Mapping, Sequence
from dataclasses import fields, replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
import pytest
from practice_world import NUMBERS_FILE, world

import fmip_model.practice as practice
from fmip_model.practice.families import DAY, FAMILIES, NUMBERS, Floats, build
from fmip_model.practice.records import (
    PLAYER_METRICS,
    TEAM_METRICS,
    Lineup,
    Match,
    Moves,
    PlayerSums,
    Records,
    TeamFigures,
)

AT = {number: j for j, number in enumerate(NUMBERS)}


def at(when: str) -> int:
    return int(datetime.fromisoformat(when + "+00:00").timestamp())


def match(
    when: str, home: str, away: str, scored: int = 0, let_in: int = 0, **more: object
) -> Match:
    name = f"{when} {home}-{away}"
    made = Match(
        id=name,
        kickoff=at(when),
        competition="league",
        kind="league",
        season="2023/24",
        home=home,
        away=away,
        home_side=f"{name} home",
        away_side=f"{name} away",
        home_goals=scored,
        away_goals=let_in,
    )
    return replace(made, **more)  # type: ignore[arg-type]


def numbers(matches: Sequence[Match], target: Match, **more: Mapping[str, object]) -> Floats:
    records = Records([*matches, target], **more)  # type: ignore[arg-type]
    return build(records, wanted={target.id}).values[0]


def series(club: str, differences: Sequence[int], month: str = "2024-02") -> list[Match]:
    """Home matches of a club five days apart, each against a side nobody else meets."""
    return [
        match(f"{month}-{1 + 5 * i:02d} 15:00", club, f"{club}x{i}", max(d, 0), max(-d, 0))
        for i, d in enumerate(differences)
    ]


TODAY = match("2024-03-10 15:00", "A", "B")
LEVEL = series("B", (0, 0, 0))


def test_a_match_counts_until_21_utc_of_the_eve() -> None:
    # 2-0 at home from 1500 each: 18 * sqrt(3) * (1 - 0.592466).
    before = numbers([match("2024-03-09 20:59", "A", "C", 2, 0)], TODAY)
    after = numbers([match("2024-03-09 21:00", "A", "C", 2, 0)], TODAY)
    assert before[AT["strength", "elo"]] == pytest.approx(12.7056, abs=1e-4)
    assert after[AT["strength", "elo"]] == 0


def a_season() -> list[Match]:
    """120 rounds of eight clubs, every third day, results drawn once."""
    rng = np.random.default_rng(7)
    clubs = "ABCDEFGH"
    out = []
    for day in range(120):
        drawn = rng.permutation(8)
        on = datetime(2023, 9, 1, tzinfo=UTC) + timedelta(days=3 * day)
        for i in range(4):
            sides = clubs[drawn[2 * i]], clubs[drawn[2 * i + 1]]
            goals = (int(rng.integers(0, 4)), int(rng.integers(0, 4)))
            out.append(match(f"{on:%Y-%m-%d} {15 + 2 * i}:00", *sides, *goals))
    return out


def test_no_result_from_the_eve_on_moves_a_number() -> None:
    season = a_season()
    target = season[300]
    closes = target.kickoff // DAY * DAY - 3 * 3600
    spoiled = [
        replace(m, home_goals=9, away_goals=0, home_coach="x", home_half=5, away_half=0)
        if m.kickoff >= closes
        else m
        for m in season
    ]
    seen = build(Records(season), wanted={target.id})
    again = build(Records(spoiled), wanted={target.id})
    assert np.array_equal(seen.values, again.values, equal_nan=True)
    assert np.array_equal(seen.bases, again.bases)
    assert (~np.isnan(seen.values)).sum() >= 10


def test_a_past_day_built_as_coming_reads_the_same() -> None:
    season = a_season()
    day = season[300].kickoff // DAY
    whole = build(Records(season))
    known = [m for m in season if m.kickoff // DAY < day]
    coming = [
        replace(m, home_goals=None, away_goals=None) for m in season if m.kickoff // DAY == day
    ]
    then = build(Records([*known, *coming]), wanted={m.id for m in coming})
    rows = [whole.ids.index(i) for i in then.ids]
    assert len(rows) == 4
    assert np.array_equal(whole.values[rows], then.values, equal_nan=True)
    assert np.array_equal(whole.bases[rows], then.bases)
    assert (then.outcomes == -1).all()


def test_a_match_to_come_is_never_learned_from() -> None:
    today = replace(match("2024-03-09 15:00", "A", "B"), home_goals=None, away_goals=None)
    alone = numbers([], TODAY)
    assert np.array_equal(numbers([today], TODAY), alone, equal_nan=True)


def test_form_is_points_a_match_and_needs_five() -> None:
    # W W D L W is 10 of 5, L D D W L is 5 of 5.
    b = series("B", (-1, 0, 0, 1, -1))
    form = AT["form", "points"]
    assert numbers([*series("A", (1, 1, 0, -1, 1)), *b], TODAY)[form] == pytest.approx(1.0)
    assert math.isnan(numbers([*series("A", (1, 1, 0, -1)), *b], TODAY)[form])


@pytest.mark.parametrize(("oldest", "want"), [("2023-02-04", 5 / 3), ("2023-02-03", math.nan)])
def test_goals_of_400_days_count_and_older_do_not(oldest: str, want: float) -> None:
    old = [
        match(f"{oldest} 00:00", "A", "Z", 3, 0),
        match("2024-02-01 15:00", "A", "Y", 1, 0),
        match("2024-02-08 15:00", "A", "W", 1, 0),
    ]
    got = numbers([*old, *LEVEL], TODAY)[AT["goals", "difference"]]
    assert got == pytest.approx(want, nan_ok=True)


def test_figures_are_for_less_against_and_a_match_without_them_is_passed_over() -> None:
    a = series("A", (1, 0, 0, -1))
    sent = (((14, 6), (9, 2)), ((10, 3), (12, 3)), ((6, 1), (11, 4)))
    figures = {}
    for m, (own, other) in zip(a, sent, strict=False):
        figures[m.home_side] = TeamFigures(own[0], own[1], yellow_cards=2)
        figures[m.away_side] = TeamFigures(other[0], other[1], yellow_cards=1, red_cards=1)
    for m in LEVEL:
        figures[m.home_side] = figures[m.away_side] = TeamFigures(8, 2, yellow_cards=0)
    row = numbers([*a, *LEVEL], TODAY, figures=figures)
    assert row[AT["shots", "on_target"]] == pytest.approx((4 + 0 - 3) / 3)
    assert row[AT["shots", "off_target"]] == pytest.approx((1 - 2 - 2) / 3)
    assert row[AT["cards", "yellow"]] == pytest.approx(2)
    # No red card beside a yellow-card figure is none; no corners at all is unknown.
    assert row[AT["cards", "red"]] == 0
    assert math.isnan(row[AT["corners", "corners"]])


def test_a_sheet_half_sent_says_nothing_of_the_players() -> None:
    a = series("A", (0, 0, 0))

    def sums_of(players: int) -> dict[str, PlayerSums]:
        whole = PlayerSums(11, 11, 6.5, 5, 4, 50, 20, 10, 5)
        out = {side: whole for m in LEVEL for side in (m.home_side, m.away_side)}
        for m in a:
            out[m.home_side] = PlayerSums(players, players, 7.0, 9, 6, 60, 30, 12, 8)
            out[m.away_side] = whole
        return out

    row = numbers([*a, *LEVEL], TODAY, players=sums_of(11))
    assert row[AT["ratings", "rating"]] == pytest.approx(0.5)
    assert row[AT["chances", "key_passes"]] == pytest.approx(4)
    assert row[AT["chances", "dribbles"]] == pytest.approx(2)
    assert row[AT["duels", "won_share"]] == pytest.approx(0.1)
    assert row[AT["duels", "ball_won"]] == pytest.approx(5)
    short = numbers([*a, *LEVEL], TODAY, players=sums_of(8))
    for family in ("ratings", "chances", "duels"):
        assert all(math.isnan(short[j]) for (key, _), j in AT.items() if key == family)


def test_rest_and_load_count_a_cup_match_and_a_long_silence_is_unknown() -> None:
    cup = match("2024-03-03 15:00", "A", "Q", 1, 0, kind="cup", competition="cup", season="cup")
    b = match("2024-03-06 19:00", "B", "S")
    row = numbers([match("2024-02-20 15:00", "A", "R"), cup, b], TODAY)
    assert row[AT["rest", "days"]] == pytest.approx(7 - 3 - 20 / 24)
    assert row[AT["load", "last_14_days"]] == 0
    assert row[AT["load", "last_30_days"]] == 1
    # The cup match moved no league number.
    assert row[AT["strength", "elo"]] == pytest.approx(0, abs=1e-9)
    silent = numbers([match("2024-01-09 15:00", "A", "R"), b], TODAY)
    assert math.isnan(silent[AT["rest", "days"]])


def test_head_to_head_is_seen_from_the_home_side_and_strangers_are_unknown() -> None:
    met = [match("2023-09-01 15:00", "A", "B", 2, 0), match("2023-12-01 15:00", "B", "A", 1, 0)]
    h2h = AT["h2h", "difference"]
    assert numbers(met, TODAY)[h2h] == pytest.approx((2 - 1) / (2 + 3))
    assert math.isnan(numbers([], TODAY)[h2h])


def test_a_coach_is_new_when_he_was_seen_to_come() -> None:
    def coached(club: str, names: Sequence[str]) -> list[Match]:
        return [
            match(
                f"2024-{1 + i // 4:02d}-{1 + 7 * (i % 4):02d} 15:00",
                club,
                f"{club}v{i}",
                home_coach=n,
            )
            for i, n in enumerate(names)
        ]

    # The match's own coach is known too late to be read.
    today = match("2024-03-20 15:00", "A", "B", home_coach="new-today")
    settled = [*coached("B", ["k"] * 10), match("2024-03-15 15:00", "B", "T", home_coach="k")]
    new = AT["coach", "new"]
    seen = numbers([*coached("A", ["p", "p", "p", "q"]), *settled], today)
    assert seen[new] == pytest.approx(0.5 ** (1 / 3))
    assert math.isnan(numbers([*coached("A", ["p"] * 9), *settled], today)[new])


MEN = frozenset(range(11))


@pytest.mark.parametrize(("bench", "want"), [({50}, 4 / 54), ({50, 10}, 0.0)])
def test_a_regular_on_no_sheet_last_time_is_out(bench: set[int], want: float) -> None:
    a, b = series("A", (0,) * 5), series("B", (0,) * 5)
    lineups = {
        m.home_side: Lineup(MEN, frozenset({50}), 11, 25.0)
        if i < 4
        else Lineup(MEN - {10} | {11}, frozenset(bench), 11, 25.0)
        for i, m in enumerate(a)
    }
    lineups |= {m.home_side: Lineup(MEN, frozenset({50}), 11, 27.0) for m in b}
    row = numbers([*a, *b], TODAY, lineups=lineups)
    assert row[AT["regulars", "out"]] == pytest.approx(want)
    assert row[AT["age", "starters"]] == pytest.approx(-2)
    # Nobody changed three times and one man once, against a side that never changed.
    assert row[AT["stability", "starters_changed"]] == pytest.approx(0.25)


def test_the_ground_is_another_when_it_is_not_the_usual_one() -> None:
    at_home = [replace(m, venue="own") for m in series("A", (1, 1, 0, 0, 0))]
    visits = [match(f"2024-02-0{i} 15:00", f"v{i}", "B", 1, 0) for i in (1, 4, 7)]
    ground = AT["venue", "other_ground"]
    for venue, want in (("own", 0.0), ("lent", 1.0), (None, math.nan)):
        row = numbers([*at_home, *visits], replace(TODAY, venue=venue))
        assert row[ground] == pytest.approx(want, nan_ok=True)
        assert row[AT["venue", "record"]] == pytest.approx(2 / 5 + 1)


def test_transfers_count_120_days_and_a_club_never_read_is_unknown() -> None:
    today = TODAY.kickoff // DAY
    moves = {
        "A": Moves([today - 121, today - 120, today - 1, today], [today - 30]),
        "B": Moves(),
    }
    row = numbers([], TODAY, moves=moves)
    assert row[AT["transfers", "arrivals"]] == pytest.approx(math.log1p(2))
    assert row[AT["transfers", "departures"]] == pytest.approx(math.log1p(1))
    del moves["B"]
    assert math.isnan(numbers([], TODAY, moves=moves)[AT["transfers", "arrivals"]])


def test_a_side_new_to_the_league_is_told_from_the_season_before() -> None:
    before = [match("2023-02-01 15:00", "B", "C", season="2022/23")]
    new = AT["promoted", "new"]
    assert numbers(before, TODAY)[new] == 1
    assert math.isnan(numbers([], TODAY)[new])


def test_the_table_is_of_this_season_alone() -> None:
    a = series("A", (1, 1, 1, 1, 1))
    last_year = [replace(m, season="2022/23") for m in series("A", (-1,) * 5, "2023-02")]
    b = series("B", (0,) * 5)
    row = numbers([*last_year, *a, *b], TODAY)
    assert row[AT["table", "points_per_match"]] == pytest.approx(3 - 1)


def test_tempo_stands_beside_the_leagues_year() -> None:
    # Fifty matches of two goals, then a league without them.
    others = [
        match(f"2024-01-{1 + i // 2:02d} {12 + i % 2}:00", f"h{i}", f"g{i}", 1, 1)
        for i in range(44)
    ]
    sides = [*series("A", (3, 3, 3)), *LEVEL]
    tempo = AT["tempo", "total_goals"]
    league = (44 * 2 + 9) / 50
    assert numbers([*others, *sides], TODAY)[tempo] == pytest.approx((3 + 0) / 2 - league)
    assert math.isnan(numbers([*others[1:], *sides], TODAY)[tempo])


def test_a_leagues_usual_rates_start_from_ten_made_up_matches() -> None:
    table = build(Records([*series("A", (1, 1, 0)), TODAY]))
    rates = np.exp(table.bases[-1])
    assert rates == pytest.approx(np.array([4.5 + 2, 2.7 + 1, 2.8]) / 13)
    assert np.exp(table.bases[0]) == pytest.approx([0.45, 0.27, 0.28])


def test_the_page_has_23_families_and_35_numbers_told_apart() -> None:
    assert (len(FAMILIES), len(NUMBERS), len(set(NUMBERS))) == (23, 35, 35)
    assert len({f.key for f in FAMILIES}) == 23
    assert NUMBERS[0] == ("strength", "elo")


def test_only_the_named_figures_are_read_and_expected_goals_is_not_one() -> None:
    assert [f.name for f in fields(TeamFigures)] == list(TEAM_METRICS)
    assert len(TEAM_METRICS) == 9
    assert len(PLAYER_METRICS) == 8
    counted = {"minutes", "rating"}
    assert {f.name for f in fields(PlayerSums)} >= set(PLAYER_METRICS) - counted
    assert not [m for m in (*TEAM_METRICS, *PLAYER_METRICS) if "expected" in m or "xg" in m]


def test_the_package_stands_apart_from_the_sites_model() -> None:
    folder = Path(practice.__file__).parent
    for file in folder.glob("*.py"):
        for node in ast.walk(ast.parse(file.read_text(encoding="utf-8"))):
            if isinstance(node, ast.ImportFrom):
                # Its own modules, or a library: never ``..model`` or ``..inputs``.
                assert node.level <= 1, file.name
                assert not (node.module or "").startswith("fmip_model"), file.name
            if isinstance(node, ast.Import):
                assert not [a for a in node.names if a.name.startswith("fmip_model")], file.name


def test_every_number_of_a_made_up_league_is_what_it_was() -> None:
    """All 35 over two seasons with every source and its gaps, two rounds of cups and a summer."""
    table = build(world().records())
    kept = json.loads(NUMBERS_FILE.read_text(encoding="utf-8"))["rows"]
    assert len(kept) == 48
    for row in kept:
        want = np.array([math.nan if v is None else v for v in row["numbers"]])
        np.testing.assert_allclose(
            table.values[row["row"]], want, atol=1e-7, err_msg=str(row["row"])
        )
        np.testing.assert_allclose(table.bases[row["row"]], row["base"], atol=1e-7)
    # And the file is no proof of a number it never holds.
    for j, number in enumerate(NUMBERS):
        assert len({row["numbers"][j] for row in kept} - {None}) >= 2, number
