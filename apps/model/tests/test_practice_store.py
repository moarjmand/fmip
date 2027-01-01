"""The practice table and the database (T-2500, D-662).

An edition cannot be taken back, so every test here works in one transaction
and leaves nothing: the commands are given this connection in place of their
own. Needs ``DATABASE_URL``; the edition's own bytes are tested without it.
"""

from __future__ import annotations

import contextlib
import json
import os
import re
from collections.abc import Iterator
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import numpy as np
import psycopg
import pytest
from practice_example import EXAMPLE, RUNS, SPANS, a_table, cut, example
from practice_world import WHEN, World, soon, world

from fmip_model.practice import __main__ as command
from fmip_model.practice import fit as fitting
from fmip_model.practice import store
from fmip_model.practice.edition import (
    Column,
    Edition,
    Fitted,
    content_sha256,
    families_json,
    fit_json,
    flaws,
    log_chances_of,
    make,
    outcomes_of,
    scale_from_json,
    sums_from_bytes,
)
from fmip_model.practice.families import DAY, FAMILIES, NUMBERS, build
from fmip_model.practice.fit import HalfYear, losses, numbers_of, practise, score
from fmip_model.practice.records import Records
from fmip_model.practice.site_line import SiteLine

DATABASE_URL = os.environ.get("DATABASE_URL")
needs_db = pytest.mark.skipif(not DATABASE_URL, reason="DATABASE_URL not set")
Conn = psycopg.Connection[tuple[Any, ...]]


# ------------------------------------------------------------------ an edition's bytes


@pytest.fixture(scope="module")
def edition() -> Edition:
    return make(a_table(), {}, "0" * 64, SPANS)


def test_a_run_on_the_stored_bytes_is_the_run_on_the_numbers(edition: Edition) -> None:
    table = a_table()
    halves = practise(table, SPANS)
    for dials in (
        {"strength": 100.0},
        {f.key: 100.0 for f in FAMILIES},
        {"strength": 60.0, "shots": 150.0},
    ):
        rows, want = score(table, halves, dials)
        got = losses(log_chances_of(edition, dials), outcomes_of(edition))
        # The numbers are kept as 32-bit floats: a millionth of a point.
        np.testing.assert_allclose(got, want, atol=2e-6)
    assert edition.matches == len(rows)
    assert edition.first_day == datetime.fromtimestamp(int(table.kickoffs[rows[0]]), UTC).date()
    assert edition.coming.learned_to == date(2023, 5, 31)
    assert [f.learned_to for f in edition.fits[:-1]] == [date(2023, 5, 7), date(2023, 5, 19)]


def test_what_is_unknown_is_stored_as_unknown_and_counted(edition: Edition) -> None:
    table = a_table()
    rows = practise(table, SPANS)
    inside = np.concatenate([half.rows for half in rows])
    at = 0
    for family, covered in zip(edition.families, edition.covered, strict=True):
        for n in range(len(family.numbers)):
            stored = np.frombuffer(edition.column(f"number:{family.key}:{n + 1}").bytes, "<f4")
            assert np.array_equal(np.isnan(stored), np.isnan(table.values[inside, at + n]))
        known = ~np.isnan(table.values[inside, at : at + len(family.numbers)])
        assert covered == pytest.approx(known.any(axis=1).mean(), abs=1e-4)
        at += len(family.numbers)
    assert at == len(NUMBERS)


def test_a_price_is_a_line_beside_the_numbers_and_never_in_them(edition: Edition) -> None:
    table = a_table()
    first = practise(table, SPANS)[0].rows[0]
    priced = make(table, {table.ids[first]: (0.5, 0.3, 0.2)}, "0" * 64, SPANS)
    home = np.frombuffer(priced.column("price_home").bytes, "<f4")
    away = np.frombuffer(priced.column("price_away").bytes, "<f4")
    assert home[0] == pytest.approx(np.log(0.5 / 0.3), abs=1e-6)
    assert away[0] == pytest.approx(np.log(0.2 / 0.3), abs=1e-6)
    assert np.isnan(home[1:]).all()
    others = [c for c in edition.columns if not c.name.startswith("price")]
    assert [c for c in priced.columns if not c.name.startswith("price")] == others
    assert priced.sums_bytes == edition.sums_bytes


