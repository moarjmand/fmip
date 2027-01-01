"""One fixed version of the practice table, as it is stored (T-2500, D-662).

An edition is the matches the page is practised on, each with its numbers
already scaled, and for every half-year the sums a press refits from. It is
written once and never changed (rule 5): another definition, another span or
another scale is another edition, and a run names the one it was made on.

**The bytes.** Each column holds a value a match, little-endian, in one order:
``fixture`` (the match's id), ``day`` (since 1970), ``competition`` and
``period`` (places in the edition's two lists), ``outcome`` (0 home, 1 draw,
2 away), ``base_home`` and ``base_away`` (the league's usual rates as log-odds
against the draw), ``price_home`` and ``price_away`` (a bookmaker's price
without its margin, the same way; a line to compare with, never an input,
D-303), ``site_home`` and ``site_away`` (the site's method walked over the same
matches, another such line: an edition made without one lacks both columns,
T-2511), and ``number:<family>:<n>``. What is not known is ``nan``, is counted
as missing and adds nothing (rule 3).

**The hash** is over what a run reads, in an order both languages can follow
(``content_sha256``), so the API can tell a damaged edition before it answers.
"""

from __future__ import annotations

import hashlib
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

import numpy as np

from .families import AWAY_WIN, DAY, DRAW, FAMILIES, HOME_WIN, Family, Floats, Ints, Table
from .fit import (
    HalfYear,
    Scale,
    Sums,
    forecast,
    half_years,
    learn,
    practise,
    refit,
    turned,
)

#: Raised with any change to what an edition holds: a definition, the span, the scale or the fit.
RECIPE = "practice-table@1.0.0"
#: The name of the last fit, which serves the matches to come.
COMING = "coming"
ID, FLOAT, INTEGER, SMALL = 16, 4, 4, 1
_SCALE_PARTS = ("mean", "spread", "slope", "centre", "rest")


@dataclass(frozen=True, slots=True)
class Column:
    name: str
    #: Bytes a value.
    width: int
    bytes: bytes


@dataclass(frozen=True, slots=True)
class Fitted:
    """What a half-year is scored by: the matches before it, as a scale and as sums."""

    name: str
    learned_to: date
    matches: int
    scale: Scale
    sums: Sums


@dataclass(frozen=True, slots=True)
class Edition:
    recipe: str
    families: tuple[Family, ...]
    #: The share of the matches with a value of the family, in the families' order.
    covered: tuple[float, ...]
    competitions: tuple[str, ...]
    #: One a half-year, and then the one for the matches to come.
    fits: tuple[Fitted, ...]
    columns: tuple[Column, ...]
    first_day: date
    last_day: date
    matches: int
    records_sha256: str

    @property
    def periods(self) -> tuple[str, ...]:
        return tuple(fitted.name for fitted in self.fits[:-1])

    @property
    def coming(self) -> Fitted:
        return self.fits[-1]

    @property
    def sums_bytes(self) -> bytes:
        """Each fit's start, first and second derivatives, as 8-byte floats one after the other."""
        return b"".join(
            part.astype("<f8").tobytes()
            for fitted in self.fits
            for part in (fitted.sums.start, fitted.sums.first, fitted.sums.second)
        )

    def column(self, name: str) -> Column:
        for column in self.columns:
            if column.name == name:
                return column
        raise KeyError(f"the edition has no column {name}")

    def bases(self) -> Floats:
        """The leagues' usual rates as three log-odds a match, the draw's 0."""
        out = np.zeros((self.matches, 3))
        out[:, HOME_WIN] = np.frombuffer(self.column("base_home").bytes, dtype="<f4")
        out[:, AWAY_WIN] = np.frombuffer(self.column("base_away").bytes, dtype="<f4")
        return out


def _day(seconds: int) -> date:
    return datetime.fromtimestamp(seconds, UTC).date()


def _floats(name: str, values: Floats) -> Column:
    return Column(name, FLOAT, values.astype("<f4").tobytes())


def _small(name: str, values: Sequence[int] | Ints) -> Column:
    return Column(name, SMALL, np.asarray(values, dtype=np.uint8).tobytes())


