"""The site's method walked over the past, as a line of the practice page (T-2511, D-662).

    python -m fmip_model.backtest.practice_line --matches matches.csv --out line.csv \\
        [--from 2022-07-01] [--to 2026-06-30] [--divisions E0 ...]

The practice page compares a setting with the method behind the site's
forecasts. The site's own forecasts are immutable and began in 2026, so they
cannot be that line for the years before: this walks the published version's
file (``PUBLISHED``: its constants, its window, our own Elo as its prior) over
our records instead. It is never the site's forecast, and the page says so.

**What a match may know.** The matches that kicked off before 21:00 UTC on the
eve, the same as the page's own numbers (``families.EVE``), and it is fitted
anew for every day with a match, as the service is.

**Two ways in which it is not the harness of ``walk_forward``.** It reads our
records for every league, by our own ids, because the training store holds the
big leagues from 2023 only; and ``fit_exact`` climbs the same objective as
``dixon_coles.fit`` with its exact gradient, which a walk of fifteen thousand
fits needs (a test holds the two to each other).

A league the published version does not forecast has no row, and neither has a
match of a club our records had never met, or one before its league's first 60:
missing, never guessed (rule 3). This module reads and writes files alone, and
the one it writes gets its name only when the whole walk has ended.
``matches.csv`` holds every finished match by kick-off:
``id,kickoff,division,home,away,home_goals,away_goals``, the division ``XL``
across leagues, as ``training.records`` reads them.
"""

from __future__ import annotations

import argparse
import csv
import math
import sys
import time
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import numpy as np
from numpy.typing import NDArray
from scipy.optimize import minimize

from ..model.dixon_coles import ELO_SCALE, FittedModel, MatchObservation, time_weights
from ..model.own_elo import RULES, goal_multiplier
from ..model.version import PUBLISHED, ModelVersion, refuse_calibrated
from .metrics import Forecast

#: As the harness: no forecast from fewer matches of the league.
MIN_HISTORY = 60
#: A day's matches know what kicked off before this hour of the eve, UTC.
EVE_HOUR = 21
ACROSS = "XL"
FIELDS = ("version", "id", "day", "home", "draw", "away")


@dataclass(frozen=True, slots=True)
class Played:
    id: str
    kickoff: int
    division: str
    home: str
    away: str
    home_goals: int
    away_goals: int

    @property
    def day(self) -> date:
        return datetime.fromtimestamp(self.kickoff, UTC).date()

    def observed(self) -> MatchObservation:
        return MatchObservation(self.day, self.home, self.away, self.home_goals, self.away_goals)


@dataclass(frozen=True, slots=True)
class Line:
    id: str
    day: date
    forecast: Forecast


def cut_of(day: date) -> int:
    """The moment before which a match must have kicked off to be known to ``day``'s."""
    eve = day - timedelta(days=1)
    return int(datetime(eve.year, eve.month, eve.day, EVE_HOUR, tzinfo=UTC).timestamp())


class RunningElo:
    """Our own Elo (D-111) carried forward, match by match, to one moment after another."""

    def __init__(self, matches: Sequence[Played]):
        self._matches = sorted(matches, key=lambda m: (m.kickoff, m.id))
        self._next = 0
        self._elo: dict[str, float] = {}

    def until(self, cut: int) -> Mapping[str, float]:
        """Every rating from the matches before ``cut``; a later moment each time."""
        if self._next and self._matches[self._next - 1].kickoff >= cut:
            raise ValueError("the ratings only go forward")
        while self._next < len(self._matches) and self._matches[self._next].kickoff < cut:
            m = self._matches[self._next]
            home = self._elo.get(m.home, RULES.start)
            away = self._elo.get(m.away, RULES.start)
            expected = 1.0 / (1.0 + 10.0 ** (-(home + RULES.home_advantage - away) / 400.0))
            gap = m.home_goals - m.away_goals
            change = (
                RULES.k
                * goal_multiplier(gap)
                * ((1.0 if gap > 0 else 0.5 if gap == 0 else 0.0) - expected)
            )
            self._elo[m.home] = home + change
            self._elo[m.away] = away - change
            self._next += 1
        return self._elo