def test_the_hash_tells_a_changed_byte_and_what_was_read_is_not_part_of_it(
    edition: Edition,
) -> None:
    whole = content_sha256(edition)
    assert whole == content_sha256(make(a_table(), {}, "f" * 64, SPANS))
    column = edition.column("outcome")
    spoilt = Column(
        column.name, column.width, bytes([(column.bytes[0] + 1) % 3]) + column.bytes[1:]
    )
    others = tuple(spoilt if c.name == "outcome" else c for c in edition.columns)
    assert content_sha256(replace(edition, columns=others)) != whole
    turned = tuple(reversed(edition.competitions))
    assert content_sha256(replace(edition, competitions=turned)) != whole


def test_a_number_that_is_none_is_refused_and_an_unknown_one_is_not(edition: Edition) -> None:
    assert flaws(edition) == []
    first, *others = edition.fits
    sums = replace(first.sums, second=first.sums.second * np.nan)
    assert flaws(replace(edition, fits=(replace(first, sums=sums), *others))) == [
        "2023-H1: the sums"
    ]
    short = replace(first.scale, rest=first.scale.rest[:-1])
    assert flaws(replace(edition, fits=(replace(first, scale=short), *others))) == [
        "2023-H1: the scale's rest"
    ]
    for name, value, bad in (
        ("base_home", np.nan, True),
        ("number:strength:1", np.inf, True),
        ("number:strength:1", np.nan, False),
    ):
        column = edition.column(name)
        values = np.frombuffer(column.bytes, "<f4").copy()
        values[0] = value
        spoilt = replace(column, bytes=values.tobytes())
        columns = tuple(spoilt if c.name == name else c for c in edition.columns)
        assert bool(flaws(replace(edition, columns=columns))) is bad


def test_the_example_both_languages_read_is_what_this_code_writes() -> None:
    kept = json.loads(EXAMPLE.read_text(encoding="utf-8"))
    made = example()
    assert [c["name"] for c in kept["columns"]] == [c.name for c in made.columns]
    assert kept["families"] == families_json(made)
    fits = kept["fit"]["fits"]
    sums = sums_from_bytes(_bytes(kept["sums"]), sum(f["numbers"] for f in kept["families"]))
    read = Edition(
        recipe=kept["recipe"],
        families=made.families,
        covered=made.covered,
        competitions=tuple(kept["competitions"]),
        fits=tuple(
            Fitted(
                f["name"], date.fromisoformat(f["learned_to"]), f["matches"], scale_from_json(f), s
            )
            for f, s in zip(fits, sums, strict=True)
        ),
        columns=tuple(Column(c["name"], c["width"], _bytes(c["bytes"])) for c in kept["columns"]),
        first_day=made.first_day,
        last_day=made.last_day,
        matches=kept["matches"],
        records_sha256="0" * 64,
    )
    assert content_sha256(read) == kept["content_sha256"]
    assert [run["dials"] for run in kept["runs"]] == list(RUNS)
    for run in kept["runs"]:
        for one in (read, made):
            got = losses(log_chances_of(one, run["dials"]), outcomes_of(one))
            np.testing.assert_allclose(got, run["losses"], atol=1e-6)
    # Strict JSON: nothing in it is NaN.
    json.dumps(fit_json(made), allow_nan=False)


def _bytes(packed: str) -> bytes:
    import base64

    return base64.b64decode(packed)


# ------------------------------------------------------------------ the database


@pytest.fixture
def conn() -> Iterator[Conn]:
    assert DATABASE_URL
    with contextlib.closing(psycopg.connect(DATABASE_URL)) as opened:
        yield opened
        opened.rollback()


