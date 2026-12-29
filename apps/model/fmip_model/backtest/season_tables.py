"""The official final tables of past league seasons, for judging a season's outlook (T-2429, D-655).

``season_tables.json`` holds one entry a league season, read from the season's
page on the English Wikipedia (its title and revision are in the entry): the
final order, each club's record, the league's own tie-breaks, the direct
relegation places and the points taken off, with the day each was announced
where the page gives one. Facts alone, for the lab; nothing of it is shown.

Our results name clubs differently, so a club is found by its record -- won,
drawn, lost, goals for and against -- never by its name (CLAUDE.md rule 1). A
match awarded afterwards makes two records differ, and near the line two such
clubs could change places unseen: those are paired by hand in the file, and one
not listed there is refused.

The file is also the list of what is judged. A season with ``left_out`` has its
reason; every other one must be recognised, or the run does not start.
"""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path

import numpy as np
from scipy.optimize import linear_sum_assignment

from ..model.dixon_coles import MatchObservation
from ..season.rules import Criterion

FILE = Path(__file__).with_name("season_tables.json")
#: The most a club's five numbers may differ from the official ones in all: a
#: result awarded afterwards moves a win, a loss and a few goals.
AWARDED = 8
FAR = 10_000

Record = tuple[int, int, int, int, int]


class UnrecognisedSeasonError(ValueError):
    """Our results do not give the official table."""


@dataclass(frozen=True)
class OfficialSeason:
    division: str
    season: str
    page: str
    revision: int
    tie_breaks: tuple[Criterion, ...]
    #: The direct relegation places, both ends included; ``None``: not judged.
    relegation: tuple[int, int] | None
    #: By club: the day each step was announced and the total from then on.
    #: ``None`` for the day: the page gives none, so it is known at the end alone.
    deductions: Mapping[str, tuple[tuple[date | None, int], ...]]
    left_out: str | None
    #: Our name of a club -> the official one, where a match was awarded.
    paired_by_hand: Mapping[str, str]
    table: tuple[tuple[str, Record], ...]

    def taken_off(self, club: str, day: date | None = None) -> int:
        """Points off ``club`` as known on ``day``; without a day, at the end."""
        steps = self.deductions.get(club, ())
        if day is None:
            return steps[-1][1] if steps else 0
        total = 0
        for announced, points in steps:
            if announced is not None and announced <= day:
                total = points
        return total


def read(path: Path = FILE) -> tuple[OfficialSeason, ...]:
    out = []
    for e in json.loads(path.read_text(encoding="utf-8")):
        table = tuple((str(r[0]), (int(r[1]), int(r[2]), int(r[3]), int(r[4]), int(r[5])))
                      for r in e["table"])  # fmt: skip
        places = e["relegation"]
        out.append(
            OfficialSeason(
                division=e["division"],
                season=e["season"],
                page=e["page"],
                revision=int(e["revision"]),
                tie_breaks=tuple(e["tie_breaks"]),
                relegation=None if places is None else (int(places[0]), int(places[1])),
                deductions={
                    club: tuple(
                        (None if d is None else date.fromisoformat(d), int(p)) for d, p in steps
                    )
                    for club, steps in e.get("deductions", {}).items()
                },  # fmt: skip
                left_out=e.get("left_out"),
                paired_by_hand=e.get("paired_by_hand", {}),
                table=table,
            )
        )
    return tuple(out)


@dataclass(frozen=True)
class Recognised:
    """Our clubs in the official table."""

    #: Our name of the club -> its final place.
    place: Mapping[str, int]
    #: Our name of the club -> the official table's.
    name: Mapping[str, str]
    #: The clubs whose record differs: a match awarded, or one we hold wrongly.
    differing: tuple[str, ...]


def recognise(official: OfficialSeason, results: Sequence[MatchObservation]) -> Recognised:
    records = _records(results)
    clubs = sorted(records)
    if len(clubs) != len(official.table):
        raise UnrecognisedSeasonError(
            f"{len(clubs)} clubs in our results, {len(official.table)} in the official table"
        )
    names = [name for name, _ in official.table]
    ours = np.array([records[c] for c in clubs])
    theirs = np.array([record for _, record in official.table])
    apart = np.abs(ours[:, None, :] - theirs[None, :, :]).sum(axis=2)
    for club, name in official.paired_by_hand.items():
        if club not in records or name not in names:
            raise UnrecognisedSeasonError(f"no club {club} here to pair with {name}")
        i, j = clubs.index(club), names.index(name)
        if apart[i, j] > AWARDED:
            raise UnrecognisedSeasonError(f"the record of {club} is not near that of {name}")
        kept = apart[i, j]
        apart[i, :], apart[:, j] = FAR, FAR
        apart[i, j] = kept
    rows, columns = linear_sum_assignment(apart)
    for i, j in zip(rows.tolist(), columns.tolist(), strict=True):
        if apart[i, j] > AWARDED:
            raise UnrecognisedSeasonError(f"no official record is near that of {clubs[i]}")
        if apart[i, j] > 0 and clubs[i] not in official.paired_by_hand:
            raise UnrecognisedSeasonError(
                f"the record of {clubs[i]} differs from {names[j]}'s and nobody has paired them"
            )
        if (apart[i] == 0).sum() > 1:
            raise UnrecognisedSeasonError(f"two official records are that of {clubs[i]}")
    pairs = {clubs[i]: int(j) for i, j in zip(rows, columns, strict=True)}
    return Recognised(
        place={club: j + 1 for club, j in pairs.items()},
        name={club: official.table[j][0] for club, j in pairs.items()},
        differing=tuple(clubs[i] for i, j in zip(rows, columns, strict=True) if apart[i, j] > 0),
    )


def _records(results: Sequence[MatchObservation]) -> dict[str, Record]:
    out: dict[str, list[int]] = {}
    for m in results:
        for club, own, against in (
            (m.home, m.home_goals, m.away_goals),
            (m.away, m.away_goals, m.home_goals),
        ):
            r = out.setdefault(club, [0, 0, 0, 0, 0])
            r[0 if own > against else 1 if own == against else 2] += 1
            r[3] += own
            r[4] += against
    return {club: (r[0], r[1], r[2], r[3], r[4]) for club, r in out.items()}
