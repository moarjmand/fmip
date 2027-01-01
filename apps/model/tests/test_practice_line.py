"""The site's method walked over the past, and its reading into an edition (T-2511, D-667)."""

from __future__ import annotations

import csv
import io
from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import numpy as np
import pytest
from practice_example import SPANS, a_table

from fmip_model.backtest.practice_line import (
    FIELDS,
    MIN_HISTORY,
    Played,
    RunningElo,
    cut_of,
    fit_exact,
    main,
    walk,
)
from fmip_model.model.dixon_coles import fit
from fmip_model.model.own_elo import EloMatch, compute
from fmip_model.model.version import PUBLISHED
from fmip_model.practice import site_line
from fmip_model.practice.edition import make
from fmip_model.practice.fit import practise

START = datetime(2024, 1, 6, 15, tzinfo=UTC)


def season(rounds: int = 24, clubs: int = 8, division: str = "E0", seed: int = 3) -> list[Played]:
    """A round every week; the lower a club's number, the more it scores."""
    rng = np.random.default_rng(seed)
    out = []
    for week in range(rounds):
        order = rng.permutation(clubs)
        for i in range(0, clubs, 2):
            home, away = int(order[i]), int(order[i + 1])
            at = START + timedelta(weeks=week, hours=i)
            out.append(
                Played(
                    f"{division}-{week}-{i}",
                    int(at.timestamp()),
                    division,
                    f"club-{home}",
                    f"club-{away}",
                    int(rng.poisson(1.5 + 0.12 * (away - home))),
                    int(rng.poisson(1.1 + 0.09 * (home - away))),
                )
            )
    return out


WHOLE = (date(2024, 1, 1), date(2024, 12, 31))


def test_the_exact_climb_ends_where_the_sites_own_does() -> None:
    matches = [m.observed() for m in season()]
    day = matches[-1].date + timedelta(days=1)
    # One club known by its rating alone, and one without a rating.
    elo = {f"club-{i}": 1600.0 - 25 * i for i in range(7)} | {"newcomer": 1480.0}
    for xi, ridge, weight in ((0.002, 0.003, 0.5), (0.001, 0.3, 0.5), (0.0019, 3.0, 0.0)):
        told = {"elo": elo, "xi": xi, "ridge": ridge, "elo_weight": weight}
        mine = fit_exact(matches, day, **told)  # type: ignore[arg-type]
        its = fit(matches, day, **told)  # type: ignore[arg-type]
        assert mine.teams == its.teams
        assert mine.log_likelihood >= its.log_likelihood - 1e-6
        for home in mine.teams:
            for away in mine.teams:
                if home == away:
                    continue
                a, b = mine.predict(home, away), its.predict(home, away)
                assert a.home_win == pytest.approx(b.home_win, abs=1e-3)
                assert a.draw == pytest.approx(b.draw, abs=1e-3)


def test_the_ratings_carried_forward_are_our_own_elo() -> None:
    matches = season() + season(division="XL", seed=8)
    running = RunningElo(matches)
    for week in (5, 11, 23):
        day = (START + timedelta(weeks=week)).date()
        end = int(datetime(day.year, day.month, day.day, tzinfo=UTC).timestamp()) + 86_400
        whole = compute(
            [
                EloMatch(m.division, m.day, m.home, m.away, m.home_goals, m.away_goals)
                for m in matches
                if m.division == "E0"
            ],
            day,
        )
        alone = RunningElo([m for m in matches if m.division == "E0"]).until(end)
        assert {c: round(v, 2) for c, v in alone.items()} == {
            c: r.elo for c, r in whole.ratings.items()
        }
        assert running.until(end) != alone  # the matches across leagues count too
    with pytest.raises(ValueError, match="only go forward"):
        running.until(0)


def told(matches: Sequence[Played]) -> dict[str, tuple[float, float, float]]:
    return {
        line.id: (line.forecast.home, line.forecast.draw, line.forecast.away)
        for line in walk(matches, "E0", WHOLE)
    }


def test_a_match_knows_what_kicked_off_before_nine_on_its_eve() -> None:
    matches = season()
    last = matches[-1]
    day = last.day
    known, unknown = cut_of(day) - 1, cut_of(day)
    assert datetime.fromtimestamp(unknown, UTC) == datetime(
        day.year, day.month, day.day, tzinfo=UTC
    ) - timedelta(hours=3)
    eve = Played("eve", known, "E0", last.home, "club-x", 9, 0)
    before = told(matches)[last.id]
    assert told([*matches, eve])[last.id] != before
    for late in (unknown, last.kickoff):
        assert told([*matches, replace(eve, kickoff=late)])[last.id] == before


