"""Are the chances of the title and of relegation worth showing? (T-2429, D-655)

One look at past league seasons against a mark D-655 fixed beforehand. At a
quarter, half and three quarters of each season, the rest is played from what
was known that day (``fmip_model.season``) and compared with

- **past**: how clubs in that place with that gap ended in every *other* season
  here (a curve in points and places, fitted without the season it judges), and
- **table**: the same simulation with strengths from this season's results alone.

The steps, in D-655's order:

1. The drift is learned from 2021/22 and 2022/23 alone: the one that gives each
   club's final place the best log score.
2. *Distance.* Matches more than eight weeks after the quarter point must be
   forecast better than by the league's own shares of home wins, draws and away
   wins, by D-139's paired interval. If not, nothing further is run.
3. *Better, honest, broad* on 2023/24 to 2025/26 and the older seasons, the
   title and relegation each on its own.

Rows of the store come from ``DATABASE_URL`` (the lab's copy); seasons older
than it holds come from football-data.co.uk's files in ``--older``, read into
memory and written nowhere: rows added to a store would move its own Elo.

    python -m fmip_model.backtest.season --older DIR --out reports
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import psycopg
from numpy.typing import NDArray
from scipy.optimize import minimize

from ..model.dixon_coles import FittedModel, MatchObservation, fit
from ..model.own_elo import EloMatch
from ..model.poisson import score_matrix
from ..model.version import PUBLISHED, ModelVersion
from ..season import Fixture, IncompleteSeasonError, Season, SeasonRules, simulate, table_on
from ..training.football_data import parse_matches
from ..training.sources import season_label
from .elo_prior import OwnEloByDay
from .inputs import paired_bootstrap
from .metrics import Forecast, Result
from .season_tables import OfficialSeason, Recognised, UnrecognisedSeasonError, read, recognise

CHECKPOINTS = (0.25, 0.5, 0.75)
FAR_DAYS = 56
DRIFTS = (0.0, 0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.08, 0.10)
DRIFT_SEASONS = ("2021/22", "2022/23")
#: The published constants were chosen on seasons from here on (docs/15-model.md).
TUNED_FROM = "2020/21"
RUNS = 10_000
DRIFT_RUNS = 4_000
SEED = 2429
RESAMPLES = 10_000
SLOPE_RESAMPLES = 1_000
#: D-655's mark.
SURE = 0.95
#: In whole numbers: exactly nine in ten is met, whatever a float makes of 0.1.
SURE_RIGHT_IN_TEN = 9
MIN_LEAGUE_SEASONS = 5
TARGETS = ("title", "relegation")

Floats = NDArray[np.float64]
Bools = NDArray[np.bool_]


@dataclass(frozen=True)
class Case:
    """One finished league season, its clubs found in the official table."""

    official: OfficialSeason
    matches: tuple[MatchObservation, ...]
    found: Recognised

    @property
    def key(self) -> str:
        return f"{self.official.division} {self.official.season}"

    @property
    def teams(self) -> tuple[str, ...]:
        return tuple(sorted(self.found.place))

    def places(self) -> NDArray[np.int64]:
        return np.array([self.found.place[t] for t in self.teams], dtype=np.int64)

    def day(self, share: float) -> date:
        """The first day by whose end ``share`` of the season's matches were played."""
        need = share * len(self.matches)
        by_day = Counter(m.date for m in self.matches)
        played = 0
        for day in sorted(by_day):
            played += by_day[day]
            if played >= need:
                return day
        raise ValueError("a season has at least one match")

    def on(self, day: date) -> Season:
        """What was known on ``day``. A match left keeps the day it was played on."""
        return Season(
            day,
            tuple(m for m in self.matches if m.date <= day),
            tuple(Fixture(m.date, m.home, m.away) for m in self.matches if m.date > day),
        )

    def rules(self, day: date) -> SeasonRules:
        off = {t: self.official.taken_off(self.found.name[t], day) for t in self.teams}
        return SeasonRules(self.official.tie_breaks, {t: p for t, p in off.items() if p > 0})