def put(conn: Conn, made: World) -> None:
    """The made-up league as rows of the site's own tables, in the open transaction."""
    sides = {
        side: (m, club, way)
        for m in made.matches
        for side, club, way in ((m.home_side, m.home, "home"), (m.away_side, m.away, "away"))
    }
    teams = {club for m in made.matches for club in (m.home, m.away)}
    people = {c for m in made.matches for c in (m.home_coach, m.away_coach) if c}
    tables: list[tuple[str, list[tuple[Any, ...]]]] = [
        (
            "competition (id, name, kind, scope, gender)",
            [
                (made.league, "Practice league", "league", "continental", "men"),
                (made.cup, "Practice cup", "cup", "continental", "men"),
            ],
        ),
        (
            "season (id, competition_id, label, start_date, end_date)",
            [
                (season, league, f"{2024 + i}/{25 + i}", f"{2024 + i}-07-01", f"{2025 + i}-06-30")
                for i, (season, league) in enumerate(made.seasons)
            ],
        ),
        ("team (id, name, kind, gender)", [(t, f"Practice {t[:8]}", "club", "men") for t in teams]),
        (
            "person (id, full_name, date_of_birth)",
            [
                *((p, "Player", born) for p, born in made.births.items()),
                *((c, "Coach", None) for c in people),
            ],
        ),
        ("venue (id, name)", [(v, "Ground") for v in {m.venue for m in made.matches}]),
        (
            "fixture (id, season_id, kickoff_at, status, venue_id)",
            [
                (
                    m.id,
                    m.season,
                    datetime.fromtimestamp(m.kickoff, UTC),
                    "scheduled" if m.home_goals is None else "finished",
                    m.venue,
                )
                for m in made.matches
            ],
        ),
        (
            "fixture_participant (id, fixture_id, team_id, side, formation, coach_id)",
            [
                (
                    side,
                    m.id,
                    club,
                    way,
                    m.home_formation if way == "home" else m.away_formation,
                    m.home_coach if way == "home" else m.away_coach,
                )
                for side, (m, club, way) in sides.items()
            ],
        ),
        (
            "fixture_score (fixture_id, kind, home, away)",
            [
                *((m.id, "full_time", m.home_goals, m.away_goals) for m in made.finished),
                *(
                    (m.id, "half_time", m.home_half, m.away_half)
                    for m in made.finished
                    if m.home_half is not None
                ),
            ],
        ),
        ("fixture_stat (participant_id, metric, value)", list(made.figures)),
        ("fixture_player_stat (participant_id, person_id, metric, value)", list(made.players)),
        ("lineup (participant_id, person_id, role)", list(made.sheets)),
        (
            "transfer_listing (source, subject_team_id, person_name, transfer_date, kind,"
            " from_team_id, from_name, to_team_id, to_name, fetched_at)",
            [
                (
                    "api_football",
                    club,
                    "A player",
                    day,
                    kind,
                    club if way == "out" else None,
                    "A club",
                    club if way == "in" else None,
                    "A club",
                    datetime.now(UTC),
                )
                for club, day, way, kind in made.moves
            ],
        ),
    ]
    with conn.cursor() as cur:
        for table, rows in tables:
            with cur.copy(f"COPY {table} FROM STDIN") as copy:
                for row in rows:
                    copy.write_row(row)


def same(one: Records, other: Records, wanted: set[str]) -> None:
    got, want = build(one, wanted=wanted), build(other, wanted=wanted)
    assert got.ids == want.ids
    # A rating and an age are rounded by the query.
    np.testing.assert_allclose(got.values, want.values, atol=2e-3)
    np.testing.assert_allclose(got.bases, want.bases)
    assert np.array_equal(got.outcomes, want.outcomes)