def test_results_of_the_day_and_after_move_nothing() -> None:
    matches = season()
    at = matches[80].kickoff
    spoilt = [replace(m, home_goals=9, away_goals=0) if m.kickoff >= at else m for m in matches]
    first = told(matches)
    again = told(spoilt)
    early = [m.id for m in matches if m.day <= matches[80].day and m.id in first]
    assert len(early) > 10
    assert {i: first[i] for i in early} == {i: again[i] for i in early}


def test_a_league_has_no_line_before_its_first_sixty_matches() -> None:
    matches = season()
    lines = told(matches)
    assert set(lines) == {m.id for m in matches[MIN_HISTORY:]}
    for three in lines.values():
        assert sum(three) == pytest.approx(1.0)
    assert list(walk(matches, "SP1", WHOLE)) == []


def write(path: Path, matches: Sequence[Played]) -> None:
    with path.open("w", encoding="utf-8", newline="") as file:
        out = csv.writer(file)
        out.writerow(["id", "kickoff", "division", "home", "away", "home_goals", "away_goals"])
        for m in matches:
            out.writerow([m.id, m.kickoff, m.division, m.home, m.away, m.home_goals, m.away_goals])


def test_the_file_it_writes_is_the_one_an_edition_reads(tmp_path: Path) -> None:
    matches = season() + season(division="AT1", seed=4)
    write(tmp_path / "matches.csv", matches)
    out = tmp_path / "line.csv"
    args = ["--matches", str(tmp_path / "matches.csv"), "--out", str(out)]
    assert main([*args, "--from", "2024-01-01", "--to", "2024-12-31"]) == 0
    assert FIELDS == site_line.FIELDS
    with out.open(encoding="utf-8", newline="") as file:
        line = site_line.read_line(file)
    assert line.version == PUBLISHED.id
    # Austria is not forecast by the published version, so it is not in the line.
    assert set(line.chances) == set(told(matches))


HEAD = ",".join(site_line.FIELDS)


@pytest.mark.parametrize(
    ("rows", "why"),
    [
        (["m@1,a,2024-01-01,0.5,0.3,0.3"], "not three that make one"),
        (["m@1,a,2024-01-01,1.0,0.0,0.0"], "not three that make one"),
        (["m@1,a,2024-01-01,nan,0.3,0.3"], "not three that make one"),
        (["m@1,a,2024-01-01,0.5,0.3,0.2"] * 2, "has a twice"),
        (["m@1,a,2024-01-01,0.5,0.3,0.2", "m@2,b,2024-01-01,0.5,0.3,0.2"], "one version"),
        ([], "one version"),
    ],
)
def test_a_spoilt_line_is_refused_whole(rows: list[str], why: str) -> None:
    with pytest.raises(ValueError, match=why):
        site_line.read_line(io.StringIO("\n".join([HEAD, *rows])))
    with pytest.raises(ValueError, match="columns"):
        site_line.read_line(io.StringIO("id,home\na,1"))


def test_it_is_a_line_beside_the_numbers_and_never_in_them() -> None:
    table = a_table()
    first = practise(table, SPANS)[0].rows[0]
    day = datetime.fromtimestamp(int(table.kickoffs[first]), UTC).date()
    other = table.ids[int(first) + 1]
    line = site_line.SiteLine(
        "m@1",
        {table.ids[first]: (0.5, 0.3, 0.2), other: (0.4, 0.3, 0.3), "elsewhere": (0.4, 0.3, 0.3)},
        {table.ids[first]: day, other: day - timedelta(days=40), "elsewhere": day},
    )
    plain = make(table, {}, "0" * 64, SPANS)
    edition = make(table, {}, "0" * 64, SPANS, line.of(table))
    assert not any(c.name.startswith("site") for c in plain.columns)
    home = np.frombuffer(edition.column("site_home").bytes, "<f4")
    away = np.frombuffer(edition.column("site_away").bytes, "<f4")
    assert home[0] == pytest.approx(np.log(0.5 / 0.3), abs=1e-6)
    assert away[0] == pytest.approx(np.log(0.2 / 0.3), abs=1e-6)
    # One put on another day since the walk has none, as one it never had.
    assert np.isnan(home[1:]).all()
    assert [c for c in edition.columns if not c.name.startswith("site")] == list(plain.columns)
    assert edition.sums_bytes == plain.sums_bytes