def fit_exact(
    matches: Sequence[MatchObservation],
    fit_date: date,
    *,
    elo: Mapping[str, float] | None,
    xi: float,
    ridge: float,
    elo_weight: float,
) -> FittedModel:
    """``dixon_coles.fit``: the same penalised likelihood, climbed with its exact gradient."""
    elo = elo or {}
    teams = sorted({m.home for m in matches} | {m.away for m in matches} | set(elo))
    index = {team: i for i, team in enumerate(teams)}
    n = len(teams)
    h = np.array([index[m.home] for m in matches], dtype=np.int64)
    a = np.array([index[m.away] for m in matches], dtype=np.int64)
    hg = np.array([m.home_goals for m in matches], dtype=np.float64)
    ag = np.array([m.away_goals for m in matches], dtype=np.float64)
    w = time_weights([m.date for m in matches], fit_date, xi)
    low = {(x, y): (hg == x) & (ag == y) for x in (0, 1) for y in (0, 1)}

    prior = np.zeros(n)
    rated = np.zeros(n)
    if elo:
        mean = float(np.mean(list(elo.values())))
        for team, rating in elo.items():
            prior[index[team]] = ELO_SCALE * (rating - mean) / 400.0
            rated[index[team]] = 1.0

    def objective(theta: NDArray[np.float64]) -> tuple[float, NDArray[np.float64]]:
        attack, defence, home, rho = theta[:n], theta[n : 2 * n], theta[2 * n], theta[2 * n + 1]
        eta_h = attack[h] + defence[a] + home
        eta_a = attack[a] + defence[h]
        lam, mu = np.exp(eta_h), np.exp(eta_a)
        tau = np.ones_like(lam)
        by_h, by_a, by_rho = np.zeros_like(lam), np.zeros_like(lam), np.zeros_like(lam)
        s = low[0, 0]
        both = lam[s] * mu[s]
        tau[s] = 1.0 - both * rho
        by_h[s] = by_a[s] = -both * rho
        by_rho[s] = -both
        s = low[0, 1]
        tau[s] = 1.0 + lam[s] * rho
        by_h[s], by_rho[s] = lam[s] * rho, lam[s]
        s = low[1, 0]
        tau[s] = 1.0 + mu[s] * rho
        by_a[s], by_rho[s] = mu[s] * rho, mu[s]
        s = low[1, 1]
        tau[s] = 1.0 - rho
        by_rho[s] = -1.0
        tau = np.maximum(tau, 1e-10)

        gap = rated * ((attack - defence) - prior)
        level = float(np.mean(attack))
        value = (
            -float(np.sum(w * (hg * eta_h - lam + ag * eta_a - mu + np.log(tau))))
            + ridge * float(np.sum(attack**2) + np.sum(defence**2))
            + elo_weight * float(np.sum(gap**2))
            + 10.0 * level**2
        )
        g_h = w * (hg - lam + by_h / tau)
        g_a = w * (ag - mu + by_a / tau)
        slope = np.empty_like(theta)
        slope[:n] = (
            -(np.bincount(h, g_h, n) + np.bincount(a, g_a, n))
            + 2.0 * ridge * attack
            + 2.0 * elo_weight * gap
            + 20.0 * level / n
        )
        slope[n : 2 * n] = (
            -(np.bincount(a, g_h, n) + np.bincount(h, g_a, n))
            + 2.0 * ridge * defence
            - 2.0 * elo_weight * gap
        )
        slope[2 * n] = -float(np.sum(g_h))
        slope[2 * n + 1] = -float(np.sum(w * by_rho / tau))
        return value, slope

    start = np.concatenate([prior / 2, -prior / 2, [0.25, 0.0]])
    bounds = [(-3.0, 3.0)] * (2 * n) + [(-1.0, 1.0), (-0.9, 0.9)]
    found = minimize(
        objective,
        start,
        jac=True,
        method="L-BFGS-B",
        bounds=bounds,
        options={"maxiter": 2000, "ftol": 1e-12, "gtol": 1e-7},
    )
    return FittedModel(
        fit_date=fit_date,
        teams=tuple(teams),
        attack={t: float(found.x[i]) for t, i in index.items()},
        defence={t: float(found.x[n + i]) for t, i in index.items()},
        home_advantage=float(found.x[2 * n]),
        rho=float(found.x[2 * n + 1]),
        xi=xi,
        matches_used=len(matches),
        log_likelihood=float(-found.fun),
    )