@needs_db
def test_the_reader_adds_the_rows_up_as_the_rules_say(conn: Conn) -> None:
    made = world()
    put(conn, made)
    own = {m.id for m in made.matches}
    matches = [m for m in store.read_matches(conn, WHEN + timedelta(days=9)) if m.id in own]
    assert sorted(matches, key=lambda m: m.id) == sorted(
        (
            # Half a half-time score is none at all.
            replace(m, away_half=None) if m.home_half is None else m
            for m in made.finished
        ),
        key=lambda m: m.id,
    )
    records = store.read_records(conn, matches, WHEN.date())
    counted = made.records()
    # Of the cups only the match itself is read: who played, when, and under whom.
    sides = {side for m in matches if m.is_league for side in (m.home_side, m.away_side)}
    assert records.figures == {s: f for s, f in counted.figures.items() if s in sides}
    assert set(records.players) == set(counted.players) & sides
    assert set(records.lineups) == set(counted.lineups) & sides
    for side, sums in counted.players.items():
        if side not in sides:
            continue
        assert replace(records.players[side], rating=None) == replace(sums, rating=None)
    same(
        records,
        Records(made.finished, counted.figures, counted.players, counted.lineups, counted.moves),
        own,
    )


@needs_db
def test_a_match_to_come_reads_the_same_numbers_from_far_fewer_rows(conn: Conn) -> None:
    now, when = soon()
    made = world(when)
    put(conn, made)
    coming = store.read_coming(conn, [made.league], now)
    assert {m.id for m in coming} == {m.id for m in made.to_come}
    assert store.read_coming(conn, [made.cup], now) == []
    matches = [m for m in store.read_matches(conn, now) if m.competition in (made.league, made.cup)]
    before = store.open_until(now).date()
    few = store.read_records(conn, matches, before, coming)
    whole = store.read_records(conn, matches, before)
    assert 0 < len(few.figures) < len(whole.figures)
    assert 0 < len(few.players) < len(whole.players)
    assert 0 < len(few.lineups) < len(whole.lineups)
    everything = Records(
        [*matches, *coming], whole.figures, whole.players, whole.lineups, whole.moves
    )
    ids = {m.id for m in coming}
    same(few, everything, ids)
    same(few, made.records(), ids)


def test_the_made_up_round_is_to_come_and_on_open_days_at_every_minute_of_a_day() -> None:
    day = datetime(2027, 1, 1, tzinfo=UTC)
    for minute in range(24 * 60):
        clock = day + timedelta(minutes=minute)
        now, when = soon(clock)
        last = max(m.kickoff for m in world(when).to_come) if minute % 120 == 0 else None
        ends = when + timedelta(minutes=80)
        assert last is None or last == ends.timestamp()
        assert clock <= now < when and clock < when
        assert ends < store.open_until(now), clock
        # And its rows may be written: the eve of its day is over by the real clock.
        assert clock >= ends.replace(hour=0, minute=0) - timedelta(hours=3), clock


def test_the_next_day_opens_at_23_30_utc() -> None:
    for now, want in (
        ("2026-12-31T23:29:59", "2027-01-01"),
        ("2026-12-31T23:30:00", "2027-01-02"),
        ("2027-01-01T11:40:00", "2027-01-02"),
    ):
        at = datetime.fromisoformat(now).replace(tzinfo=UTC)
        assert store.open_until(at) == datetime.fromisoformat(want).replace(tzinfo=UTC)


@needs_db
def test_a_price_is_found_by_the_clubs_and_the_day_or_the_day_beside_it(conn: Conn) -> None:
    made = world()
    put(conn, made)
    league = [m for m in made.finished if m.is_league]
    with conn.cursor() as cur:
        cur.execute(
            "INSERT INTO training.source_load"
            " (source, scope, licence_url, licence_note, url, status)"
            " VALUES ('football_data_co_uk', 'ZP practice', 'x', 'x', 'x', 'running') RETURNING id"
        )
        row = cur.fetchone()
        assert row is not None
        for club in {c for m in league for c in (m.home, m.away)}:
            cur.execute(
                "INSERT INTO training.team_alias (team_id, division, training_name)"
                " VALUES (%s, 'ZP', %s)",
                (club, club),
            )
        for m, days in zip(league[:4], (0, 1, -1, 2), strict=True):
            assert m.home_goals is not None
            assert m.away_goals is not None
            gap = m.home_goals - m.away_goals
            cur.execute(
                """
                INSERT INTO training.match (source_load_id, division, season, match_date, home_team,
                  away_team, home_goals, away_goals, result, odds_home, odds_draw, odds_away)
                VALUES (%s, 'ZP', '2425', %s, %s, %s, %s, %s, %s, 2, 4, 4)
                """,
                (
                    row[0],
                    datetime.fromtimestamp(m.kickoff + days * DAY, UTC).date(),
                    m.home,
                    m.away,
                    m.home_goals,
                    m.away_goals,
                    "H" if gap > 0 else "D" if gap == 0 else "A",
                ),
            )
    found = store.read_prices(conn, made.finished, WHEN.date())
    assert found == {m.id: (0.5, 0.25, 0.25) for m in league[:3]}


