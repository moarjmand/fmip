"""A made-up league of two seasons with every source the numbers read (T-2500, D-662).

    python -m tests.practice_world      # writes fixtures/practice-numbers.json

Ten clubs, weekly rounds, a summer longer than the silence between them, two
clubs promoted, cup matches in between, coaches who leave, and gaps in every
source. The raw rows are kept as the database has them, a value a player, so
that one test can put them there and another can add them up by hand.

``practice-numbers.json`` holds the numbers of a few of its matches. It was
written by the code whose numbers equal the reference's on all 47,987 league
matches of production (2026-12-31); it changes only with a family's version.
"""

from __future__ import annotations

import json
import random
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from uuid import UUID

from fmip_model.practice.families import Table, build
from fmip_model.practice.records import (
    PLAYER_METRICS,
    TEAM_METRICS,
    Lineup,
    Match,
    Moves,
    PlayerSums,
    Records,
    TeamFigures,
)

NUMBERS_FILE = Path(__file__).parent / "fixtures" / "practice-numbers.json"
#: The day of the last round, which is still to come.
WHEN = datetime(2026, 3, 14, 15, tzinfo=UTC)
CLUBS, ROUNDS, SUMMER = 10, 18, 24
#: Between two kick-offs of one round.
APART = timedelta(minutes=20)
WEEK = timedelta(days=7)


@dataclass
class World:
    """The rows, as the tables hold them."""

    league: str
    cup: str
    seasons: list[tuple[str, str]] = field(default_factory=list)
    clubs: list[str] = field(default_factory=list)
    matches: list[Match] = field(default_factory=list)
    #: Side, metric, value.
    figures: list[tuple[str, str, float]] = field(default_factory=list)
    #: Side, player, metric, value.
    players: list[tuple[str, str, str, float]] = field(default_factory=list)
    #: Side, player, role.
    sheets: list[tuple[str, str, str]] = field(default_factory=list)
    births: dict[str, date | None] = field(default_factory=dict)
    #: Club, day, whether in or out (or neither), kind.
    moves: list[tuple[str, date, str | None, str]] = field(default_factory=list)

    @property
    def finished(self) -> list[Match]:
        return [m for m in self.matches if m.home_goals is not None]

    @property
    def to_come(self) -> list[Match]:
        return [m for m in self.matches if m.home_goals is None]

    def records(self) -> Records:
        """The same rows added up here, apart from the reader's SQL."""
        figures: defaultdict[str, dict[str, float]] = defaultdict(dict)
        for side, metric, value in self.figures:
            figures[side][metric] = value
        sheets: defaultdict[str, dict[str, list[str]]] = defaultdict(
            lambda: {"starter": [], "bench": []}
        )
        for side, player, role in self.sheets:
            sheets[side][role].append(player)
        people = {player: i for i, player in enumerate(self.births)}
        day = {
            side: datetime.fromtimestamp(m.kickoff, UTC).date()
            for m in self.matches
            for side in (m.home_side, m.away_side)
        }
        lineups = {}
        for side, sheet in sheets.items():
            ages = [
                (day[side] - born).days / 365.25
                for player in sheet["starter"]
                if (born := self.births[player]) is not None
            ]
            lineups[side] = Lineup(
                [people[p] for p in sheet["starter"]],
                [people[p] for p in sheet["bench"]],
                len(ages),
                sum(ages) / len(ages) if ages else None,
            )
        listed: defaultdict[str, tuple[list[int], list[int]]] = defaultdict(lambda: ([], []))
        for club, when, way, kind in self.moves:
            if kind != "loan_return":
                arrivals, departures = listed[club]
                if way is not None:
                    (arrivals if way == "in" else departures).append((when - date(1970, 1, 1)).days)
        return Records(
            self.matches,
            {side: TeamFigures(**own) for side, own in figures.items()},
            self._sums(),
            lineups,
            {club: Moves(sorted(a), sorted(d)) for club, (a, d) in listed.items()},
        )

    def _sums(self) -> dict[str, PlayerSums]:
        rows: defaultdict[str, defaultdict[str, dict[str, float]]] = defaultdict(
            lambda: defaultdict(dict)
        )
        for side, player, metric, value in self.players:
            rows[side][player][metric] = value
        out = {}
        for side, own in rows.items():
            played = [one for one in own.values() if one.get("minutes", 0) > 0]
            rated = [one for one in played if "rating" in one]
            minutes = sum(one["minutes"] for one in rated)
            out[side] = PlayerSums(
                len(played),
                len(rated),
                sum(one["rating"] * one["minutes"] for one in rated) / minutes if minutes else None,
                **{
                    metric: sum(one.get(metric, 0) for one in own.values())
                    for metric in PLAYER_METRICS[2:]
                },
            )
        return out


