"""A small edition of the practice table, for the tests of both languages (T-2500, D-662).

    python -m tests.practice_example      # writes contract/practice-edition.example.json

Made-up matches in real bytes: the API's reader is held to the same file, to
the same hash and to the same chances. Written by hand when the recipe changes,
not by a test: the last bits of a fit differ from one computer to another.
"""

from __future__ import annotations

import base64
import json
from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID

import numpy as np

from fmip_model.practice.edition import (
    Edition,
    content_sha256,
    families_json,
    fit_json,
    log_chances_of,
    make,
    outcomes_of,
)
from fmip_model.practice.families import NUMBERS, Table
from fmip_model.practice.fit import LEARN_FROM, HalfYear, Sums, log_chances, losses, numbers_of

EXAMPLE = Path(__file__).parents[1] / "contract" / "practice-edition.example.json"
DAY = 86_400
#: Two short "half-years", so that the file stays small.
SPANS = (
    HalfYear("2023-H1", 1_683_504_000, 1_683_504_000 + 12 * DAY),
    HalfYear("2023-H2", 1_683_504_000 + 12 * DAY, 1_683_504_000 + 24 * DAY),
)
FAMILIES = ("strength", "shots", "cards")
RUNS = (
    {"strength": 100},
    {"strength": 100, "shots": 100, "cards": 100},
    {"strength": 80, "shots": 150, "cards": 0},
    {"strength": 150, "cards": 35},
)


def a_table(matches: int = 2400) -> Table:
    """Matches that strength and shots on target both bear on, in two leagues."""
    rng = np.random.default_rng(5)
    values = np.where(
        rng.random((matches, len(NUMBERS))) < 0.85,
        rng.normal(0, 1, (matches, len(NUMBERS))),
        np.nan,
    )
    values[:, 0] = rng.normal(0, 160, matches)
    shots = NUMBERS.index(("shots", "on_target"))
    pull = values[:, 0] / 400 + 0.2 * np.nan_to_num(values[:, shots])
    bases = np.log(np.tile([0.45, 0.27, 0.28], (matches, 1)))
    logs = log_chances(bases + np.column_stack([pull, np.zeros(matches), -pull]))
    outcomes = (np.exp(logs).cumsum(1) < rng.random((matches, 1))).sum(1)
    leagues = [str(UUID(int=900 + int(league))) for league in rng.integers(0, 2, matches)]
    return Table(
        ids=tuple(str(UUID(int=i + 1)) for i in range(matches)),
        values=values,
        outcomes=outcomes.astype(np.int64),
        bases=bases,
        kickoffs=np.linspace(LEARN_FROM, SPANS[-1].ends - 1, matches).astype(np.int64),
        competitions=tuple(leagues),
    )


def cut(edition: Edition, keys: Sequence[str]) -> Edition:
    """The same edition with fewer families: a press reads the sums of those alone anyway."""
    columns = numbers_of(keys, edition.families)
    count = len(NUMBERS)
    at = [*columns, count, *(count + 1 + j for j in columns), 2 * count + 1]
    families = tuple(f for f in edition.families if f.key in keys)

    def scale_of(name: str, fitted: Any) -> Any:
        return getattr(fitted.scale, name)[columns]

    return replace(
        edition,
        families=families,
        covered=tuple(
            c for f, c in zip(edition.families, edition.covered, strict=True) if f.key in keys
        ),
        columns=tuple(
            c
            for c in edition.columns
            if not c.name.startswith("number:") or c.name.split(":")[1] in keys
        ),
        fits=tuple(
            replace(
                fitted,
                scale=replace(
                    fitted.scale,
                    **{
                        part: scale_of(part, fitted)
                        for part in ("mean", "spread", "slope", "centre", "rest", "silent")
                    },
                ),
                sums=Sums(
                    fitted.sums.start[at],
                    fitted.sums.first[at],
                    fitted.sums.second[np.ix_(at, at)],
                ),
            )
            for fitted in edition.fits
        ),
    )


def example() -> Edition:
    table = a_table()
    rng = np.random.default_rng(6)
    prices = {
        match: (0.5, 0.25, 0.25)
        for match, known in zip(table.ids, rng.random(len(table.ids)) < 0.5, strict=True)
        if known
    }
    return cut(make(table, prices, "0" * 64, SPANS), FAMILIES)


def as_json(edition: Edition) -> dict[str, Any]:
    def packed(data: bytes) -> str:
        return base64.b64encode(data).decode()

    return {
        "comment": "Made-up matches. Written by apps/model/tests/practice_example.py.",
        "recipe": edition.recipe,
        "families": families_json(edition),
        "competitions": list(edition.competitions),
        "periods": list(edition.periods),
        "fit": fit_json(edition),
        "sums": packed(edition.sums_bytes),
        "matches": edition.matches,
        "first_day": edition.first_day.isoformat(),
        "last_day": edition.last_day.isoformat(),
        "content_sha256": content_sha256(edition),
        "columns": [
            {"name": c.name, "width": c.width, "bytes": packed(c.bytes)} for c in edition.columns
        ],
        "runs": [
            {
                "dials": dials,
                "losses": losses(log_chances_of(edition, dials), outcomes_of(edition)).tolist(),
            }
            for dials in RUNS
        ],
    }


if __name__ == "__main__":
    EXAMPLE.write_text(
        json.dumps(as_json(example()), indent=1) + "\n", encoding="utf-8", newline="\n"
    )
    print(EXAMPLE, EXAMPLE.stat().st_size, datetime.now(UTC).isoformat())