def walk(
    matches: Sequence[Played],
    division: str,
    window: tuple[date, date],
    version: ModelVersion = PUBLISHED,
) -> Iterator[Line]:
    """The version's forecast of every match of one league in the window, day after day.

    ``matches`` is every match of every league and across them: the prior reads
    them all, the fit the league's own. A version that recalibrates its three
    chances afterwards is refused, as by every harness here: this does not.
    """
    refuse_calibrated(version)
    league = sorted((m for m in matches if m.division == division), key=lambda m: (m.kickoff, m.id))
    xi, ridge = version.constants_for(division)
    ratings = RunningElo(matches)
    days: dict[date, list[Played]] = {}
    for m in league:
        if window[0] <= m.day <= window[1]:
            days.setdefault(m.day, []).append(m)
    for day, todays in days.items():
        cut, eve = cut_of(day), day - timedelta(days=1)
        known = [m for m in league if m.kickoff < cut]
        since = eve - timedelta(days=version.history_days)
        # The service reads its window so: after its first day, to the eve (`model/data.py`).
        recent = [m.observed() for m in known if m.day > since]
        if len(recent) < MIN_HISTORY:
            continue
        elo = ratings.until(cut)
        # The league's clubs so far and the day's own, which its fixture list names.
        clubs = {c for m in (*known, *todays) for c in (m.home, m.away)}
        model = fit_exact(
            recent,
            eve,
            elo={c: round(elo[c], 2) for c in clubs if c in elo},
            xi=xi,
            ridge=ridge,
            elo_weight=version.elo_weight,
        )
        for m in todays:
            try:
                out = model.predict(m.home, m.away)
            except KeyError:
                continue  # a club never seen and without a rating: no forecast
            yield Line(m.id, day, Forecast(out.home_win, out.draw, out.away_win))


def read(path: Path) -> list[Played]:
    with path.open(encoding="utf-8", newline="") as file:
        return [
            Played(
                row["id"],
                int(row["kickoff"]),
                row["division"],
                row["home"],
                row["away"],
                int(row["home_goals"]),
                int(row["away_goals"]),
            )
            for row in csv.DictReader(file)
        ]


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="fmip_model.backtest.practice_line")
    parser.add_argument("--matches", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--from", dest="since", type=date.fromisoformat, default=date(2022, 7, 1))
    parser.add_argument("--to", dest="until", type=date.fromisoformat, default=date(2026, 6, 30))
    parser.add_argument("--divisions", nargs="+")
    args = parser.parse_args(argv)

    matches = read(args.matches)
    forecast = PUBLISHED.divisions or frozenset()
    asked = args.divisions or sorted({m.division for m in matches} & forecast - {ACROSS})
    outcome = {m.id: m.home_goals - m.away_goals for m in matches}
    # Half a walk must not pass for a whole one: an edition that took it could not be taken back.
    unfinished = args.out.with_name(f"{args.out.name}.part")
    with unfinished.open("w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(FIELDS)
        for division in asked:
            started, lost, count = time.monotonic(), 0.0, 0
            for line in walk(matches, division, (args.since, args.until)):
                f = line.forecast
                writer.writerow(
                    [
                        PUBLISHED.id,
                        line.id,
                        line.day,
                        *(f"{p:.8f}" for p in (f.home, f.draw, f.away)),
                    ]
                )
                gap = outcome[line.id]
                lost -= math.log(f.home if gap > 0 else f.draw if gap == 0 else f.away)
                count += 1
            file.flush()
            mean = f"{lost / count:.4f}" if count else "-"
            took = time.monotonic() - started
            print(f"{division}: {count} matches, log loss {mean}, {took:.0f} s", flush=True)
    unfinished.replace(args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