def soon(now: datetime | None = None) -> tuple[datetime, datetime]:
    """Now, as a command is given it, and when a last round begins that is all still to come.

    The database has its own clock, so the round must be ahead of the real one, and it must be on
    days that are open. The day after opens at 23:30 UTC: shortly before that, a round that would
    end up on both sides of midnight is put after it, and the command is told that it is 23:30.
    """
    now = now or datetime.now(UTC).replace(microsecond=0)
    when = now + timedelta(minutes=30)
    midnight = now.replace(hour=0, minute=0, second=0) + timedelta(days=1)
    opens = midnight - timedelta(minutes=30)
    if now < opens and when + (CLUBS // 2 - 1) * APART >= midnight:
        return opens, midnight + timedelta(minutes=5)
    return now, when


def world(when: datetime = WHEN, seed: int = 7) -> World:
    """The same league every time for the same day, the day being its last round's."""
    rng = random.Random(seed)

    def new() -> str:
        return str(UUID(int=rng.getrandbits(128), version=4))

    made = World(new(), new())
    made.seasons = [(new(), made.league), (new(), made.league), (new(), made.cup)]
    made.clubs = [new() for _ in range(CLUBS + 2)]
    grounds = {club: new() for club in made.clubs}
    squads = {club: [new() for _ in range(22)] for club in made.clubs}
    coaches = {club: new() for club in made.clubs}
    for squad in squads.values():
        for player in squad:
            born = date(1990, 1, 1) + timedelta(days=rng.randrange(5000))
            made.births[player] = born if rng.random() < 0.93 else None
    first = when - (2 * ROUNDS + SUMMER - 1) * WEEK
    for year in (0, 1):
        # Two go down, two come up.
        clubs = made.clubs[2 * year : CLUBS + 2 * year]
        for number in range(ROUNDS):
            kickoff = first + (year * (ROUNDS + SUMMER) + number) * WEEK
            if number in (6, 12):
                coaches[clubs[number % 4]] = new()
            for place, (home, away) in enumerate(_round(clubs, number)):
                at = kickoff + place * APART
                _play(made, rng, new, squads, coaches, grounds, year, at, at >= when, home, away)
            if year and number % 3 == 1:
                home, away = rng.sample(clubs, 2)
                midweek = kickoff + timedelta(days=3, hours=4)
                if midweek < when - timedelta(days=2):
                    _play(made, rng, new, squads, coaches, grounds, 2, midweek, False, home, away)
    for club in made.clubs[1:]:
        for _ in range(rng.randrange(4, 14)):
            listed = when.date() - timedelta(
                days=rng.choice((0, 1, 119, 120, 121, rng.randrange(300)))
            )
            way = rng.choice(("in", "in", "out", "out", None))
            kind = rng.choice(("free", "loan", "transfer", "loan_return"))
            made.moves.append((club, listed, way, kind))
    return made


def _round(clubs: list[str], number: int) -> list[tuple[str, str]]:
    """Everybody meets everybody twice, the second time turned round."""
    turn = number % (CLUBS - 1)
    ring = [clubs[0], *clubs[1 + turn :], *clubs[1 : 1 + turn]]
    pairs = [(ring[i], ring[CLUBS - 1 - i]) for i in range(CLUBS // 2)]
    return pairs if (number + number // (CLUBS - 1)) % 2 == 0 else [(b, a) for a, b in pairs]


def _play(
    made: World,
    rng: random.Random,
    new: Callable[[], str],
    squads: dict[str, list[str]],
    coaches: dict[str, str],
    grounds: dict[str, str],
    season: int,
    kickoff: datetime,
    to_come: bool,
    home: str,
    away: str,
) -> None:
    strength = {club: made.clubs.index(club) for club in (home, away)}
    goals = [
        max(0, round(rng.gauss(1.3 + (strength[a] - strength[b]) * 0.08, 1.1)))
        for a, b in ((home, away), (away, home))
    ]
    halves = [rng.randint(0, g) for g in goals]
    match = Match(
        id=new(),
        kickoff=int(kickoff.timestamp()),
        competition=made.cup if season == 2 else made.league,
        kind="cup" if season == 2 else "league",
        season=made.seasons[season][0],
        home=home,
        away=away,
        home_side=new(),
        away_side=new(),
        home_goals=None if to_come else goals[0],
        away_goals=None if to_come else goals[1],
        home_half=None if to_come or rng.random() < 0.05 else halves[0],
        away_half=None if to_come else halves[1],
        venue=grounds[away] if rng.random() < 0.06 else grounds[home],
        home_formation=None if to_come else rng.choice(("4-3-3", "4-3-3", "4-4-2", None)),
        away_formation=None if to_come else rng.choice(("3-5-2", "4-3-3", "4-3-3")),
        home_coach=None if rng.random() < 0.05 else coaches[home],
        away_coach=coaches[away],
    )
    made.matches.append(match)
    if to_come:
        return
    for side, club in ((match.home_side, home), (match.away_side, away)):
        _sheet(made, rng, side, squads[club], strength[club])


def _sheet(made: World, rng: random.Random, side: str, squad: list[str], strength: int) -> None:
    if rng.random() < 0.95:
        for metric in TEAM_METRICS:
            value = {
                "possession_pct": rng.randint(35, 65),
                "pass_accuracy_pct": rng.randint(65, 90),
                "shots": rng.randint(8, 20) + strength,
                "red_cards": 1,
            }.get(metric, rng.randint(0, 8))
            if rng.random() < (0.08 if metric == "red_cards" else 0.96):
                made.figures.append((side, metric, float(value)))
    eleven = squad[:11]
    for _ in range(rng.randrange(4)):
        eleven[rng.randrange(11)] = squad[11 + rng.randrange(4)]
    eleven = list(dict.fromkeys(eleven))
    eleven += [p for p in squad if p not in eleven][: 11 - len(eleven)]
    bench = rng.sample([p for p in squad if p not in eleven], rng.randint(6, 9))
    if rng.random() < 0.95:
        made.sheets += [(side, player, "starter") for player in eleven]
        if rng.random() < 0.95:
            made.sheets += [(side, player, "bench") for player in bench]
    sent = eleven[:8] if rng.random() < 0.04 else eleven + bench[:3]
    for player in sent:
        minutes = 90 if player in eleven else rng.choice((0, 15, 30))
        made.players.append((side, player, "minutes", float(minutes)))
        if rng.random() < 0.95:
            made.players.append((side, player, "rating", rng.randint(55, 85) / 10))
        for metric in PLAYER_METRICS[2:]:
            duels = metric in ("duels", "duels_won")
            value = rng.randint(4, 8) if metric == "duels" else rng.randint(0, 4)
            if duels or rng.random() < 0.6:
                made.players.append((side, player, metric, float(value)))


def rows_kept(table: Table) -> list[int]:
    """Every fourth match, and those still to come."""
    return [i for i in range(len(table.ids)) if i % 4 == 3 or table.outcomes[i] < 0]


def as_text(table: Table) -> str:
    """A line a match: its place, its league's rates and its numbers."""
    rows = [
        json.dumps(
            {
                "row": i,
                "base": [round(v, 9) for v in table.bases[i].tolist()],
                "numbers": [None if v != v else round(v, 9) for v in table.values[i].tolist()],
            }
        )
        for i in rows_kept(table)
    ]
    comment = "Made-up matches. Written by apps/model/tests/practice_world.py."
    return f'{{"comment": "{comment}", "rows": [\n' + ",\n".join(rows) + "\n]}\n"


if __name__ == "__main__":
    text = as_text(build(world().records()))
    NUMBERS_FILE.write_text(text, encoding="utf-8", newline="\n")
    print(NUMBERS_FILE, len(text))