@dataclass(frozen=True)
class History:
    """Every result by division, and our own Elo of any day from all of them."""

    matches: Mapping[str, tuple[MatchObservation, ...]]
    elo: OwnEloByDay
    version: ModelVersion = PUBLISHED

    def fit(self, division: str, day: date) -> FittedModel:
        """The published version's fit as the service would have made it on ``day``."""
        xi, ridge = self.version.constants_for(division)
        return fit(
            self.window(division, day),
            day,
            elo=self.elo.on(day, division) or None,
            xi=xi,
            ridge=ridge,
            elo_weight=self.version.elo_weight,
        )

    def fit_table(self, division: str, season: Season) -> FittedModel:
        """Strengths from this season's results alone: no prior, no older match, no decay."""
        _, ridge = self.version.constants_for(division)
        return fit(season.played, season.as_of, elo=None, xi=0.0, ridge=ridge)

    def window(self, division: str, day: date) -> list[MatchObservation]:
        since = day - timedelta(days=self.version.history_days)
        return [m for m in self.matches[division] if since < m.date <= day]


# --- the three forecasters ---------------------------------------------------------


def chances(counts: NDArray[np.int64], runs: int, first: int, last: int) -> Floats:
    """Each club's share of runs in the places, never quite nought or one."""
    hits = counts[:, first - 1 : last].sum(axis=1)
    return np.asarray((hits + 0.5) / (runs + 1), dtype=np.float64)


@dataclass(frozen=True)
class Standing:
    """A season on the day of a checkpoint, as past seasons are read by."""

    #: Points behind the leader, and places.
    behind: Floats
    place: Floats
    #: Points above the line of relegation (below it: negative), and places; ``None``: not judged.
    above: Floats | None
    steps: Floats | None
    champion: int
    down: Bools | None


def standing(case: Case, day: date) -> Standing:
    points, place = table_on(case.on(day), case.rules(day))
    final = case.places()
    in_order = np.sort(points)[::-1]
    above = steps = None
    down = None
    if case.official.relegation is not None:
        first = case.official.relegation[0]
        safe = place < first
        by_place = points[np.argsort(place)]
        # To the club on the other side of the line: the best below it, or the last above it.
        line = np.where(safe, by_place[first - 1], by_place[first - 2])
        above = (points - line).astype(np.float64)
        steps = (first - 0.5 - place).astype(np.float64)
        down = final >= first
    return Standing(
        behind=(in_order[0] - points).astype(np.float64),
        place=(place - 1).astype(np.float64),
        above=above,
        steps=steps,
        champion=int(np.argmin(final)),
        down=down,
    )


class PastSeasons:
    """How clubs so placed ended, as a curve in points and places over other seasons."""

    def __init__(self, cases: Mapping[str, Standing]) -> None:
        self.cases = cases

    def title(self, key: str) -> Floats:
        rows = [s for k, s in self.cases.items() if k != key]
        behind, place, held = _padded([s.behind for s in rows], [s.place for s in rows])
        won = np.array([s.champion for s in rows])

        def loss(theta: Floats) -> float:
            p = _softmax(theta, behind, place, held)
            return float(-np.log(p[np.arange(len(rows)), won]).mean())

        theta = _best(loss)
        s = self.cases[key]
        return np.asarray(_softmax(theta, *_padded([s.behind], [s.place]))[0], dtype=np.float64)

    def relegation(self, key: str) -> Floats | None:
        s = self.cases[key]
        if s.above is None or s.steps is None or s.down is None:
            return None
        rows = [
            (o.above, o.steps, o.down)
            for k, o in self.cases.items()
            if k != key and o.above is not None and o.steps is not None and o.down is not None
        ]
        above, steps, held = _padded([r[0] for r in rows], [r[1] for r in rows])
        down = np.zeros_like(held)
        for i, r in enumerate(rows):
            down[i, : len(r[2])] = r[2]

        def loss(theta: Floats) -> float:
            p = _share_out(theta, above, steps, held, down.sum(axis=1))
            each = -np.log(np.where(down, p, 1 - p)) * held
            return float((each.sum(axis=1) / held.sum(axis=1)).mean())

        theta = _best(loss)
        one = _padded([s.above], [s.steps])
        return np.asarray(_share_out(theta, *one, np.array([s.down.sum()]))[0], dtype=np.float64)


