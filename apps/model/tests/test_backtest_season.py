"""T-2429: the measurement of a season's outlook, on leagues made up for the purpose."""

from __future__ import annotations

from dataclasses import replace
from datetime import date, timedelta
from itertools import permutations

import numpy as np
import pytest

from fmip_model.backtest import season as measured
from fmip_model.backtest.season import (
    CHECKPOINTS,
    Case,
    Judged,
    PastSeasons,
    Row,
    cases_of,
    far_matches,
    history_of,
    judge,
    judge_distance,
    measure,
    read_older,
    render,
    standing,
    unexpected,
    walked_forecast,
)
from fmip_model.backtest.season_tables import (
    OfficialSeason,
    UnrecognisedSeasonError,
    read,
    recognise,
)
from fmip_model.model.dixon_coles import MatchObservation
from fmip_model.season.rules import CRITERIA

CLUBS = tuple(f"club-{i}" for i in range(8))


def results(year: int, seed: int, spread: float = 0.35) -> tuple[MatchObservation, ...]:
    """Eight clubs, each pair twice, a week a round; a lower number is a better club."""
    rng = np.random.default_rng(seed)
    pairs = list(permutations(range(len(CLUBS)), 2))
    rng.shuffle(pairs)
    out = []
    for k, (h, a) in enumerate(pairs):
        edge = spread * (a - h) / 2
        out.append(
            MatchObservation(
                date(year, 8, 1) + timedelta(days=7 * (k // 2)),
                CLUBS[h],
                CLUBS[a],
                int(rng.poisson(1.5 * np.exp(edge / 2))),
                int(rng.poisson(1.2 * np.exp(-edge / 2))),
            )
        )
    return tuple(out)


def official(
    division: str, year: int, matches: tuple[MatchObservation, ...], **changes: object
) -> OfficialSeason:
    """The true table of ``matches``, under the names an encyclopedia would use."""
    record = {c: [0, 0, 0, 0, 0] for c in CLUBS}
    for m in matches:
        for club, own, against in (
            (m.home, m.home_goals, m.away_goals),
            (m.away, m.away_goals, m.home_goals),
        ):
            record[club][0 if own > against else 1 if own == against else 2] += 1
            record[club][3] += own
            record[club][4] += against
    order = sorted(
        CLUBS,
        key=lambda c: (
            -3 * record[c][0] - record[c][1],
            record[c][4] - record[c][3],
            -record[c][3],
        ),
    )
    base = OfficialSeason(
        division=division,
        season=f"{year}/{str(year + 1)[2:]}",
        page="A season",
        revision=1,
        tie_breaks=("goal_difference", "goals_for"),
        relegation=(7, 8),
        deductions={},
        left_out=None,
        paired_by_hand={},
        table=tuple((f"FC {c.upper()}", tuple(record[c])) for c in order),  # type: ignore[misc]
    )
    return replace(base, **changes)  # type: ignore[arg-type]


def one_case(year: int = 2023, seed: int = 1, **changes: object) -> Case:
    matches = results(year, seed)
    table = official("E0", year, matches, **changes)
    return Case(table, matches, recognise(table, matches))


# --- the committed tables ----------------------------------------------------------


def test_every_official_table_is_whole() -> None:
    seasons = read()
    assert len(seasons) == len({(s.division, s.season) for s in seasons}) == 148
    for s in seasons:
        key = f"{s.division} {s.season}"
        clubs = [name for name, _ in s.table]
        assert len(set(clubs)) == len(clubs) >= 10, key
        # Every goal scored was let in, and every win is another club's loss.
        won, _, lost, scored, conceded = (sum(r[i] for _, r in s.table) for i in range(5))
        assert scored == conceded, key
        # A match may be lost by both, but then the season is not judged.
        assert won == lost or s.left_out, key
        assert set(s.tie_breaks) <= set(CRITERIA), key
        if s.relegation is not None and not s.left_out:
            # The direct places are the last ones: a chance of them is a chance of the end.
            assert 1 < s.relegation[0] <= s.relegation[1] == len(clubs), key
        for club, steps in s.deductions.items():
            assert club in clubs, key
            assert all(points >= 0 for _, points in steps), key
            days = [d for d, _ in steps if d is not None]
            assert days == sorted(days), key
        assert s.page and s.revision > 0, key
        assert set(s.paired_by_hand.values()) <= set(clubs), key
        # The final order is by points, once those taken off are off; Iraklis went
        # down in 2017 for their papers, behind a club with fewer.
        points = [3 * r[0] + r[1] - s.taken_off(name) for name, r in s.table]
        if s.left_out is None and key != "G1 2016/17":
            assert points == sorted(points, reverse=True), key


def test_the_points_off_are_the_ones_known_that_day() -> None:
    juventus = next(s for s in read() if s.division == "I1" and s.season == "2022/23")
    assert juventus.taken_off("Juventus", date(2023, 1, 19)) == 0
    assert juventus.taken_off("Juventus", date(2023, 1, 20)) == 15
    assert juventus.taken_off("Juventus", date(2023, 4, 20)) == 0
    assert juventus.taken_off("Juventus") == 10
    assert juventus.taken_off("Milan") == 0


def test_points_off_without_a_day_are_known_at_the_end_alone() -> None:
    parma = next(s for s in read() if s.division == "I1" and s.season == "2014/15")
    assert parma.taken_off("Parma", date(2015, 6, 30)) == 1
    assert parma.taken_off("Parma") == 7


def test_clubs_are_found_by_their_record_and_never_by_name() -> None:
    matches = results(2023, 1)
    table = official("E0", 2023, matches)
    found = recognise(table, matches)
    assert sorted(found.place.values()) == list(range(1, 9))
    assert all(found.name[c] == f"FC {c.upper()}" for c in CLUBS)
    assert found.differing == ()


def test_a_match_awarded_afterwards_is_allowed_and_named() -> None:
    matches = results(2023, 1)
    table = official("E0", 2023, matches)
    name, (w, d, lost, gf, ga) = table.table[0]
    changed = replace(table, table=((name, (w, d, lost, gf + 1, ga)), *table.table[1:]))
    ours = next(c for c, n in recognise(table, matches).name.items() if n == name)
    with pytest.raises(UnrecognisedSeasonError, match="nobody has paired"):
        recognise(changed, matches)
    paired = replace(changed, paired_by_hand={ours: name})
    assert recognise(paired, matches).differing == (ours,)
    assert recognise(paired, matches).place[ours] == 1


def test_two_clubs_near_each_other_keep_the_places_given_by_hand() -> None:
    # The records of Sanat Naft (safe) and Mes Kerman (down) in 2022/23. Were their own
    # match a draw awarded to one of them, the nearest pairing would swap the two.
    matches = results(2023, 1)
    table = official("E0", 2023, matches)
    clubs = {name: club for club, name in recognise(table, matches).name.items()}
    (sixth, a), (seventh, b) = table.table[5], table.table[6]
    # What the table would say with a draw between the two turned into a win, either way.
    for up, down, first, second in ((sixth, seventh, a, b), (seventh, sixth, b, a)):
        won = (first[0] + 1, first[1] - 1, first[2], first[3] + 3, first[4])
        lost = (second[0], second[1] - 1, second[2] + 1, second[3], second[4] + 3)
        rows = [(n, won if n == up else lost if n == down else r) for n, r in table.table]
        awarded = replace(table, table=tuple(rows))
        with pytest.raises(UnrecognisedSeasonError):
            recognise(awarded, matches)
        found = recognise(
            replace(awarded, paired_by_hand={clubs[up]: up, clubs[down]: down}), matches
        )
        assert found.name[clubs[up]] == up and found.name[clubs[down]] == down
        assert found.place[clubs[sixth]] == 6 and found.place[clubs[seventh]] == 7


def test_a_pair_that_is_not_there_is_refused() -> None:
    matches = results(2023, 1)
    table = official("E0", 2023, matches)
    for wrong in ({"nobody": table.table[0][0]}, {"club-0": "nobody"}, {"club-0": "FC CLUB-7"}):
        with pytest.raises(UnrecognisedSeasonError):
            recognise(replace(table, paired_by_hand=wrong), matches)


def test_another_seasons_table_is_refused() -> None:
    with pytest.raises(UnrecognisedSeasonError):
        recognise(official("E0", 2023, results(2023, 1)), results(2023, 99))
    with pytest.raises(UnrecognisedSeasonError):
        recognise(official("E0", 2023, results(2023, 1)), results(2023, 1)[:20])


def test_a_season_that_cannot_be_judged_is_named_with_its_reason() -> None:
    whole, short = results(2023, 1), results(2024, 2)
    rows = [Row("E0", "2023/24", m) for m in whole] + [Row("E0", "2024/25", m) for m in short[:-1]]
    tables = [
        official("E0", 2023, whole),
        official("E0", 2024, short),
        official("E0", 2025, whole),
        official("D1", 2023, whole, left_out="a club withdrew"),
    ]
    cases, out = cases_of(rows, tables)
    assert [c.key for c in cases] == ["E0 2023/24"]
    assert out["D1 2023/24"] == "a club withdrew"
    assert out["E0 2025/26"] == "no results held"
    assert "equally often" in out["E0 2024/25"]
    # The first was left out on purpose; the other two stop the run.
    assert unexpected(out, tables) == ["E0 2024/25", "E0 2025/26"]


# --- what was known on the day -----------------------------------------------------


def test_a_checkpoint_knows_nothing_after_its_day() -> None:
    case = one_case()
    for share in CHECKPOINTS:
        day = case.day(share)
        season = case.on(day)
        season.check()
        assert len(season.played) >= share * len(case.matches)
        assert max(m.date for m in season.played) == day
        assert min(f.date for f in season.left) > day
        assert not any(hasattr(f, "home_goals") for f in season.left)


def test_only_the_points_off_already_announced_are_used() -> None:
    probe = one_case()
    day = probe.day(0.5)
    club = "FC CLUB-3"
    case = one_case(deductions={club: ((day + timedelta(days=1), 6),)})
    assert case.rules(day).deductions == {}
    assert case.rules(day + timedelta(days=1)).deductions == {"club-3": 6}


def test_the_history_ends_on_the_day() -> None:
    first, second = results(2022, 3), results(2023, 1)
    history = history_of([Row("E0", "x", m) for m in (*first, *second)], {})
    day = second[20].date
    assert max(m.date for m in history.window("E0", day)) == day


# --- the comparisons ---------------------------------------------------------------


def test_the_curve_of_past_seasons_never_sees_the_season_it_judges() -> None:
    cases = {str(y): one_case(y, seed=y) for y in range(2011, 2019)}
    rows = {k: standing(c, c.day(0.5)) for k, c in cases.items()}
    other = replace(rows["2015"], champion=(rows["2015"].champion + 3) % 8)
    before, after = PastSeasons(rows), PastSeasons({**rows, "2015": other})
    assert before.title("2015") == pytest.approx(after.title("2015"))
    assert before.title("2016") != pytest.approx(after.title("2016"))


def test_the_curves_share_out_whole_places() -> None:
    cases = {str(y): one_case(y, seed=y) for y in range(2011, 2019)}
    past = PastSeasons({k: standing(c, c.day(0.75)) for k, c in cases.items()})
    title, down = past.title("2015"), past.relegation("2015")
    assert down is not None
    assert title.sum() == pytest.approx(1, abs=0.01)
    assert down.sum() == pytest.approx(2, abs=0.01)
    points = standing(cases["2015"], cases["2015"].day(0.75))
    assert np.argmax(title) == np.argmin(points.behind + points.place)


def test_the_gap_to_the_line_is_to_the_club_on_its_other_side() -> None:
    case = one_case()
    s = standing(case, case.day(0.5))
    assert s.above is not None and s.steps is not None
    assert (s.above[s.steps > 0] >= 0).all()
    assert (s.above[s.steps < 0] <= 0).all()
    assert (s.steps < 0).sum() == 2


def test_no_walk_leaves_the_models_own_forecast() -> None:
    first, second = results(2022, 3), results(2023, 1)
    history = history_of([Row("E0", "x", m) for m in (*first, *second)], {})
    model = history.fit("E0", second[20].date)
    still = walked_forecast(model, CLUBS[0], CLUBS[7], 0.0, 20)
    moved = walked_forecast(model, CLUBS[0], CLUBS[7], 0.08, 20)
    assert still.home > still.away
    # A walk makes the favourite less sure, never more.
    assert moved.home < still.home


def test_the_far_matches_are_eight_weeks_off() -> None:
    first, second = results(2022, 3), results(2023, 1)
    table = official("E0", 2023, second)
    case = Case(table, second, recognise(table, second))
    history = history_of([Row("E0", "x", m) for m in (*first, *second)], {})
    far = far_matches(case, history, 0.02)
    day = case.day(0.25)
    assert len(far.results) == sum((m.date - day).days > 56 for m in second) > 0
    assert len(far.model) == len(far.shares) == len(far.results)
    assert judge_distance([far] * 10)["matches"] == 10 * len(far.results)


# --- the verdict -------------------------------------------------------------------


def rows_with(model: float, past: float, table: float, honest: bool = True) -> list[Judged]:
    """Leagues of one-in-four chances that come true as often as said, or half as often."""
    chance = np.tile([0.25, 0.25, 0.75, 0.75], 10)
    came = np.tile([True, False, False, False, True, True, True, False], 5)
    came = came[np.argsort(np.tile([0, 1, 4, 5, 2, 3, 6, 7], 5) + 8 * np.repeat(range(5), 8))]
    if not honest:
        came = ~came
    return [
        Judged(
            f"{league} {y}",
            league,
            f"{2011 + y}/{12 + y}",
            {"model": model, "past": past, "table": table},
            chance,
            came,
        )
        for league in ("E0", "D1", "I1")
        for y in range(6)
    ]


def test_better_than_both_and_honest_and_broad_passes() -> None:
    v = judge("title", rows_with(0.8, 0.9, 0.85))
    assert v.against_past[2] < 0 and v.better
    assert v.slope[0] == pytest.approx(1, abs=0.05) and v.honest
    assert v.broad and v.passed


def test_exactly_one_in_ten_is_allowed() -> None:
    rows = [
        replace(
            r,
            chance=np.concatenate([r.chance, np.full(20, 0.04)]),
            happened=np.concatenate([r.happened, np.arange(20) < 2]),
        )
        for r in rows_with(0.8, 0.9, 0.85)
    ]
    v = judge("title", rows)
    assert v.unlikely == (360, 36)
    honest = replace(v, slope=(1.0, 0.9, 1.1))
    assert honest.honest
    assert not replace(honest, unlikely=(360, 37)).honest
    assert replace(honest, sure=(30, 27)).honest
    assert not replace(honest, sure=(30, 26)).honest


def test_no_league_with_enough_seasons_is_not_broad() -> None:
    v = judge("title", [r for r in rows_with(0.8, 0.9, 0.85) if r.key.endswith(("0", "1"))])
    assert v.leagues == {}
    assert not v.broad


def test_each_mark_can_fail_alone() -> None:
    assert not judge("title", rows_with(0.9, 0.9, 0.95)).better  # no better than past seasons
    assert not judge("title", rows_with(0.8, 0.9, 0.75)).better  # the table alone does better
    assert not judge("title", rows_with(0.8, 0.9, 0.85, honest=False)).honest
    rows = [
        replace(r, loss={**r.loss, "past": 0.7 if r.division != "E0" else 1.5})
        for r in rows_with(0.8, 0.9, 0.85)
    ]
    v = judge("title", rows)
    assert not v.broad
    assert not v.passed


def test_a_sure_claim_that_fails_too_often_is_not_honest() -> None:
    rows = rows_with(0.8, 0.9, 0.85)
    sure = [
        replace(
            r,
            chance=np.concatenate([r.chance, [0.96, 0.96]]),
            happened=np.concatenate([r.happened, [True, i % 2 == 0]]),
        )
        for i, r in enumerate(rows)
    ]
    v = judge("title", sure)
    assert v.sure == (36, 27)
    assert not v.honest


# --- the whole ---------------------------------------------------------------------


def league(seed: int, spread: float) -> tuple[list[Row], list[OfficialSeason]]:
    rows, tables = [], []
    for division in ("E0", "D1"):
        for year in range(2019, 2026):
            matches = results(year, seed + year + (100 if division == "D1" else 0), spread)
            rows += [Row(division, f"{year}/{str(year + 1)[2:]}", m) for m in matches]
            tables.append(official(division, year, matches))
    return rows, tables


def test_the_measurement_from_end_to_end(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(measured, "RUNS", 300)
    monkeypatch.setattr(measured, "DRIFT_RUNS", 200)
    monkeypatch.setattr(measured, "DRIFTS", (0.0, 0.03, 0.4))
    monkeypatch.setattr(measured, "RESAMPLES", 200)
    monkeypatch.setattr(measured, "SLOPE_RESAMPLES", 50)
    rows, tables = league(5, spread=0.6)
    cases, out = cases_of(rows, tables)
    assert len(cases) == 14 and not out
    body = measure(cases, history_of(rows, {}))
    assert body["drift"]["seasons"] == ["D1 2021/22", "D1 2022/23", "E0 2021/22", "E0 2022/23"]  # type: ignore[index]
    # What the drift was learned from is never judged.
    assert not {"E0 2021/22", "D1 2022/23"} & set(body["judged"])  # type: ignore[arg-type, call-overload]
    assert body["distance"]["passed"]  # type: ignore[index]
    for target in ("title", "relegation"):
        verdict = body[target]
        assert isinstance(verdict, dict)
        assert verdict["league_seasons"] == 10
        assert set(verdict["log_loss"]) == {"model", "past", "table"}
        assert verdict["not_judged"] == []
        assert verdict["before_the_tuning"]["league_seasons"] == 2
    text = render(body)
    assert "## Title" in text and "## Relegation" in text


def test_a_league_of_equals_stops_at_the_first_mark(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(measured, "DRIFT_RUNS", 100)
    monkeypatch.setattr(measured, "DRIFTS", (0.0, 0.4, 2.0))
    rows, tables = league(5, spread=0.0)
    body = measure(cases_of(rows, tables)[0], history_of(rows, {}))
    assert not body["distance"]["passed"]  # type: ignore[index]
    assert "title" not in body
    assert "NOT met" in render(body)


def test_older_files_never_replace_what_the_store_holds(tmp_path) -> None:  # type: ignore[no-untyped-def]
    text = "Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR\nE0,13/08/11,A,B,1,0,H\n"
    (tmp_path / "E0-1112.csv").write_text(text, encoding="utf-8")
    (tmp_path / "D1-2122.csv").write_text(text, encoding="utf-8")
    rows, hashes = read_older(tmp_path, [("D1", "2021/22")])
    assert [(r.division, r.season, r.match.home) for r in rows] == [("E0", "2011/12", "A")]
    assert list(hashes) == ["E0-1112.csv"]