def make(
    table: Table,
    prices: Mapping[str, tuple[float, float, float]],
    records_sha256: str,
    periods: Sequence[HalfYear] | None = None,
    site: Mapping[str, tuple[float, float, float]] | None = None,
) -> Edition:
    """The edition of a table. ``prices`` are the chances a price gave, by match id.

    So are ``site``'s, the site's method walked over the past; None is no such line.
    """
    spans = tuple(periods or half_years())
    halves = practise(table, spans)
    rows = np.concatenate([half.rows for half in halves])
    if not len(rows):
        raise ValueError("no finished league match falls in the half-years of the practice")
    last = spans[-1].ends
    scale, stored, learned = learn(table, last)
    fits = [
        _fitted(
            half.half_year.name, half.half_year.begins, half.learned_from, half.scale, half.sums
        )
        for half in halves
    ]
    fits.append(_fitted(COMING, last, learned, scale, stored))
    # Unknown stays unknown here, though the fit was made with it silent.
    values = np.concatenate(
        [half.scale.apply(table.values[half.rows], unknown=np.nan) for half in halves]
    )
    competitions = tuple(sorted({table.competitions[i] for i in rows}))
    place = {competition: i for i, competition in enumerate(competitions)}
    bases = table.bases[rows]
    days = table.kickoffs[rows] // DAY
    columns = [
        Column("fixture", ID, b"".join(UUID(table.ids[i]).bytes for i in rows)),
        Column("day", INTEGER, days.astype("<i4").tobytes()),
        _small("competition", [place[table.competitions[i]] for i in rows]),
        _small("period", np.repeat(np.arange(len(halves)), [len(half.rows) for half in halves])),
        _small("outcome", table.outcomes[rows]),
        _floats("base_home", bases[:, HOME_WIN] - bases[:, DRAW]),
        _floats("base_away", bases[:, AWAY_WIN] - bases[:, DRAW]),
        *_line("price", prices, [table.ids[i] for i in rows]),
    ]
    if site is not None:
        columns += _line("site", site, [table.ids[i] for i in rows])
    at = 0
    covered = []
    for family in FAMILIES:
        own = values[:, at : at + len(family.numbers)]
        covered.append(round(float((~np.isnan(own)).any(axis=1).mean()), 4))
        columns += [_floats(f"number:{family.key}:{n + 1}", own[:, n]) for n in range(own.shape[1])]
        at += own.shape[1]
    return Edition(
        recipe=RECIPE,
        families=FAMILIES,
        covered=tuple(covered),
        competitions=competitions,
        fits=tuple(fits),
        columns=tuple(columns),
        first_day=_day(int(table.kickoffs[rows].min())),
        last_day=_day(int(table.kickoffs[rows].max())),
        matches=len(rows),
        records_sha256=records_sha256,
    )


def _line(
    name: str, chances: Mapping[str, tuple[float, float, float]], ids: Sequence[str]
) -> list[Column]:
    """Another way's three chances a match, as two log-odds against the draw."""
    unknown = (np.nan, np.nan, np.nan)
    three = np.array([chances.get(id_, unknown) for id_ in ids], dtype=np.float64)
    return [
        _floats(f"{name}_home", np.log(three[:, HOME_WIN] / three[:, DRAW])),
        _floats(f"{name}_away", np.log(three[:, AWAY_WIN] / three[:, DRAW])),
    ]


def _fitted(name: str, before: int, matches: int, scale: Scale, stored: Sums) -> Fitted:
    return Fitted(name, _day(before - DAY), matches, scale, stored)


def flaws(edition: Edition) -> list[str]:
    """What makes an edition unfit to be stored or used: a number that is none, or one short.

    An unknown number in a column is NaN and no flaw; in a league's rates, a
    scale or a sum it is one, and infinity is one everywhere.
    """
    found = []
    numbers = sum(len(family.numbers) for family in edition.families)
    for column in edition.columns:
        if column.width != FLOAT:
            continue
        values = np.frombuffer(column.bytes, dtype="<f4")
        known = not column.name.startswith("base_")
        if np.isinf(values).any() or (not known and np.isnan(values).any()):
            found.append(f"{column.name} has a number that is none")
    for fitted in edition.fits:
        scale, own = fitted.scale, fitted.sums
        for name in ("mean", "spread", "slope", "centre", "rest"):
            part = getattr(scale, name)
            if len(part) != numbers or not np.isfinite(part).all():
                found.append(f"{fitted.name}: the scale's {name}")
        if len(scale.silent) != numbers:
            found.append(f"{fitted.name}: the scale's silent")
        if not all(np.isfinite(part).all() for part in (own.start, own.first, own.second)):
            found.append(f"{fitted.name}: the sums")
    return found


