"""The practice command as its own database role (T-2506, D-665).

``deploy/practice-role.sql`` is run here as it stands, but for its own BEGIN and
COMMIT: the role, its rights and the rows are made in one transaction that is
taken back, and the commands then work as the role. Needs ``DATABASE_URL``.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

import psycopg
import pytest
from practice_example import SPANS, a_table
from practice_world import world
from test_practice_store import SOON, Conn, commands, conn, needs_db, only, put

from fmip_model.practice import __main__ as command
from fmip_model.practice import store
from fmip_model.practice.edition import make

__all__ = ["commands", "conn"]

SQL = Path(__file__).resolve().parents[3] / "deploy" / "practice-role.sql"


def set_role(conn: Conn) -> None:
    lines = SQL.read_text(encoding="utf-8").splitlines()
    assert lines.count("BEGIN;") == 1 and lines.count("COMMIT;") == 1
    text = "\n".join(line for line in lines if line not in ("BEGIN;", "COMMIT;"))
    conn.execute(text.encode())


@pytest.fixture
def role(commands: Conn) -> Iterator[Conn]:
    set_role(commands)
    yield commands


@needs_db
def test_the_commands_do_all_their_work_as_the_role(
    commands: Conn, monkeypatch: pytest.MonkeyPatch
) -> None:
    now = datetime.now(UTC).replace(microsecond=0)
    made = world(now + SOON)
    put(commands, made)
    only(monkeypatch, made)
    edition = replace(make(a_table(), {}, "0" * 64, SPANS), competitions=(made.league,))
    set_role(commands)
    commands.execute("SET LOCAL ROLE fmip_practice")
    number = store.write_edition(commands, edition, "the test", "as the role")
    commands.execute("SET CONSTRAINTS ALL IMMEDIATE")
    assert command.check_edition("", number) == 0
    assert command.make_coming("", now) == 0
    row = commands.execute(
        "SELECT count(*) FROM practice_coming c JOIN practice_edition e ON e.id = c.edition_id"
        " WHERE e.number = %s",
        (number,),
    ).fetchone()
    assert row == (len(made.to_come),)
    # And everything else an edition is made from.
    assert store.read_prices(commands, made.finished, now.date()) == {}


@needs_db
@pytest.mark.parametrize(
    "act",
    [
        "SELECT email FROM user_account LIMIT 1",
        "SELECT full_name FROM person LIMIT 1",
        "SELECT note FROM practice_run LIMIT 1",
        "INSERT INTO practice_run (number) VALUES (1)",
        "UPDATE practice_coming SET base_home = 0",
        "DELETE FROM practice_edition",
        "UPDATE fixture SET status = 'finished'",
        "UPDATE practice_setting SET ended_why = 'x'",
        "CREATE TABLE mine (id integer)",
    ],
)
def test_it_may_do_nothing_else(role: Conn, act: str) -> None:
    role.execute("SET LOCAL ROLE fmip_practice")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        role.execute(act.encode())


@needs_db
def test_it_cannot_log_in_by_itself_and_what_it_was_given_besides_is_taken_back(role: Conn) -> None:
    found = role.execute(
        "SELECT rolcanlogin, rolsuper, rolpassword IS NULL FROM pg_authid"
        " WHERE rolname = 'fmip_practice'"
    ).fetchone()
    assert found == (False, False, True)
    role.execute("GRANT UPDATE ON fixture TO fmip_practice")
    set_role(role)
    found = role.execute(
        "SELECT has_any_column_privilege('fmip_practice', 'fixture', 'UPDATE')"
    ).fetchone()
    assert found == (False,)


@needs_db
def test_a_right_given_to_everybody_stops_it(role: Conn) -> None:
    role.execute("GRANT UPDATE (note) ON practice_run TO PUBLIC")
    with pytest.raises(psycopg.errors.RaiseException, match="may change: practice_run"):
        set_role(role)