@contextlib.contextmanager
def _lent(conn: Conn) -> Iterator[Conn]:
    yield conn


@pytest.fixture
def commands(conn: Conn, monkeypatch: pytest.MonkeyPatch) -> Conn:
    """The commands, working in the test's own transaction on the made-up league alone."""
    monkeypatch.setattr(store, "connect_reader", lambda _url: _lent(conn))
    monkeypatch.setattr(store, "connect_writer", lambda _url: _lent(conn))
    return conn


def only(monkeypatch: pytest.MonkeyPatch, made: World) -> None:
    read = store.read_matches
    monkeypatch.setattr(
        store,
        "read_matches",
        lambda conn, before: [
            m for m in read(conn, before) if m.competition in (made.league, made.cup)
        ],
    )


@needs_db
def test_an_edition_is_made_whole_numbered_and_read_back(
    commands: Conn, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    made = world()
    put(commands, made)
    only(monkeypatch, made)
    monkeypatch.setattr(fitting, "FEWEST_KNOWN", 20)
    last = int(WHEN.timestamp()) // DAY * DAY
    spans = (
        HalfYear("2026-H1", last - 70 * DAY, last - 35 * DAY),
        HalfYear("2026-H2", last - 35 * DAY, last),
    )
    monkeypatch.setattr(command, "half_years", lambda: spans)
    caplog.set_level("INFO")
    before = store.editions_to_serve(commands)
    assert command.make_edition("", "the test", "a made-up league") == 0
    number = store.editions_to_serve(commands)[-1]
    assert number == max([0, *before]) + 1
    first = store.read_edition(commands, number)
    assert first is not None
    assert first.content_sha256 == content_sha256(first.edition)
    # The same records give the same edition, which is then not stored a second time.
    assert command.make_edition("", "the test", "again, by mistake") == 0
    assert store.editions_to_serve(commands)[-1] == number
    assert f"edition {number} holds just this" in caplog.text
    assert first.edition.competitions == (made.league,)
    assert first.edition.periods == ("2026-H1", "2026-H2")
    assert first.edition.matches == sum(
        m.is_league and last - 70 * DAY <= m.kickoff < last for m in made.finished
    )
    # The database itself says an edition is whole only at the commit.
    commands.execute("SET CONSTRAINTS ALL IMMEDIATE")
    assert command.check_edition("", number) == 0
    assert f"edition {number} is whole" in caplog.text
    assert command.check_edition("", 1_000_000) == 1
    # With the site's method walked over the same matches it is another one (T-2511).
    commands.execute("SET CONSTRAINTS ALL DEFERRED")
    inside = [m for m in made.finished if m.is_league and last - 70 * DAY <= m.kickoff < last]
    days = {m.id: datetime.fromtimestamp(m.kickoff, UTC).date() for m in inside[1:]}
    line = SiteLine("method@9", dict.fromkeys(days, (0.5, 0.25, 0.25)), days)
    assert command.make_edition("", "the test", "with a line", line) == 0
    assert f"method@9: {len(days)} of {len(inside)} matches" in caplog.text
    second = store.read_edition(commands, number + 1)
    assert second is not None and not second.flaws
    site = np.frombuffer(second.edition.column("site_home").bytes, "<f4")
    assert np.isnan(site).sum() == 1
    assert np.nanmax(site) == pytest.approx(np.log(2))
    row = commands.execute("SELECT reason FROM practice_edition WHERE number = %s", (number + 1,))
    assert row.fetchone() == ("with a line (the site's method: method@9)",)
    # The first one's numbers are its own still, and a line of other matches makes no edition.
    assert second.edition.sums_bytes == first.edition.sums_bytes
    strangers = SiteLine("method@9", {"x": (0.5, 0.25, 0.25)}, {"x": WHEN.date()})
    assert command.make_edition("", "the test", "a wrong file", strangers) == 1
    assert command.make_edition("", "the test", "w" * 280, line) == 1
    assert store.editions_to_serve(commands)[-1] == number + 1


@needs_db
def test_rows_of_matches_to_come_are_written_once_and_a_begun_match_stops_no_other(
    commands: Conn, monkeypatch: pytest.MonkeyPatch, edition: Edition
) -> None:
    now, when = soon()
    made = world(when)
    put(commands, made)
    only(monkeypatch, made)
    number = store.write_edition(
        commands, replace(edition, competitions=(made.league,)), "the test", "rows to come"
    )
    begun, *others = sorted(made.to_come, key=lambda m: m.kickoff)
    read = store.read_records

    def begins_meanwhile(*args: Any) -> Records:
        commands.execute("UPDATE fixture SET status = 'live' WHERE id = %s", (begun.id,))
        return read(*args)

    monkeypatch.setattr(store, "read_records", begins_meanwhile)
    assert command.make_coming("", now) == 0
    rows = commands.execute(
        """
        SELECT c.fixture_id::text, c.match_day, c.home_team_id::text, c.away_team_id::text,
               c.base_home, c.base_away, c.numbers
          FROM practice_coming c JOIN practice_edition e ON e.id = c.edition_id AND e.number = %s
         ORDER BY c.kickoff_at, c.fixture_id
        """,
        (number,),
    ).fetchall()
    assert {row[0] for row in rows} == {m.id for m in others}
    own = {m.id: m for m in others}
    table = build(made.records(), wanted=set(own))
    scaled = edition.coming.scale.apply(table.values, unknown=np.nan)
    for row in rows:
        i = table.ids.index(row[0])
        kickoff = datetime.fromtimestamp(own[row[0]].kickoff, UTC)
        assert row[1:4] == (kickoff.date(), own[row[0]].home, own[row[0]].away)
        home, draw, away = table.bases[i]
        assert row[4:6] == pytest.approx((home - draw, away - draw))
        got = np.array([np.nan if v is None else v for v in row[6]])
        np.testing.assert_allclose(got, scaled[i], atol=2e-3)
    # A second run of the day adds nothing and changes nothing.
    stored = store.read_edition(commands, number)
    assert stored is not None
    again = store.write_coming(commands, stored, table)
    assert (again.written, again.kept, again.passed) == (0, len(others), 0)
    # An edition made when the code knew fewer kinds of data gets a row of just its own (T-2523).
    older = cut(replace(edition, competitions=(made.league,)), ("strength", "shots", "cards"))
    number = store.write_edition(commands, older, "the test", "fewer kinds of data")
    stored = store.read_edition(commands, number)
    assert stored is not None
    assert store.write_coming(commands, stored, table).written == len(others)
    own_numbers = numbers_of(("strength", "shots", "cards"))
    for match, numbers in commands.execute(
        "SELECT fixture_id::text, numbers FROM practice_coming WHERE edition_id = %s", (stored.id,)
    ).fetchall():
        got = np.array([np.nan if v is None else v for v in numbers])
        np.testing.assert_allclose(got, scaled[table.ids.index(match)][own_numbers], atol=2e-3)


@needs_db
def test_a_club_whose_last_result_is_still_out_is_left_to_the_next_run(conn: Conn) -> None:
    now, when = soon()
    made = world(when)
    put(conn, made)
    coming = store.read_coming(conn, [made.league], now)
    assert store.read_waiting(conn, coming) == set()
    first = coming[0]
    last = max(
        (m for m in made.finished if first.home in (m.home, m.away)), key=lambda m: m.kickoff
    )
    eve = datetime.fromtimestamp(first.kickoff // DAY * DAY, UTC) - timedelta(hours=3)
    clubs = {last.home, last.away}
    own = {m.id for m in coming if clubs & {m.home, m.away}}
    assert first.id in own and len(own) < len(coming)
    conn.execute("DELETE FROM fixture_score WHERE fixture_id = %s", (last.id,))
    for status, hours, waits in (
        ("live", 1, True),
        ("suspended", 1, True),
        # Its result, or a kick-off that passed without a word, has not come in.
        ("finished", 1, True),
        ("scheduled", 1, True),
        # It will have no result to wait for.
        ("postponed", 1, False),
        ("abandoned", 1, False),
        # Nobody waits for ever, nor for a match these numbers do not read.
        ("live", 71, True),
        ("live", 73, False),
        ("live", -1, False),
    ):
        conn.execute(
            "UPDATE fixture SET kickoff_at = %s, status = %s WHERE id = %s",
            (eve - timedelta(hours=hours), status, last.id),
        )
        want = own if waits else set()
        assert store.read_waiting(conn, coming) == want, (status, hours)


@needs_db
def test_half_an_edition_is_refused_whole(conn: Conn, edition: Edition) -> None:
    lacking = replace(edition, columns=edition.columns[:-1])
    store.write_edition(conn, lacking, "the test", "a column short")
    with pytest.raises(
        psycopg.errors.CheckViolation, match="is not whole, it lacks: number:load:2"
    ):
        conn.execute("SET CONSTRAINTS ALL IMMEDIATE")


@needs_db
def test_an_edition_that_is_not_what_was_written_is_left_out_and_stops_no_other(
    commands: Conn,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    edition: Edition,
) -> None:
    now, when = soon()
    made = world(when)
    put(commands, made)
    only(monkeypatch, made)
    own = replace(edition, competitions=(made.league,))
    good, bad = (store.write_edition(commands, own, "the test", "two of them") for _ in range(2))
    read = store.read_edition

    def other_bytes(conn: Conn, number: int) -> store.Stored | None:
        stored = read(conn, number)
        return (
            stored if number != bad or stored is None else replace(stored, content_sha256="f" * 64)
        )

    monkeypatch.setattr(store, "read_edition", other_bytes)
    monkeypatch.setattr(store, "editions_to_serve", lambda _conn: [bad, good])
    assert command.make_coming("", now) == 1
    assert f"edition {bad} is left out: it is not what was written" in caplog.text
    assert command.check_edition("", bad) == 1
    counted = commands.execute(
        "SELECT e.number, count(*) FROM practice_coming c JOIN practice_edition e"
        " ON e.id = c.edition_id WHERE e.number = ANY(%s) GROUP BY 1",
        ([good, bad],),
    ).fetchall()
    assert counted == [(good, len(made.to_come))]
    with pytest.raises(ValueError, match="not sound"):
        sums = replace(own.fits[0].sums, first=own.fits[0].sums.first + np.inf)
        store.write_edition(
            commands,
            replace(own, fits=(replace(own.fits[0], sums=sums), *own.fits[1:])),
            "the test",
            "never stored",
        )


def test_only_the_practice_tables_are_ever_written() -> None:
    """Every statement of the package that writes, by its words."""
    folder = Path(store.__file__).parent
    words = re.compile(
        r"\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE|MERGE\s+INTO|COPY)\s+([a-z_.]+)"
    )
    written = {
        found[1] for file in folder.glob("*.py") for found in words.findall(file.read_text("utf-8"))
    }
    assert written == {"practice_edition", "practice_column", "practice_coming"}


@needs_db
def test_the_reader_cannot_write() -> None:
    assert DATABASE_URL
    with contextlib.closing(store.connect_reader(DATABASE_URL)) as reader:
        with pytest.raises(psycopg.errors.ReadOnlySqlTransaction):
            reader.execute("UPDATE country SET name = name")
