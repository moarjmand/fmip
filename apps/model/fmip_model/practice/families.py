"""The kinds of data of the practice page and their numbers (T-2498, D-662).

Twenty-three families, thirty-five numbers. Every number of a match is worked
out from what was known on its eve, by the rules all of them keep:

1. An earlier match counts only if it kicked off before 21:00 UTC on the day
   before, so it was over before the day began. "Earlier days" alone is not
   enough: one league match in twelve kicks off from 21:00 on.
2. "The last n" are the side's last finished **league** matches, in any league
   and across seasons, none older than 400 days. Rest, load, coach and head to
   head read every stored competition.
3. Home minus away, unless a number says otherwise.
4. Unknown is ``nan``, never 0: a side short of the fewest matches a number
   asks for leaves it unknown, and the fit lets an unknown number say nothing.

The definitions are the decision's; a change to one is a new version of its
family and a new edition, never an edit of a stored one (rule 5).
"""

from __future__ import annotations

import math
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict, deque
from collections.abc import Callable, Collection, Iterable, Sequence
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from .records import Lineup, Match, Moves, PlayerSums, Records, TeamFigures

Floats = NDArray[np.float64]
Ints = NDArray[np.int64]


@dataclass(frozen=True, slots=True)
class Family:
    """One dial of the page: its numbers are fitted together and move together."""

    key: str
    #: Raised when a definition below changes; an edition names the version it has.
    version: int
    numbers: tuple[str, ...]


#: In the page's order: what each added beside team strength, measured once.
FAMILIES: tuple[Family, ...] = (
    Family("strength", 1, ("elo",)),
    Family("shots", 1, ("on_target", "off_target")),
    Family("chances", 1, ("key_passes", "dribbles")),
    Family("corners", 1, ("corners", "offsides")),
    Family("possession", 1, ("share", "pass_accuracy")),
    Family("ratings", 1, ("rating",)),
    Family("table", 1, ("points_per_match",)),
    Family("venue", 1, ("record", "other_ground")),
    Family("goals", 1, ("difference",)),
    Family("regulars", 1, ("out", "sent_off")),
    Family("halftime", 1, ("difference",)),
    Family("duels", 1, ("won_share", "ball_won")),
    Family("tempo", 1, ("total_goals",)),
    Family("transfers", 1, ("arrivals", "departures")),
    Family("cards", 1, ("yellow", "red", "fouls")),
    Family("h2h", 1, ("difference",)),
    Family("form", 1, ("points",)),
    Family("age", 1, ("starters",)),
    Family("promoted", 1, ("new",)),
    Family("stability", 1, ("starters_changed", "system_changed")),
    Family("coach", 1, ("new",)),
    Family("rest", 1, ("days",)),
    Family("load", 1, ("last_14_days", "last_30_days")),
)
STRENGTH = FAMILIES[0].key
#: Every number as (family, name), in the order of the table's columns.
NUMBERS: tuple[tuple[str, str], ...] = tuple((f.key, n) for f in FAMILIES for n in f.numbers)

DAY = 86_400
#: A day's numbers are closed three hours before it begins.
EVE = 3 * 3600
#: A match older than this is no longer "recent".
RECENT = 400 * DAY
#: After a longer silence the last match says nothing of today.
SILENCE = 60 * DAY
LAST = 10
FEWEST = 3

ELO_START = 1500.0
ELO_HOME = 65.0
ELO_STEP = 18.0
#: Ten made-up matches stand before a league's own in its usual rates.
RATES_START = (4.5, 2.7, 2.8)
#: Fewer players than this with minutes, a rating or a birthday is a sheet half sent.
WHOLE_SIDE = 9
ELEVEN = 11

HOME_WIN, DRAW, AWAY_WIN, TO_COME = 0, 1, 2, -1


@dataclass(frozen=True, slots=True)
class Table:
    """One row a league match, oldest first."""

    ids: tuple[str, ...]
    #: Matches by ``NUMBERS``; ``nan`` where nothing is known.
    values: Floats
    #: 0 home win, 1 draw, 2 away win, -1 not played.
    outcomes: Ints
    #: The logs of the league's usual rates before the match.
    bases: Floats
    kickoffs: Ints
    competitions: tuple[str, ...]