def _padded(first: Sequence[Floats], second: Sequence[Floats]) -> tuple[Floats, Floats, Bools]:
    width = max(len(a) for a in first)
    a, b = np.zeros((len(first), width)), np.zeros((len(first), width))
    held = np.zeros((len(first), width), dtype=np.bool_)
    for i, (x, y) in enumerate(zip(first, second, strict=True)):
        a[i, : len(x)], b[i, : len(y)], held[i, : len(x)] = x, y, True
    return a, b, held


def _best(loss: object) -> Floats:
    result = minimize(loss, np.array([0.2, 0.2]), method="Nelder-Mead")  # type: ignore[call-overload]
    return np.asarray(result.x, dtype=np.float64)


#: A curve is never quite sure either.
EDGE = 0.5 / (RUNS + 1)


def _softmax(theta: Floats, behind: Floats, place: Floats, held: Bools) -> Floats:
    u = np.where(held, -theta[0] * behind - theta[1] * place, -np.inf)
    e = np.exp(u - u.max(axis=1, keepdims=True))
    return np.asarray(np.clip(e / e.sum(axis=1, keepdims=True), EDGE, 1 - EDGE), dtype=np.float64)


def _share_out(
    theta: Floats, above: Floats, steps: Floats, held: Bools, places: NDArray[np.int64]
) -> Floats:
    """Chances whose sum is the number of places, by moving the whole curve."""
    z = -theta[0] * above - theta[1] * steps
    low, high = np.full(len(z), -80.0), np.full(len(z), 80.0)
    for _ in range(45):
        middle = (low + high) / 2
        total = (_sigmoid(z + middle[:, None]) * held).sum(axis=1)
        low, high = np.where(total < places, middle, low), np.where(total < places, high, middle)
    p = _sigmoid(z + ((low + high) / 2)[:, None])
    return np.asarray(np.clip(p, EDGE, 1 - EDGE), dtype=np.float64)


def _sigmoid(x: Floats) -> Floats:
    return np.asarray(1 / (1 + np.exp(-np.clip(x, -60, 60))), dtype=np.float64)


# --- the runs of one season --------------------------------------------------------


def drift_scores(case: Case, history: History, seed: int) -> list[float]:
    """For each drift: the mean log score of the clubs' final places, over the checkpoints."""
    final = case.places() - 1
    out = np.zeros(len(DRIFTS))
    for share in CHECKPOINTS:
        day = case.day(share)
        model, rules, season = (
            history.fit(case.official.division, day),
            case.rules(day),
            case.on(day),
        )
        for i, drift in enumerate(DRIFTS):
            outlook = simulate(season, model, rules, drift=drift, seed=seed, runs=DRIFT_RUNS)
            hits = outlook.counts[np.arange(len(final)), final]
            out[i] -= np.log((hits + 0.5) / (DRIFT_RUNS + 0.5 * len(final))).mean()
    return [float(v) for v in out / len(CHECKPOINTS)]


@dataclass(frozen=True)
class FarMatches:
    """Matches more than eight weeks after the quarter point, forecast on that day."""

    model: tuple[Forecast, ...]
    shares: tuple[Forecast, ...]
    results: tuple[Result, ...]


def far_matches(case: Case, history: History, drift: float) -> FarMatches:
    day = case.day(CHECKPOINTS[0])
    model = history.fit(case.official.division, day)
    past = Counter(_result(m) for m in history.window(case.official.division, day))
    n = sum(past.values())
    usual = Forecast(past["H"] / n, past["D"] / n, past["A"] / n)
    far = [m for m in case.matches if (m.date - day).days > FAR_DAYS]
    return FarMatches(
        tuple(walked_forecast(model, m.home, m.away, drift, (m.date - day).days / 7) for m in far),
        (usual,) * len(far),
        tuple(_result(m) for m in far),
    )


_NODES, _WEIGHTS = np.polynomial.hermite_e.hermegauss(5)


def walked_forecast(
    model: FittedModel, home: str, away: str, drift: float, weeks: float
) -> Forecast:
    """The match forecast averaged over the walk the simulation gives both clubs."""
    lam, mu = model.expected_goals(home, away)
    variance = 2 * drift * drift * weeks
    total = np.zeros(3)
    for x, wx in zip(_NODES, _WEIGHTS, strict=True):
        for y, wy in zip(_NODES, _WEIGHTS, strict=True):
            step = np.sqrt(variance)
            m = score_matrix(
                float(lam * np.exp(step * x - variance / 2)),
                float(mu * np.exp(step * y - variance / 2)),
                model.rho,
            )
            total += wx * wy * np.array([np.tril(m, -1).sum(), np.trace(m), np.triu(m, 1).sum()])
    total /= total.sum()
    return Forecast(float(total[0]), float(total[1]), float(total[2]))


