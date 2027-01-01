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

from .families import Table

FIELDS = ("version", "id", "day", "home", "draw", "away")
Chances = tuple[float, float, float]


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
        three = (float(row["home"]), float(row["draw"]), float(row["away"]))
        if not all(0 < p < 1 for p in three) or abs(sum(three) - 1) > 1e-6:
            raise ValueError(f"the line's chances for {id_} are not three that make one")
        if id_ in chances:
            raise ValueError(f"the line has {id_} twice")
        versions.add(row["version"])
        chances[id_] = three
        days[id_] = date.fromisoformat(row["day"])
    if len(versions) != 1:
        raise ValueError("the line is not of one version")
    return SiteLine(versions.pop(), chances, days)