@dataclass(slots=True)
class _Side:
    """What one league match left behind for one side."""

    kickoff: int
    points: float
    difference: float
    total: float
    half: float | None
    on_target: float | None
    off_target: float | None
    corners: float | None
    offsides: float | None
    share: float | None
    pass_accuracy: float | None
    yellow: float | None
    red: float | None
    fouls: float | None
    rating: float | None
    key_passes: float | None
    dribbles: float | None
    won_share: float | None
    ball_won: float | None
    formation: str | None
    starters: frozenset[int] | None
    #: The starters and the bench, when both were sent.
    sheet: frozenset[int] | None
    age: float | None


@dataclass(slots=True)
class _Coach:
    who: str
    matches: int
    kickoff: int
    #: Whether he was seen to take over from another.
    followed: bool


def _less(x: float | None, y: float | None) -> float:
    """A number of the table: the home side's less the away side's, ``nan`` if either is unknown."""
    return math.nan if x is None or y is None else x - y


def _gap(x: float | None, y: float | None) -> float | None:
    """The same for what is still to be averaged, where unknown is ``None``."""
    return None if x is None or y is None else x - y


def _side(
    match: Match,
    goals: tuple[int, int],
    halves: tuple[int | None, int | None],
    figures: tuple[TeamFigures | None, TeamFigures | None],
    players: tuple[PlayerSums | None, PlayerSums | None],
    lineup: Lineup | None,
    formation: str | None,
) -> _Side:
    """One side's view of a match: each pair is its own, then its opponent's."""
    own, other = (f or TeamFigures() for f in figures)
    difference = goals[0] - goals[1]
    off = [_gap(f.shots, f.shots_on_target) for f in (own, other)]
    red = own.red_cards
    if red is None and own.yellow_cards is not None:
        red = 0.0
    mine, theirs = players
    eleven = frozenset(lineup.starters) if lineup is not None else frozenset()
    whole = len(eleven) == ELEVEN
    side = _Side(
        kickoff=match.kickoff,
        points=3.0 if difference > 0 else 1.0 if difference == 0 else 0.0,
        difference=difference,
        total=sum(goals),
        half=_gap(halves[0], halves[1]),
        on_target=_gap(own.shots_on_target, other.shots_on_target),
        off_target=_gap(off[0], off[1]),
        corners=_gap(own.corners, other.corners),
        offsides=_gap(own.offsides, other.offsides),
        share=own.possession_pct,
        pass_accuracy=own.pass_accuracy_pct,
        yellow=own.yellow_cards,
        red=red,
        fouls=own.fouls,
        rating=mine.rating if mine is not None and mine.rated >= WHOLE_SIDE else None,
        key_passes=None,
        dribbles=None,
        won_share=None,
        ball_won=None,
        formation=formation or None,
        starters=eleven if whole else None,
        sheet=eleven.union(lineup.bench) if lineup is not None and whole and lineup.bench else None,
        age=lineup.age if lineup is not None and lineup.birthdays >= WHOLE_SIDE else None,
    )
    if (
        mine is not None
        and theirs is not None
        and mine.players >= WHOLE_SIDE
        and theirs.players >= WHOLE_SIDE
    ):
        side.key_passes = mine.key_passes - theirs.key_passes
        side.dribbles = mine.dribbles_won - theirs.dribbles_won
        side.ball_won = mine.tackles + mine.interceptions
        # A rate of a handful of duels is no rate.
        side.won_share = mine.duels_won / mine.duels if mine.duels >= 20 else None
    return side


def _recent(rows: Iterable[_Side], now: int) -> list[_Side]:
    return [row for row in rows if now - row.kickoff <= RECENT]


def _mean(values: Iterable[float | None], fewest: int) -> float | None:
    known = [v for v in values if v is not None]
    return sum(known) / len(known) if len(known) >= fewest else None


def _neighbours(rows: Sequence[_Side]) -> list[tuple[_Side, _Side]]:
    """Each match with the next one, unless a winter or a summer lies between."""
    pairs = zip(rows, rows[1:], strict=False)
    return [(x, y) for x, y in pairs if y.kickoff - x.kickoff <= SILENCE]


def _regulars_out(rows: Sequence[_Side], now: int) -> float | None:
    """The share of the regulars' starts of men neither on the pitch nor the bench last time."""
    if not rows or now - rows[-1].kickoff > SILENCE or rows[-1].sheet is None:
        return None
    sides = [row.starters for row in rows if row.starters is not None]
    if len(sides) < 5:
        return None
    starts = Counter(player for side in sides for player in side)
    regulars = {player: n for player, n in starts.items() if 2 * n >= len(sides)}
    if not regulars:
        return None
    out = sum(n for player, n in regulars.items() if player not in rows[-1].sheet)
    return out / sum(regulars.values())