def _result(m: MatchObservation) -> Result:
    return "H" if m.home_goals > m.away_goals else "A" if m.home_goals < m.away_goals else "D"


@dataclass(frozen=True)
class Simulated:
    """One season's chances at each checkpoint, by forecaster and target."""

    days: tuple[date, ...]
    #: ``[forecaster][target][checkpoint]``: a chance a club, or nothing where not judged.
    given: Mapping[str, Mapping[str, tuple[Floats, ...]]]


def play(case: Case, history: History, drift: float, seed: int) -> Simulated:
    given: dict[str, dict[str, list[Floats]]] = {
        who: {target: [] for target in TARGETS} for who in ("model", "table")
    }
    days = tuple(case.day(share) for share in CHECKPOINTS)
    for i, day in enumerate(days):
        season, rules = case.on(day), case.rules(day)
        fits = {
            "model": history.fit(case.official.division, day),
            "table": history.fit_table(case.official.division, season),
        }
        for who, fitted in fits.items():
            counts = simulate(season, fitted, rules, drift=drift, seed=seed + i, runs=RUNS).counts
            given[who]["title"].append(chances(counts, RUNS, 1, 1))
            if case.official.relegation is not None:
                given[who]["relegation"].append(chances(counts, RUNS, *case.official.relegation))
    return Simulated(days, {w: {t: tuple(v) for t, v in g.items()} for w, g in given.items()})


# --- the judgement -----------------------------------------------------------------


@dataclass(frozen=True)
class Judged:
    """A league season's losses for one target, and every club's chance behind them."""

    key: str
    division: str
    season: str
    loss: Mapping[str, float]
    chance: Floats
    happened: Bools


def losses(target: str, given: Sequence[Floats], case: Case) -> float:
    final = case.places()
    each = []
    for p in given:
        if target == "title":
            each.append(-np.log(p[int(np.argmin(final))]))
        else:
            assert case.official.relegation is not None
            down = final >= case.official.relegation[0]
            each.append(-np.log(np.where(down, p, 1 - p)).mean())
    return float(np.mean(each))


@dataclass(frozen=True)
class Verdict:
    target: str
    seasons: int
    loss: Mapping[str, float]
    against_past: tuple[float, float, float]
    against_table: float
    slope: tuple[float, float, float]
    sure: tuple[int, int]
    unlikely: tuple[int, int]
    leagues: Mapping[str, tuple[int, float]]
    better: bool = field(init=False)
    honest: bool = field(init=False)
    broad: bool = field(init=False)

    def __post_init__(self) -> None:
        put = object.__setattr__
        put(self, "better", self.against_past[2] < 0 and self.against_table <= 0)
        given, right = self.sure
        few, came = self.unlikely
        put(
            self,
            "honest",
            self.slope[1] <= 1 <= self.slope[2]
            and 10 * right >= SURE_RIGHT_IN_TEN * given
            and 10 * came <= (10 - SURE_RIGHT_IN_TEN) * few,
        )
        worse = [d for _, d in self.leagues.values() if d > 0]
        put(self, "broad", 0 < len(self.leagues) and 3 * len(worse) <= len(self.leagues))

    @property
    def passed(self) -> bool:
        return self.better and self.honest and self.broad


