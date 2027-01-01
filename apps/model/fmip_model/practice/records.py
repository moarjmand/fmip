"""What the practice table is made from (T-2498, D-662), as plain records.

No database here: ``store`` (T-2500) fills these, and the tests write them by
hand. Every identity is the site's own (rule 1); a player is an integer given
by the reader, since the table only asks whether two line-ups share one.

A figure the source did not send is ``None``, never 0. There are two
exceptions, measured in the decision: ``families`` reads a side's red cards as
none when its yellow cards are there, and ``store`` takes a player who has a
row but no value of a counted metric to have done none of it.

The figures read are named here and nowhere else. Expected goals is not among
them until the half-year D-334 set aside for it has been judged, and no
bookmaker's price is (D-303).
"""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field

#: The nine metrics read from ``fixture_stat``.
TEAM_METRICS = (
    "shots",
    "shots_on_target",
    "corners",
    "offsides",
    "possession_pct",
    "pass_accuracy_pct",
    "yellow_cards",
    "red_cards",
    "fouls",
)
#: The eight metrics read from ``fixture_player_stat``.
PLAYER_METRICS = (
    "minutes",
    "rating",
    "key_passes",
    "dribbles_won",
    "duels",
    "duels_won",
    "tackles",
    "interceptions",
)

LEAGUE = "league"


@dataclass(frozen=True, slots=True)
class Match:
    """One finished match, or one to come: then its goals are ``None``."""

    id: str
    #: Kick-off, in seconds since 1970 UTC.
    kickoff: int
    competition: str
    #: ``competition.kind``; only a ``league`` match is learned from and scored.
    kind: str
    season: str
    home: str
    away: str
    #: The two ``fixture_participant`` rows, which figures and line-ups hang on.
    home_side: str
    away_side: str
    home_goals: int | None = None
    away_goals: int | None = None
    home_half: int | None = None
    away_half: int | None = None
    venue: str | None = None
    home_formation: str | None = None
    away_formation: str | None = None
    home_coach: str | None = None
    away_coach: str | None = None

    @property
    def is_league(self) -> bool:
        return self.kind == LEAGUE


@dataclass(frozen=True, slots=True)
class TeamFigures:
    """One side's ``fixture_stat`` values, named as the metrics are."""

    shots: float | None = None
    shots_on_target: float | None = None
    corners: float | None = None
    offsides: float | None = None
    possession_pct: float | None = None
    pass_accuracy_pct: float | None = None
    yellow_cards: float | None = None
    red_cards: float | None = None
    fouls: float | None = None


@dataclass(frozen=True, slots=True)
class PlayerSums:
    """One side's ``fixture_player_stat`` values, summed over its players."""

    #: Players with minutes, and how many of them have a rating too.
    players: int
    rated: int
    #: The ratings weighed by minutes.
    rating: float | None
    key_passes: float = 0.0
    dribbles_won: float = 0.0
    duels: float = 0.0
    duels_won: float = 0.0
    tackles: float = 0.0
    interceptions: float = 0.0


@dataclass(frozen=True, slots=True)
class Lineup:
    """One side's sheet for one match."""

    starters: Collection[int]
    bench: Collection[int]
    #: Starters whose birthday is known, and their mean age in years that day.
    birthdays: int = 0
    age: float | None = None


@dataclass(frozen=True, slots=True)
class Moves:
    """A club's arrivals and departures, one day number (since 1970) a player, oldest first."""

    arrivals: Sequence[int] = ()
    departures: Sequence[int] = ()


@dataclass(frozen=True, slots=True)
class Records:
    """Everything the numbers are worked out from. A club absent from ``moves`` was never read."""

    matches: Sequence[Match]
    figures: Mapping[str, TeamFigures] = field(default_factory=dict)
    players: Mapping[str, PlayerSums] = field(default_factory=dict)
    lineups: Mapping[str, Lineup] = field(default_factory=dict)
    moves: Mapping[str, Moves] = field(default_factory=dict)
