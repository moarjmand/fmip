"""The practice table's commands (T-2500, D-662).

    python -m fmip_model.practice edition --by <who> --reason <why>
    python -m fmip_model.practice coming
    python -m fmip_model.practice check --edition <number>

``edition`` makes one more fixed version of the table of past matches, seldom
and by hand. ``coming`` writes the numbers of the league matches still to begin
today, and from 23:30 UTC of tomorrow's too, for the newest edition and each one
a running setting was made on; a second run the same day adds only what the
first could not.
``check`` reads an edition back and says whether it is the one written and
what its two fixed lines score. None of them reads or writes a forecast of the
site, and ``edition`` reads no match of the sealed half-year. The database is
``DATABASE_URL``.
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
import time
from collections.abc import Sequence
from datetime import UTC, datetime

import psycopg

from . import store
from .edition import content_sha256, days_of, log_chances_of, make, outcomes_of
from .families import DAY, Table, build
from .fit import half_years, log_chances, losses
from .judge import spread, weeks_of

log = logging.getLogger("fmip_model.practice")


def _past(url: str, ends: datetime) -> tuple[Table, store.Prices, str]:
    """The table, the prices and the hash of what both came from; the records end here."""
    started = time.monotonic()
    with store.connect_reader(url) as reader:
        matches = store.read_matches(reader, ends)
        log.info("read %d matches in %.0f s", len(matches), time.monotonic() - started)
        records = store.read_records(reader, matches, ends.date())
        prices = store.read_prices(reader, matches, ends.date())
        log.info(
            "read %d sides' figures, %d of their players, %d line-ups, %d prices in %.0f s",
            len(records.figures),
            len(records.players),
            len(records.lineups),
            len(prices),
            time.monotonic() - started,
        )
    table = build(records)
    log.info("built %d league matches in %.0f s", len(table.ids), time.monotonic() - started)
    return table, prices, store.records_sha256(records, prices)


def make_edition(url: str, by: str, reason: str) -> int:
    started = time.monotonic()
    periods = half_years()
    table, prices, read = _past(url, datetime.fromtimestamp(periods[-1].ends, UTC))
    edition = make(table, prices, read, periods)
    content = content_sha256(edition)
    with store.connect_writer(url) as writer:
        if (there := store.edition_holding(writer, content)) is not None:
            log.info("edition %d holds just this: nothing is written", there)
            return 0
        number = store.write_edition(writer, edition, by, reason)
    log.info(
        "edition %d: %d matches, %s to %s, content %s, in %.0f s",
        number,
        edition.matches,
        edition.first_day,
        edition.last_day,
        content,
        time.monotonic() - started,
    )
    return 0


def make_coming(url: str, now: datetime | None = None) -> int:
    at = now or datetime.now(UTC)
    with store.connect_reader(url) as reader:
        served, failed = _served(reader)
        if not served:
            log.info("no edition to write for")
            return failed
        leagues = sorted({one for stored in served for one in stored.edition.competitions})
        listed = store.read_coming(reader, leagues, at)
        waiting = store.read_waiting(reader, listed)
        coming = [m for m in listed if m.id not in waiting]
        if waiting:
            log.info("%d matches wait for the last result of one of their clubs", len(waiting))
        if not coming:
            log.info("no league match to write")
            return failed
        matches = store.read_matches(reader, at)
        records = store.read_records(reader, matches, store.open_until(at).date(), coming)
    for stored in served:
        own = {m.id for m in coming if m.competition in stored.edition.competitions}
        table = build(records, wanted=own)
        try:
            with store.connect_writer(url) as writer:
                result = store.write_coming(writer, stored, table)
        except psycopg.Error as error:
            log.error("edition %d: not written (%s)", stored.number, error.sqlstate)
            failed = 1
            continue
        log.info(
            "edition %d: %d matches written, %d there already, %d begun or moved",
            stored.number,
            result.written,
            result.kept,
            result.passed,
        )
    return failed


def _served(reader: store.Conn) -> tuple[list[store.Stored], int]:
    """The editions to write for, and 1 if one of them cannot be used: it stops no other."""
    served, failed = [], 0
    for number in store.editions_to_serve(reader):
        try:
            stored = store.read_edition(reader, number)
            assert stored is not None
            found = stored.flaws
        except (ValueError, KeyError) as error:
            found = [str(error)]
        if found:
            log.error("edition %d is left out: %s", number, "; ".join(found))
            failed = 1
        else:
            assert stored is not None
            served.append(stored)
    return served, failed


def check_edition(url: str, number: int) -> int:
    with store.connect_reader(url) as reader:
        stored = store.read_edition(reader, number)
    if stored is None:
        log.error("there is no edition %d", number)
        return 1
    if found := stored.flaws:
        log.error("edition %d is not sound: %s", number, "; ".join(found))
        return 1
    edition = stored.edition
    outcomes, weeks = outcomes_of(edition), weeks_of(days_of(edition) * DAY)
    strength = {"strength": 100.0}
    rates = losses(log_chances(edition.bases()), outcomes)
    alone = losses(log_chances_of(edition, strength), outcomes)
    machine = losses(
        log_chances_of(edition, {family.key: 100.0 for family in edition.families}), outcomes
    )
    log.info("edition %d is whole: %d matches, %s", number, edition.matches, stored.content_sha256)
    for name, gains in (
        ("strength over the leagues' usual rates", rates - alone),
        (f"all {len(edition.families)} families over strength", alone - machine),
    ):
        gain, error = spread(gains, weeks)
        log.info("%s: %.2f points, error %.2f", name, 1000 * gain, 1000 * error)
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m fmip_model.practice")
    commands = parser.add_subparsers(dest="command", required=True)
    edition = commands.add_parser("edition", help="make one more edition of the past")
    edition.add_argument("--by", required=True)
    edition.add_argument("--reason", required=True)
    commands.add_parser("coming", help="write the numbers of the matches to come")
    check = commands.add_parser("check", help="read an edition back and prove it")
    check.add_argument("--edition", type=int, required=True)
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(message)s", stream=sys.stdout)
    url = os.environ.get("DATABASE_URL")
    if not url:
        print("DATABASE_URL is not set", file=sys.stderr)
        return 2
    if args.command == "edition":
        return make_edition(url, args.by, args.reason)
    if args.command == "coming":
        return make_coming(url)
    return check_edition(url, args.edition)


if __name__ == "__main__":
    raise SystemExit(main())