def judge(target: str, rows: Sequence[Judged], seed: int = SEED) -> Verdict:
    """D-655's marks 2 to 4 over league seasons."""
    n = len(rows)
    apart = np.array([r.loss["model"] - r.loss["past"] for r in rows])
    rng = np.random.default_rng(seed)
    means = np.array([apart[rng.integers(n, size=n)].mean() for _ in range(RESAMPLES)])
    low, high = np.percentile(means, [2.5, 97.5])

    chance = np.concatenate([r.chance for r in rows])
    happened = np.concatenate([r.happened for r in rows]).astype(np.float64)
    owner = np.concatenate([np.full(len(r.chance), i) for i, r in enumerate(rows)])
    logit = np.log(chance / (1 - chance))
    slopes = [_slope(logit, happened, _weights(rng, n)[owner]) for _ in range(SLOPE_RESAMPLES)]
    slope_low, slope_high = np.percentile(slopes, [2.5, 97.5])

    by_league: dict[str, list[float]] = {}
    for r, d in zip(rows, apart, strict=True):
        by_league.setdefault(r.division, []).append(float(d))
    sure, unlikely = chance >= SURE, chance <= 1 - SURE
    return Verdict(
        target=target,
        seasons=n,
        loss={who: float(np.mean([r.loss[who] for r in rows])) for who in rows[0].loss},
        against_past=(float(apart.mean()), float(low), float(high)),
        against_table=float(np.mean([r.loss["model"] - r.loss["table"] for r in rows])),
        slope=(
            _slope(logit, happened, np.ones_like(logit)),
            float(slope_low),
            float(slope_high),
        ),
        sure=(int(sure.sum()), int(happened[sure].sum())),
        unlikely=(int(unlikely.sum()), int(happened[unlikely].sum())),
        leagues={
            league: (len(d), float(np.mean(d)))
            for league, d in sorted(by_league.items())
            if len(d) >= MIN_LEAGUE_SEASONS
        },
    )


def _weights(rng: np.random.Generator, n: int) -> Floats:
    """How often each league season is drawn in one resample of all of them."""
    return np.bincount(rng.integers(n, size=n), minlength=n).astype(np.float64)


def _slope(logit: Floats, happened: Floats, weight: Floats) -> float:
    """The weighted logistic slope of what happened on the chance's log odds; 1 is honest."""
    x = np.stack([np.ones_like(logit), logit], axis=1)
    beta = np.array([0.0, 1.0])
    for _ in range(25):
        p = _sigmoid(x @ beta)
        w = weight * p * (1 - p)
        step = np.linalg.solve(
            (x * w[:, None]).T @ x + 1e-9 * np.eye(2), x.T @ (weight * (happened - p))
        )
        beta = beta + step
        if np.abs(step).max() < 1e-8:
            break
    return float(beta[1])


# --- reading -----------------------------------------------------------------------


@dataclass(frozen=True)
class Row:
    division: str
    season: str
    match: MatchObservation


def read_store(database_url: str) -> tuple[list[Row], dict[str, dict[str, str]]]:
    with psycopg.connect(database_url) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT division, season, match_date, home_team, away_team, home_goals, away_goals
              FROM training.match ORDER BY match_date, division, home_team
            """
        )
        rows = [
            Row(str(r[0]), str(r[1]), MatchObservation(r[2], str(r[3]), str(r[4]), r[5], r[6]))
            for r in cur.fetchall()
        ]
        cur.execute("SELECT division, team_id::text, training_name FROM training.team_alias")
        aliases: dict[str, dict[str, str]] = {}
        for division, team_id, name in cur.fetchall():
            aliases.setdefault(str(division), {})[str(team_id)] = str(name)
    return rows, aliases


def read_older(folder: Path, held: Iterable[tuple[str, str]]) -> tuple[list[Row], dict[str, str]]:
    """The seasons in ``folder`` (``E0-1112.csv``) the store does not hold, and each file's hash."""
    known = set(held)
    rows: list[Row] = []
    hashes: dict[str, str] = {}
    for path in sorted(folder.glob("*-*.csv")):
        division, code = path.stem.split("-")
        season = season_label(code)
        if (division, season) in known:
            continue
        raw = path.read_bytes()
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw.decode("latin-1")
        hashes[path.name] = hashlib.sha256(raw).hexdigest()
        rows += [
            Row(
                division,
                season,
                MatchObservation(
                    m.match_date, m.home_team, m.away_team, m.home_goals, m.away_goals
                ),
            )
            for m in parse_matches(text)
        ]
    return rows, hashes


def history_of(rows: Sequence[Row], aliases: Mapping[str, Mapping[str, str]]) -> History:
    by_name = {d: {name: team for team, name in a.items()} for d, a in aliases.items()}
    matches: dict[str, list[MatchObservation]] = {}
    elo: list[EloMatch] = []
    for r in rows:
        matches.setdefault(r.division, []).append(r.match)
        ids, m = by_name.get(r.division, {}), r.match
        elo.append(
            EloMatch(
                r.division,
                m.date,
                ids.get(m.home, f"{r.division}:{m.home}"),
                ids.get(m.away, f"{r.division}:{m.away}"),
                m.home_goals,
                m.away_goals,
            )
        )
    ordered = {d: tuple(sorted(ms, key=lambda m: m.date)) for d, ms in matches.items()}
    return History(ordered, OwnEloByDay(elo, aliases))