def _starters_changed(rows: Sequence[_Side]) -> float | None:
    return _mean(
        (
            None
            if x.starters is None or y.starters is None
            else ELEVEN - len(x.starters & y.starters)
            for x, y in _neighbours(rows)
        ),
        FEWEST,
    )


def _system_changed(rows: Sequence[_Side]) -> float | None:
    return _mean(
        (
            None
            if x.formation is None or y.formation is None
            else float(x.formation != y.formation)
            for x, y in _neighbours(rows)
        ),
        FEWEST,
    )


def _new_coach(coach: _Coach | None, now: int) -> float | None:
    """1 for one who has just come, halved every third match, and 0 from the tenth."""
    if coach is None or now - coach.kickoff > SILENCE:
        return None
    if coach.matches >= LAST:
        return 0.0
    # The first coach stored of a club may be new or old: nobody saw him come.
    return 0.5 ** (coach.matches / 3) if coach.followed else None


def _listed(moves: Moves | None, way: Callable[[Moves], Sequence[int]], day: int) -> float | None:
    if moves is None:
        return None
    days = way(moves)
    return math.log1p(bisect_right(days, day - 1) - bisect_left(days, day - 120))


class _Book:
    """What is known so far, match by match."""

    def __init__(self, records: Records) -> None:
        self.records = records
        self.elo: defaultdict[str, float] = defaultdict(lambda: ELO_START)
        self.league: defaultdict[str, deque[_Side]] = defaultdict(lambda: deque(maxlen=LAST))
        #: (kick-off, goal difference, ground) of a side's home and away league matches.
        self.at_home: defaultdict[str, deque[tuple[int, int, str | None]]] = defaultdict(
            lambda: deque(maxlen=LAST)
        )
        self.away: defaultdict[str, deque[tuple[int, int, str | None]]] = defaultdict(
            lambda: deque(maxlen=LAST)
        )
        self.played: defaultdict[str, deque[int]] = defaultdict(lambda: deque(maxlen=40))
        self.met: defaultdict[tuple[str, str], deque[tuple[str, int]]] = defaultdict(
            lambda: deque(maxlen=6)
        )
        self.coaches: dict[str, _Coach] = {}
        #: Points and matches of a side in a season.
        self.points: defaultdict[tuple[str, str], list[float]] = defaultdict(lambda: [0.0, 0.0])
        self.rates: defaultdict[str, list[float]] = defaultdict(lambda: list(RATES_START))
        self.totals: defaultdict[str, deque[tuple[int, int]]] = defaultdict(deque)
        self.total: defaultdict[str, int] = defaultdict(int)
        self.members: defaultdict[str, set[str]] = defaultdict(set)
        self.season_before: dict[str, str | None] = {}

    def seasons(self, matches: Sequence[Match]) -> None:
        """Who is in a season and which came before it: the fixture list says so beforehand."""
        latest: dict[str, str] = {}
        for match in matches:
            if not match.is_league:
                continue
            if match.season not in self.season_before:
                self.season_before[match.season] = latest.get(match.competition)
                latest[match.competition] = match.season
            self.members[match.season] |= {match.home, match.away}

    def learn(self, match: Match) -> None:
        if match.home_goals is None or match.away_goals is None:
            return
        home, away = match.home, match.away
        difference = match.home_goals - match.away_goals
        for club in (home, away):
            self.played[club].append(match.kickoff)
        self.met[_pair(home, away)].append((home, difference))
        for club, who in ((home, match.home_coach), (away, match.away_coach)):
            if who:
                seen = self.coaches.get(club)
                if seen is not None and seen.who == who:
                    seen.matches += 1
                    seen.kickoff = match.kickoff
                else:
                    self.coaches[club] = _Coach(who, 1, match.kickoff, seen is not None)
        if match.is_league:
            self._learn_league(match, match.home_goals, match.away_goals)

    def _learn_league(self, match: Match, scored: int, let_in: int) -> None:
        home, away, league = match.home, match.away, match.competition
        difference = scored - let_in
        expected = 1 / (1 + 10 ** (-(self.elo[home] + ELO_HOME - self.elo[away]) / 400))
        result = 1.0 if difference > 0 else 0.5 if difference == 0 else 0.0
        move = ELO_STEP * math.sqrt(1 + abs(difference)) * (result - expected)
        self.elo[home] += move
        self.elo[away] -= move
        figures = tuple(self.records.figures.get(s) for s in (match.home_side, match.away_side))
        players = tuple(self.records.players.get(s) for s in (match.home_side, match.away_side))
        sides = (
            _side(
                match,
                (scored, let_in),
                (match.home_half, match.away_half),
                (figures[0], figures[1]),
                (players[0], players[1]),
                self.records.lineups.get(match.home_side),
                match.home_formation,
            ),
            _side(
                match,
                (let_in, scored),
                (match.away_half, match.home_half),
                (figures[1], figures[0]),
                (players[1], players[0]),
                self.records.lineups.get(match.away_side),
                match.away_formation,
            ),
        )
        for club, side in zip((home, away), sides, strict=True):
            self.league[club].append(side)
            tally = self.points[(match.season, club)]
            tally[0] += side.points
            tally[1] += 1
        self.at_home[home].append((match.kickoff, difference, match.venue))
        self.away[away].append((match.kickoff, -difference, match.venue))
        self.rates[league][_outcome(difference)] += 1
        self.totals[league].append((match.kickoff, scored + let_in))
        self.total[league] += scored + let_in

    def look(self, match: Match) -> list[float]:
        """The numbers of a match, in the order of ``NUMBERS``."""
        day = match.kickoff // DAY * DAY
        home = _recent(self.league[match.home], day)
        away = _recent(self.league[match.away], day)

        def last(
            value: Callable[[_Side], float | None], n: int = LAST, fewest: int = FEWEST
        ) -> float:
            return _less(_mean(map(value, home[-n:]), fewest), _mean(map(value, away[-n:]), fewest))

        def sent_off(rows: Sequence[_Side]) -> float | None:
            return rows[-1].red if rows and day - rows[-1].kickoff <= SILENCE else None

        record, other_ground = self._ground(match, day)
        rest, in_14, in_30 = self._calendar(match)
        moves = [self.records.moves.get(club) for club in (match.home, match.away)]
        values: dict[str, tuple[float, ...]] = {
            "strength": (self.elo[match.home] - self.elo[match.away],),
            "shots": (last(lambda r: r.on_target), last(lambda r: r.off_target)),
            "chances": (last(lambda r: r.key_passes), last(lambda r: r.dribbles)),
            "corners": (last(lambda r: r.corners), last(lambda r: r.offsides)),
            "possession": (last(lambda r: r.share), last(lambda r: r.pass_accuracy)),
            "ratings": (last(lambda r: r.rating),),
            "table": (self._table(match),),
            "venue": (record, other_ground),
            "goals": (last(lambda r: r.difference),),
            "regulars": (
                _less(_regulars_out(home, day), _regulars_out(away, day)),
                _less(sent_off(home), sent_off(away)),
            ),
            "halftime": (last(lambda r: r.half),),
            "duels": (last(lambda r: r.won_share), last(lambda r: r.ball_won)),
            "tempo": (self._tempo(match, day, home, away),),
            "transfers": (
                _less(*(_listed(m, lambda m: m.arrivals, day // DAY) for m in moves)),
                _less(*(_listed(m, lambda m: m.departures, day // DAY) for m in moves)),
            ),
            "cards": (
                last(lambda r: r.yellow),
                last(lambda r: r.red),
                last(lambda r: r.fouls),
            ),
            "h2h": (self._met(match),),
            "form": (last(lambda r: r.points, 5, 5),),
            "age": (last(lambda r: r.age, 5),),
            "promoted": (self._promoted(match),),
            "stability": (
                _less(_starters_changed(home[-6:]), _starters_changed(away[-6:])),
                _less(_system_changed(home[-6:]), _system_changed(away[-6:])),
            ),
            "coach": (
                _less(
                    _new_coach(self.coaches.get(match.home), day),
                    _new_coach(self.coaches.get(match.away), day),
                ),
            ),
            "rest": (rest,),
            "load": (in_14, in_30),
        }
        return [v for family in FAMILIES for v in values[family.key]]

    def base(self, league: str) -> list[float]:
        rates = self.rates[league]
        return [math.log(rate / sum(rates)) for rate in rates]

    def _table(self, match: Match) -> float:
        own = self.points[(match.season, match.home)]
        other = self.points[(match.season, match.away)]
        if own[1] < 5 or other[1] < 5:
            return math.nan
        return own[0] / own[1] - other[0] / other[1]

    def _ground(self, match: Match, day: int) -> tuple[float, float]:
        """The two records where they play today, and whether the ground is another (1 or 0)."""
        home = [row for row in self.at_home[match.home] if day - row[0] <= RECENT]
        away = [row for row in self.away[match.away] if day - row[0] <= RECENT]
        record = _less(
            _mean((row[1] for row in home), FEWEST), _mean((row[1] for row in away), FEWEST)
        )
        known = [row[2] for row in home if row[2]]
        if not match.venue or len(known) < 5:
            return record, math.nan
        usual, times = Counter(known).most_common(1)[0]
        if times < 0.6 * len(known):
            return record, math.nan
        return record, float(match.venue != usual)

    def _tempo(self, match: Match, day: int, home: Sequence[_Side], away: Sequence[_Side]) -> float:
        """The two sides' goals a match beside the league's in a year: a sum, not a difference."""
        league, totals = match.competition, self.totals[match.competition]
        while totals and day - totals[0][0] > 365 * DAY:
            self.total[league] -= totals.popleft()[1]
        own, other = (_mean((row.total for row in rows), FEWEST) for rows in (home, away))
        if own is None or other is None or len(totals) < 50:
            return math.nan
        return (own + other) / 2 - self.total[league] / len(totals)

    def _met(self, match: Match) -> float:
        """Goal differences of their last six meetings, from today's home side's eyes."""
        met = self.met[_pair(match.home, match.away)]
        if not met:
            return math.nan
        seen = sum(gap if home == match.home else -gap for home, gap in met)
        return seen / (len(met) + 3)

    def _calendar(self, match: Match) -> tuple[float, float, float]:
        """Days of rest (ten at most), and matches in 14 and in 30 days."""
        now, home, away = match.kickoff, self.played[match.home], self.played[match.away]
        if not home or not away or now - home[-1] >= SILENCE or now - away[-1] >= SILENCE:
            return math.nan, math.nan, math.nan

        def within(days: int) -> float:
            return float(
                sum(now - t <= days * DAY for t in home) - sum(now - t <= days * DAY for t in away)
            )

        rest = min((now - home[-1]) / DAY, 10) - min((now - away[-1]) / DAY, 10)
        return rest, within(14), within(30)

    def _promoted(self, match: Match) -> float:
        before = self.season_before[match.season]
        if before is None:
            return math.nan
        there = self.members[before]
        return float((match.home not in there) - (match.away not in there))


def _pair(x: str, y: str) -> tuple[str, str]:
    return (x, y) if x < y else (y, x)


def _outcome(difference: int) -> int:
    return HOME_WIN if difference > 0 else DRAW if difference == 0 else AWAY_WIN


def build(records: Records, wanted: Collection[str] | None = None) -> Table:
    """The numbers of every league match, or of the ``wanted`` ones, each as of its eve.

    The same function makes the table of the past and the rows of matches to
    come, so a match reads the same numbers either way.
    """
    matches = sorted(records.matches, key=lambda m: (m.kickoff, m.id))
    book = _Book(records)
    book.seasons(matches)
    rows = [m for m in matches if m.is_league and (wanted is None or m.id in wanted)]
    values = np.empty((len(rows), len(NUMBERS)))
    bases = np.empty((len(rows), 3))
    learned = 0
    for i, match in enumerate(rows):
        closes = match.kickoff // DAY * DAY - EVE
        while matches[learned].kickoff < closes:
            book.learn(matches[learned])
            learned += 1
        values[i] = book.look(match)
        bases[i] = book.base(match.competition)
    return Table(
        ids=tuple(m.id for m in rows),
        values=values,
        outcomes=np.array([_played(m) for m in rows], dtype=np.int64),
        bases=bases,
        kickoffs=np.array([m.kickoff for m in rows], dtype=np.int64),
        competitions=tuple(m.competition for m in rows),
    )


def _played(match: Match) -> int:
    if match.home_goals is None or match.away_goals is None:
        return TO_COME
    return _outcome(match.home_goals - match.away_goals)
