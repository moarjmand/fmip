"""The site's method walked over the past, read from the file that walk wrote (T-2511, D-667).

``fmip_model.backtest.practice_line`` writes it, apart from this package: the
practice page's own arithmetic imports nothing of the site's model, and takes
its chances as it takes a bookmaker's price, a line to compare with and never
an input. The file is ``version,id,day,home,draw,away``, one version alone.
"""

from __future__ import annotations

import csv
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime

import numpy as np

from .edition import Edition
from .families import Table

FIELDS = ("version", "id", "day", "home", "draw", "away")
Chances = tuple[float, float, float]
#: Less of a league that it has, or of all the matches, is a walk that did not end:
#: of four seasons it has 0.99 of its worst league and 0.92 of all, without the smallest 0.89.
LEAGUE, WHOLE = 0.95, 0.90


@dataclass(frozen=True, slots=True)
class SiteLine:
    #: The model version walked, as ``<name>@<version>``.
    version: str
    chances: dict[str, Chances]
    days: dict[str, date]

    def of(self, table: Table) -> dict[str, Chances]:
        """Its chances for the table's matches, by id.

        A match put on another day since the walk has none: its forecast was
        made for the day it was then to be played on.
        """
        out: dict[str, Chances] = {}
        for id_, kickoff in zip(table.ids, table.kickoffs, strict=True):
            day = datetime.fromtimestamp(int(kickoff), UTC).date()
            if self.days.get(id_) == day:
                out[id_] = self.chances[id_]
        return out


def read_line(lines: Iterable[str]) -> SiteLine:
    """The file, or ``ValueError``: three chances that are none spoil an edition for good."""
    reader = csv.DictReader(lines)
    if tuple(reader.fieldnames or ()) != FIELDS:
        raise ValueError(f"the line's columns are not {','.join(FIELDS)}")
    versions: set[str] = set()
    chances: dict[str, Chances] = {}
    days: dict[str, date] = {}
    for row in reader:
        id_ = row["id"]
        try:
            three = (float(row["home"]), float(row["draw"]), float(row["away"]))
            days[id_] = date.fromisoformat(row["day"])
        except (TypeError, ValueError) as error:
            raise ValueError(f"the line's row {reader.line_num} is not whole") from error
        if not all(0 < p < 1 for p in three) or abs(sum(three) - 1) > 1e-6:
            raise ValueError(f"the line's chances for {id_} are not three that make one")
        if id_ in chances:
            raise ValueError(f"the line has {id_} twice")
        versions.add(row["version"])
        chances[id_] = three
    if len(versions) != 1:
        raise ValueError("the line is not of one version")
    return SiteLine(versions.pop(), chances, days)


def missing(edition: Edition) -> list[str]:
    """Why the edition's line is not a whole walk; an edition cannot be taken back.

    A league with no match at all may be one the version does not forecast. One
    with a part of its matches is not, and neither is a line of a few leagues.
    """
    known = ~np.isnan(np.frombuffer(edition.column("site_home").bytes, dtype="<f4"))
    league = np.frombuffer(edition.column("competition").bytes, dtype="u1")
    found = []
    if known.mean() < WHOLE:
        found.append(f"it has {known.sum()} of {len(known)} matches")
    for i, competition in enumerate(edition.competitions):
        own = known[league == i]
        if 0 < own.mean() < LEAGUE:
            found.append(f"it has {own.sum()} of {len(own)} matches of league {competition}")
    return found