def cases_of(
    rows: Sequence[Row], official: Sequence[OfficialSeason]
) -> tuple[list[Case], dict[str, str]]:
    """The seasons that can be judged, and why each other one cannot."""
    by_season: dict[tuple[str, str], list[MatchObservation]] = {}
    for r in rows:
        by_season.setdefault((r.division, r.season), []).append(r.match)
    cases: list[Case] = []
    out: dict[str, str] = {}
    for o in official:
        key = f"{o.division} {o.season}"
        matches = tuple(sorted(by_season.get((o.division, o.season), []), key=lambda m: m.date))
        if o.left_out is not None:
            out[key] = o.left_out
            continue
        try:
            if not matches:
                raise IncompleteSeasonError("no results held")
            Season(matches[-1].date, matches, ()).check()
            cases.append(Case(o, matches, recognise(o, matches)))
        except (IncompleteSeasonError, UnrecognisedSeasonError) as error:
            out[key] = str(error)
    return cases, out


def unexpected(out: Mapping[str, str], official: Sequence[OfficialSeason]) -> list[str]:
    """Seasons that fell out without the list of official tables saying so beforehand."""
    known = {f"{o.division} {o.season}" for o in official if o.left_out is not None}
    return sorted(set(out) - known)


# --- the run -----------------------------------------------------------------------

_HISTORY: History | None = None


def _hold(history: History) -> None:
    global _HISTORY
    _HISTORY = history


def _held() -> History:
    assert _HISTORY is not None
    return _HISTORY


def _drift_job(job: tuple[Case, int]) -> list[float]:
    return drift_scores(job[0], _held(), job[1])


def _far_job(job: tuple[Case, float]) -> FarMatches:
    return far_matches(job[0], _held(), job[1])


def _play_job(job: tuple[Case, float, int]) -> Simulated:
    return play(job[0], _held(), job[1], job[2])


def measure(
    cases: Sequence[Case],
    history: History,
    *,
    drift_seasons: Sequence[str] = DRIFT_SEASONS,
    jobs: int = 1,
    say: bool = False,
) -> dict[str, object]:
    """The whole measurement; stops after the first mark if it is not met."""

    def note(text: str) -> None:
        if say:
            print(text, file=sys.stderr, flush=True)

    ordered = sorted(cases, key=lambda c: c.key)
    seeds = {c.key: SEED + 10 * i for i, c in enumerate(ordered)}
    learned = [c for c in ordered if c.official.season in drift_seasons]
    judged = [c for c in ordered if c.official.season not in drift_seasons]
    if not learned or not judged:
        raise ValueError("there must be seasons to learn the drift from and others to judge")
    _hold(history)
    with ProcessPoolExecutor(jobs, initializer=_hold, initargs=(history,)) as pool:
        run = pool.map if jobs > 1 else map
        note(f"drift: {len(learned)} league seasons")
        by_case = list(run(_drift_job, [(c, seeds[c.key]) for c in learned]))
        by_drift = np.array(by_case).mean(axis=0)
        drift = DRIFTS[int(np.argmin(by_drift))]
        if drift == DRIFTS[-1]:
            raise ValueError("the best drift is the last one tried: the grid is too short")
        body: dict[str, object] = {
            "drift": {
                "chosen": drift,
                "seasons": [c.key for c in learned],
                "log_score": {
                    str(d): round(float(v), 5) for d, v in zip(DRIFTS, by_drift, strict=True)
                },
            },
            "judged": [c.key for c in judged],
        }

        note(f"distance: {len(judged)} league seasons, drift {drift}")
        far = list(run(_far_job, [(c, drift) for c in judged]))
        body["distance"] = distance = judge_distance(far)
        if not distance["passed"]:
            return body

        note("the chances")
        played = list(run(_play_job, [(c, drift, seeds[c.key]) for c in judged]))
    simulated = dict(zip((c.key for c in judged), played, strict=True))
    past = [
        PastSeasons({c.key: standing(c, c.day(share)) for c in ordered}) for share in CHECKPOINTS
    ]
    for target in TARGETS:
        rows = judged_rows(target, judged, simulated, past)
        verdict = as_dict(judge(target, rows))
        verdict["not_judged"] = [c.key for c in judged if c.key not in {r.key for r in rows}]
        verdict["before_the_tuning"] = before_the_tuning(rows)
        body[target] = verdict
    return body