def content_sha256(edition: Edition) -> str:
    """The hash of what a run reads, part by part.

    A line of text a part, then its bytes: the recipe, the families as
    ``key@version:numbers``, the leagues and the half-years, each joined by
    commas; the columns by name, as ``name:width:length``; the scales, five
    arrays of 8-byte floats and one byte a number for "silent", fit by fit;
    and the sums.
    """
    out = hashlib.sha256()

    def text(name: str, value: str) -> None:
        out.update(f"{name} {value}\n".encode())

    text("recipe", edition.recipe)
    text("families", ",".join(f"{f.key}@{f.version}:{len(f.numbers)}" for f in edition.families))
    text("competitions", ",".join(edition.competitions))
    text("periods", ",".join(edition.periods))
    for column in sorted(edition.columns, key=lambda c: c.name):
        text("column", f"{column.name}:{column.width}:{len(column.bytes)}")
        out.update(column.bytes)
    for fitted in edition.fits:
        text("scale", fitted.name)
        for part in _SCALE_PARTS:
            out.update(getattr(fitted.scale, part).astype("<f8").tobytes())
        out.update(fitted.scale.silent.astype(np.uint8).tobytes())
    sums = edition.sums_bytes
    text("sums", str(len(sums)))
    out.update(sums)
    return out.hexdigest()


def families_json(edition: Edition) -> list[dict[str, Any]]:
    return [
        {"key": f.key, "version": f.version, "numbers": len(f.numbers), "covered": covered}
        for f, covered in zip(edition.families, edition.covered, strict=True)
    ]


def fit_json(edition: Edition) -> dict[str, Any]:
    """The scales, which bring a coming match's own numbers to the stored ones' size."""
    return {
        "fits": [
            {
                "name": fitted.name,
                "learned_to": fitted.learned_to.isoformat(),
                "matches": fitted.matches,
                **{part: getattr(fitted.scale, part).tolist() for part in _SCALE_PARTS},
                "silent": fitted.scale.silent.tolist(),
            }
            for fitted in edition.fits
        ]
    }


def scale_from_json(fitted: Mapping[str, Any]) -> Scale:
    mean, spread, slope, centre, rest = (
        np.array(fitted[part], dtype=np.float64) for part in _SCALE_PARTS
    )
    silent = np.array(fitted["silent"], dtype=np.bool_)
    return Scale(mean, spread, slope, centre, rest, silent)


def sums_from_bytes(data: bytes, numbers: int) -> tuple[Sums, ...]:
    """The sums of every fit, read back. Raises when they are not whole."""
    weights = 2 * (numbers + 1)
    size = weights * (weights + 2)
    values = np.frombuffer(data, dtype="<f8").astype(np.float64)
    if not len(values) or len(values) % size:
        raise ValueError("the sums are not whole")
    return tuple(
        Sums(
            one[:weights], one[weights : 2 * weights], one[2 * weights :].reshape(weights, weights)
        )
        for one in values.reshape(-1, size)
    )


def log_chances_of(edition: Edition, dials: Mapping[str, float]) -> Floats:
    """A run on a stored edition: the logs of the three chances of every match, in its order.

    The same reading as the API's: the columns as they are stored, not the
    numbers they were made from.
    """
    on = turned(dials, edition.families)
    names = [f"number:{f.key}:{n + 1}" for f in edition.families for n in range(len(f.numbers))]

    def read(name: str, kind: str) -> Any:
        return np.frombuffer(edition.column(name).bytes, dtype=kind)

    bases = edition.bases()
    scaled = np.column_stack([read(names[j], "<f4") for j in on.columns]).astype(np.float64)
    scaled = np.where(np.isnan(scaled), 0.0, scaled)
    period = read("period", "u1")
    out = np.empty((edition.matches, 3))
    for i, fitted in enumerate(edition.fits[:-1]):
        rows = period == i
        out[rows] = forecast(scaled[rows], bases[rows], refit(fitted.sums, on.columns), on.dials)
    return out


def outcomes_of(edition: Edition) -> Ints:
    return np.frombuffer(edition.column("outcome").bytes, dtype="u1").astype(np.int64)


def days_of(edition: Edition) -> Ints:
    return np.frombuffer(edition.column("day").bytes, dtype="<i4").astype(np.int64)