def before_the_tuning(rows: Sequence[Judged]) -> dict[str, object] | None:
    """For information, no mark: the seasons older than any the constants were chosen on."""
    old = [r for r in rows if r.season < TUNED_FROM]
    if not old:
        return None
    v = judge("before the tuning", old)
    return {
        "league_seasons": v.seasons,
        "against_past": [round(x, 5) for x in v.against_past],
        "against_table": round(v.against_table, 5),
    }


def judged_rows(
    target: str,
    cases: Sequence[Case],
    simulated: Mapping[str, Simulated],
    past: Sequence[PastSeasons],
) -> list[Judged]:
    rows = []
    for case in cases:
        if target == "relegation" and case.official.relegation is None:
            continue
        given = {who: simulated[case.key].given[who][target] for who in ("model", "table")}
        curves = [p.title(case.key) if target == "title" else p.relegation(case.key) for p in past]
        given["past"] = tuple(c for c in curves if c is not None)
        final = case.places()
        first = case.official.relegation[0] if case.official.relegation else 0
        came = final == 1 if target == "title" else final >= first
        rows.append(
            Judged(
                case.key,
                case.official.division,
                case.official.season,
                {who: losses(target, g, case) for who, g in given.items()},
                np.concatenate(given["model"]),
                np.tile(came, len(given["model"])),
            )
        )
    return rows


def judge_distance(far: Sequence[FarMatches]) -> dict[str, object]:
    model = [f for part in far for f in part.model]
    usual = [f for part in far for f in part.shares]
    results = [r for part in far for r in part.results]
    interval = paired_bootstrap(usual, model, results).log_loss
    mean = float(
        np.mean([np.log(u.of(r)) - np.log(m.of(r))
                 for u, m, r in zip(usual, model, results, strict=True)])
    )  # fmt: skip
    return {
        "matches": len(results),
        "difference": round(mean, 5),
        "interval": list(interval),
        "passed": interval[1] < 0,
    }


def as_dict(v: Verdict) -> dict[str, object]:
    return {
        "league_seasons": v.seasons,
        "log_loss": {who: round(x, 5) for who, x in v.loss.items()},
        "against_past": [round(x, 5) for x in v.against_past],
        "against_table": round(v.against_table, 5),
        "slope": [round(x, 3) for x in v.slope],
        "given_95_or_more": list(v.sure),
        "given_5_or_less": list(v.unlikely),
        "leagues": {k: [n, round(d, 5)] for k, (n, d) in v.leagues.items()},
        "better": v.better,
        "honest": v.honest,
        "broad": v.broad,
        "passed": v.passed,
    }


def met(passed: object) -> str:
    return "met" if passed else "NOT met"


def information(v: Mapping[str, object]) -> list[str]:
    """What a reader should know beside the marks; none of it decides."""
    out = []
    old = v.get("before_the_tuning")
    if isinstance(old, dict):
        past = old["against_past"]
        out.append(
            f"- For information: on the {old['league_seasons']} league seasons before "
            f"{TUNED_FROM}, which no constant of the model was chosen on, against past seasons "
            f"{past[0]:+} (95%: {past[1]} to {past[2]}) and against the table alone "
            f"{old['against_table']:+}."
        )
    missing = v.get("not_judged")
    if isinstance(missing, list) and missing:
        out.append(f"- Not judged, their places not being known: {', '.join(missing)}.")
    return out


def render(body: Mapping[str, object]) -> str:
    """The report a person reads; the numbers are the JSON's own."""
    drift, distance = body["drift"], body["distance"]
    assert isinstance(drift, dict) and isinstance(distance, dict)
    out = [
        "# The chances of the title and of relegation, measured once (T-2429, D-655)",
        "",
        f"Model `{body.get('model_version', '?')}`, {body.get('computed_on', '?')}. "
        "The mark was fixed in D-655 before this run. Lower log loss is better.",
        "",
        f"- **Drift:** {drift['chosen']} a week, "
        f"learned from {len(drift['seasons'])} league seasons.",
        f"- **1. Distance:** {met(distance['passed'])}. {distance['matches']} matches more than "
        f"eight weeks ahead; log loss against the league's own shares {distance['difference']:+} "
        f"(95%: {distance['interval'][0]} to {distance['interval'][1]}).",
    ]
    for target in TARGETS:
        v = body.get(target)
        if not isinstance(v, dict):
            continue
        past, slope, loss = v["against_past"], v["slope"], v["log_loss"]
        sure, unlikely = v["given_95_or_more"], v["given_5_or_less"]
        out += [
            "",
            f"## {target.capitalize()}: {'passed' if v['passed'] else 'not passed'}",
            "",
            f"{v['league_seasons']} league seasons. Log loss: model {loss['model']}, past seasons "
            f"{loss['past']}, this season's table {loss['table']}.",
            "",
            f"- **2. Better:** {met(v['better'])}. Against past seasons {past[0]:+} "
            f"(95%: {past[1]} to {past[2]}); against the table alone {v['against_table']:+}.",
            f"- **3. Honest:** {met(v['honest'])}. "
            f"Slope {slope[0]} (95%: {slope[1]} to {slope[2]}); "
            f"given 95% or more, {sure[1]} of {sure[0]} did it; "
            f"given 5% or less, {unlikely[1]} of {unlikely[0]}.",
            f"- **4. Broad:** {met(v['broad'])}.",
            *information(v),
            "",
            "| League | Seasons | Model against past seasons |",
            "|---|---|---|",
            *(f"| {k} | {n} | {d:+} |" for k, (n, d) in v["leagues"].items()),
        ]
    out += [
        "",
        "## Read with it",
        "",
        "- A match left is played on the day it was really played, which nobody knew beforehand.",
        "- The simulation from the table alone walks with the drift learned for the model.",
        "- Serie A since 2022/23 plays off a level first place and a level seventeenth; "
        "here the matches between the clubs decide.",
        "- Points taken off without a known day are known at the end alone.",
    ]
    left = body.get("left_out")
    if isinstance(left, dict) and left:
        out += ["", "## Seasons left out", "", *(f"- {k}: {why}" for k, why in left.items())]
    return "\n".join(out) + "\n"


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="fmip_model.backtest.season", description=__doc__)
    parser.add_argument("--older", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=Path("reports"))
    parser.add_argument("--jobs", type=int, default=1)
    parser.add_argument("--check", action="store_true", help="only say which seasons can be judged")
    args = parser.parse_args(argv)
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        print("DATABASE_URL is not set", file=sys.stderr)
        return 2

    stored, aliases = read_store(database_url)
    older, hashes = read_older(args.older, {(r.division, r.season) for r in stored})
    rows = sorted([*stored, *older], key=lambda r: (r.match.date, r.division, r.match.home))
    cases, left_out = cases_of(rows, read())
    lost = unexpected(left_out, read())
    if lost:
        print("not judged, though the list of official tables says they are:", file=sys.stderr)
        for key in lost:
            print(f"  {key}: {left_out[key]}", file=sys.stderr)
        return 1
    if args.check:
        print(f"{len(cases)} league seasons can be judged")
        for case in cases:
            if case.found.differing:
                print(f"  {case.key}: another record for {', '.join(case.found.differing)}")
        for key, why in left_out.items():
            print(f"  left out: {key}: {why}")
        return 0

    body = measure(cases, history_of(rows, aliases), jobs=args.jobs, say=True)
    digest = hashlib.sha256()
    for r in rows:
        m = r.match
        digest.update(
            f"{r.division}|{m.date}|{m.home}|{m.away}|{m.home_goals}|{m.away_goals}\n".encode()
        )
    body |= {
        "model_version": PUBLISHED.id,
        "computed_on": date.today().isoformat(),
        "left_out": left_out,
        "awarded": {c.key: list(c.found.differing) for c in cases if c.found.differing},
        "matches_sha256": digest.hexdigest(),
        "files_sha256": hashes,
    }
    folder = args.out / "season-outlook"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "report.json").write_text(json.dumps(body, indent=2) + "\n", encoding="utf-8")
    (folder / "report.md").write_text(render(body), encoding="utf-8")
    print(render(body))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
