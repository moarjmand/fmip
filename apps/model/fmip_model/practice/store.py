"""The practice table's two ways to the database (T-2500, D-662).

**Reading** is on a connection that cannot write (``connect_reader``), in one
snapshot, and in slices: the players' figures are 21 million rows, and the job
has 512 MB. An edition reads the sides of every league match; a night's
matches to come read the figures of the last ten league matches of the clubs
that play, and no others.

**Writing** is to ``practice_edition``, ``practice_column`` and
``practice_coming`` alone. Each function leaves the commit to its caller; the
database refuses an edition that is not whole, and a row of a match that has
begun.
"""

from __future__ import annotations

import hashlib
import json
import math
from collections import defaultdict
from collections.abc import Collection, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any, LiteralString

import psycopg
from psycopg import Connection, IsolationLevel

from .edition import (
    Column,
    Edition,
    Fitted,
    content_sha256,
    families_json,
    fit_json,
    flaws,
    scale_from_json,
    sums_from_bytes,
)
from .families import DAY, EVE, FAMILIES, LAST, NUMBERS, Family, Floats, Table
from .records import Lineup, Match, Moves, PlayerSums, Records, TeamFigures

Conn = Connection[tuple[Any, ...]]
#: The chances a price gave, home, draw and away, by match.
Prices = dict[str, tuple[float, float, float]]

#: No statement, no transaction and no wait between two statements lasts longer than these:
#: a run that hangs must not keep an old snapshot, or a lock, from the live site.
TIMEOUTS = {
    "statement_timeout": "120s",
    "transaction_timeout": "15min",
    "idle_in_transaction_session_timeout": "3min",
}
#: Seconds to wait for the database to answer at all.
CONNECT_TIMEOUT = 10
#: The sides are read by the first byte of their id, this many slices of them.
SLICES = 32
#: The first transfer read: four months before the first match of the store.
MOVES_FROM = date(2019, 10, 1)
#: Of two editions made at once the second waits, for its number.
LOCK = "practice-edition"


def connect_reader(url: str) -> Conn:
    """A connection that only reads, all of it from one moment."""
    conn = psycopg.connect(url, connect_timeout=CONNECT_TIMEOUT)
    conn.read_only = True
    conn.isolation_level = IsolationLevel.REPEATABLE_READ
    _hold(conn)
    with conn.cursor() as cur:
        # Every row is read: a plan good for the first few is the wrong one.
        cur.execute("SELECT set_config('cursor_tuple_fraction', '1', false)")
    conn.commit()
    return conn


def connect_writer(url: str) -> Conn:
    conn = psycopg.connect(url, connect_timeout=CONNECT_TIMEOUT)
    _hold(conn)
    return conn


def _hold(conn: Conn) -> None:
    with conn.cursor() as cur:
        for name, limit in TIMEOUTS.items():
            cur.execute("SELECT set_config(%s, %s, false)", (name, limit))
    conn.commit()


# --------------------------------------------------------------------------- reading

_MATCHES: LiteralString = """
    SELECT f.id::text, extract(epoch FROM f.kickoff_at)::bigint, s.competition_id::text, c.kind,
           s.id::text, h.team_id::text, a.team_id::text, h.id::text, a.id::text,
           x.home, x.away, t.home, t.away, f.venue_id::text, h.formation, a.formation,
           h.coach_id::text, a.coach_id::text
      FROM fixture f
      JOIN season s ON s.id = f.season_id
      JOIN competition c ON c.id = s.competition_id
      JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
      JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
"""
_PLAYED: LiteralString = """
      JOIN fixture_score x ON x.fixture_id = f.id AND x.kind = 'full_time'
      LEFT JOIN fixture_score t ON t.fixture_id = f.id AND t.kind = 'half_time'
     WHERE f.status = 'finished' AND f.kickoff_at < %s
     ORDER BY f.kickoff_at, f.id
"""
#: A match to come has no score: the joins stay so that one reader takes both.
_TO_COME: LiteralString = """
      LEFT JOIN fixture_score x ON false
      LEFT JOIN fixture_score t ON false
     WHERE f.status = 'scheduled' AND f.first_live_at IS NULL AND c.kind = 'league'
       AND s.competition_id = ANY(%s::uuid[]) AND f.kickoff_at > %s AND f.kickoff_at < %s
     ORDER BY f.kickoff_at, f.id
"""


def _match(row: Sequence[Any], shared: dict[str, str]) -> Match:
    """One row as a record. Ids that come back in match after match are kept once."""

    def once(value: str | None) -> str | None:
        return None if value is None else shared.setdefault(value, value)

    def own(value: str) -> str:
        return shared.setdefault(value, value)

    return Match(
        id=row[0],
        kickoff=int(row[1]),
        competition=own(row[2]),
        kind=own(row[3]),
        season=own(row[4]),
        home=own(row[5]),
        away=own(row[6]),
        home_side=row[7],
        away_side=row[8],
        home_goals=row[9],
        away_goals=row[10],
        home_half=row[11],
        away_half=row[12],
        venue=once(row[13]),
        home_formation=once(row[14] or None),
        away_formation=once(row[15] or None),
        home_coach=once(row[16]),
        away_coach=once(row[17]),
    )


def _rows(conn: Conn, sql: LiteralString, values: Sequence[object]) -> Iterator[tuple[Any, ...]]:
    """A long answer, a few thousand rows at a time."""
    with conn.cursor(name="practice") as cur:
        cur.itersize = 5000
        cur.execute(sql, values)
        yield from cur


def read_matches(conn: Conn, before: datetime) -> list[Match]:
    """Every finished match that kicked off before a moment, cups and friendlies too."""
    shared: dict[str, str] = {}
    return [_match(row, shared) for row in _rows(conn, _MATCHES + _PLAYED, (before,))]


#: Before midnight UTC, when the next day opens. Its numbers read the matches that began before
#: 21:00 (``EVE``), and one that began just before then ends, extra time and kicks too, by now.
OPENS = 30 * 60


def open_until(now: datetime) -> datetime:
    """The end of the last day a row may be written for."""
    return datetime.fromtimestamp(((int(now.timestamp()) + OPENS) // DAY + 1) * DAY, UTC)


def read_coming(conn: Conn, competitions: Sequence[str], now: datetime) -> list[Match]:
    """The league matches still to begin, of every day that is open (``open_until``)."""
    shared: dict[str, str] = {}
    rows = _rows(conn, _MATCHES + _TO_COME, (list(competitions), now, open_until(now)))
    return [_match(row, shared) for row in rows]


#: Looked for from a little before, and told apart by the eve of each match's own day. One that
#: has no result three days after it began is not waited for any more.
_WAITING: LiteralString = """
    SELECT DISTINCT m.id::text
      FROM (SELECT f.id, date_trunc('day', f.kickoff_at, 'UTC') - make_interval(secs => %s) AS eve
              FROM fixture f WHERE f.id = ANY(%s::uuid[])) m
      JOIN fixture_participant own ON own.fixture_id = m.id
      JOIN fixture_participant other ON other.team_id = own.team_id AND other.fixture_id <> m.id
      JOIN fixture f ON f.id = other.fixture_id
       AND f.kickoff_at >= m.eve - interval '3 days' AND f.kickoff_at < m.eve
     WHERE f.status IN ('scheduled', 'live', 'suspended')
        OR (f.status = 'finished' AND NOT EXISTS (
              SELECT 1 FROM fixture_score x WHERE x.fixture_id = f.id AND x.kind = 'full_time'))
"""


def read_waiting(conn: Conn, coming: Sequence[Match]) -> set[str]:
    """Of these, the matches one of whose clubs has an earlier match without its result.

    A row is never changed, so one written now would lack that result for good.
    """
    return {row[0] for row in _rows(conn, _WAITING, (EVE, [m.id for m in coming]))}


#: Each is asked either a slice of all sides at a time, or a few sides by name.
_SLICE: LiteralString = " BETWEEN %s::uuid AND %s::uuid "
_NAMED: LiteralString = " = ANY(%s::uuid[]) "

_FIGURES_HEAD: LiteralString = """
    SELECT x.participant_id::text,
           max(x.value) FILTER (WHERE metric = 'shots'),
           max(x.value) FILTER (WHERE metric = 'shots_on_target'),
           max(x.value) FILTER (WHERE metric = 'corners'),
           max(x.value) FILTER (WHERE metric = 'offsides'),
           max(x.value) FILTER (WHERE metric = 'possession_pct'),
           max(x.value) FILTER (WHERE metric = 'pass_accuracy_pct'),
           max(x.value) FILTER (WHERE metric = 'yellow_cards'),
           max(x.value) FILTER (WHERE metric = 'red_cards'),
           max(x.value) FILTER (WHERE metric = 'fouls')
      FROM fixture_stat x WHERE x.participant_id"""
_FIGURES_TAIL: LiteralString = """
       AND x.metric IN ('shots', 'shots_on_target', 'corners', 'offsides', 'possession_pct',
                        'pass_accuracy_pct', 'yellow_cards', 'red_cards', 'fouls')
     GROUP BY x.participant_id ORDER BY x.participant_id
"""
#: A player with a row and no value of a counted metric did none of it; one with no
#: minutes did not play, whatever else was sent.
_PLAYERS_HEAD: LiteralString = """
    SELECT p.side::text, count(*) FILTER (WHERE minutes > 0),
           count(rating) FILTER (WHERE minutes > 0),
           round(sum(rating * minutes) FILTER (WHERE minutes > 0 AND rating IS NOT NULL)
                 / nullif(sum(minutes) FILTER (WHERE minutes > 0 AND rating IS NOT NULL), 0), 4),
           sum(key_passes), sum(dribbles_won), sum(duels), sum(duels_won), sum(tackles),
           sum(interceptions)
      FROM (SELECT x.participant_id AS side, x.person_id,
                   max(x.value) FILTER (WHERE metric = 'minutes') AS minutes,
                   max(x.value) FILTER (WHERE metric = 'rating') AS rating,
                   max(x.value) FILTER (WHERE metric = 'key_passes') AS key_passes,
                   max(x.value) FILTER (WHERE metric = 'dribbles_won') AS dribbles_won,
                   max(x.value) FILTER (WHERE metric = 'duels') AS duels,
                   max(x.value) FILTER (WHERE metric = 'duels_won') AS duels_won,
                   max(x.value) FILTER (WHERE metric = 'tackles') AS tackles,
                   max(x.value) FILTER (WHERE metric = 'interceptions') AS interceptions
              FROM fixture_player_stat x WHERE x.participant_id"""
_PLAYERS_TAIL: LiteralString = """
             GROUP BY x.participant_id, x.person_id) p
     GROUP BY p.side ORDER BY p.side
"""
_LINEUPS_HEAD: LiteralString = """
    SELECT x.participant_id::text,
           string_agg(x.person_id::text, ' ' ORDER BY x.person_id)
             FILTER (WHERE x.role = 'starter'),
           string_agg(x.person_id::text, ' ' ORDER BY x.person_id)
             FILTER (WHERE x.role = 'bench'),
           count(pe.date_of_birth) FILTER (WHERE x.role = 'starter'),
           round(avg(((f.kickoff_at AT TIME ZONE 'UTC')::date - pe.date_of_birth) / 365.25)
                 FILTER (WHERE x.role = 'starter'), 3)
      FROM lineup x
      JOIN fixture_participant fp ON fp.id = x.participant_id
      JOIN fixture f ON f.id = fp.fixture_id
      LEFT JOIN person pe ON pe.id = x.person_id
     WHERE x.participant_id"""
_LINEUPS_TAIL: LiteralString = """
     GROUP BY x.participant_id ORDER BY x.participant_id
"""
#: A club with no listing at all was never read, and a loan's end is no transfer.
_MOVES: LiteralString = """
    SELECT subject_team_id::text, transfer_date,
           CASE WHEN to_team_id = subject_team_id THEN 'in'
                WHEN from_team_id = subject_team_id THEN 'out' END,
           count(*)
      FROM transfer_listing
     WHERE subject_team_id IS NOT NULL AND kind <> 'loan_return'
       AND transfer_date >= %s AND transfer_date < %s
       AND (%s::uuid[] IS NULL OR subject_team_id = ANY(%s::uuid[]))
     GROUP BY 1, 2, 3 ORDER BY 1, 2, 3
"""


def _slices() -> list[tuple[str, str]]:
    step = 256 // SLICES
    return [
        (
            f"{i * step:02x}000000-0000-0000-0000-000000000000",
            f"{i * step + step - 1:02x}ffffff-ffff-ffff-ffff-ffffffffffff",
        )
        for i in range(SLICES)
    ]


def _by_side(
    conn: Conn, head: LiteralString, tail: LiteralString, sides: Collection[str], few: bool
) -> Iterator[tuple[Any, ...]]:
    """The rows of these sides: by name when they are few, else every side a slice at a time."""
    if few:
        with conn.cursor() as cur:
            cur.execute(head + _NAMED + tail, (sorted(sides),))
            yield from cur
        return
    for bounds in _slices():
        for row in _rows(conn, head + _SLICE + tail, bounds):
            if row[0] in sides:
                yield row


def _number(value: Any) -> float | None:
    return None if value is None else float(value)


def read_records(
    conn: Conn, matches: Sequence[Match], before: date, coming: Sequence[Match] = ()
) -> Records:
    """The figures and line-ups of these matches, and the transfers dated before a day.

    Given matches to come, only what their numbers ask for: both sides of the
    last ten league matches of each club that plays.
    """
    few = bool(coming)
    if few:
        sides = _sides_of_last(matches, coming)
        clubs: list[str] | None = sorted({club for m in coming for club in (m.home, m.away)})
    else:
        sides = {side for m in matches if m.is_league for side in (m.home_side, m.away_side)}
        clubs = None
    #: A side's id as the match holds it, so that it is kept once.
    own = {side: side for side in sides}
    figures = {
        own[row[0]]: TeamFigures(*map(_number, row[1:]))
        for row in _by_side(conn, _FIGURES_HEAD, _FIGURES_TAIL, sides, few)
    }
    players = {
        own[row[0]]: PlayerSums(
            int(row[1]), int(row[2]), _number(row[3]), *(float(v or 0) for v in row[4:])
        )
        for row in _by_side(conn, _PLAYERS_HEAD, _PLAYERS_TAIL, sides, few)
    }
    #: A line-up asks only who is in both of two, so a player is a number here.
    people: dict[str, int] = {}
    lineups = {
        own[row[0]]: Lineup(
            tuple(people.setdefault(p, len(people)) for p in (row[1] or "").split()),
            tuple(people.setdefault(p, len(people)) for p in (row[2] or "").split()),
            int(row[3]),
            _number(row[4]),
        )
        for row in _by_side(conn, _LINEUPS_HEAD, _LINEUPS_TAIL, sides, few)
    }
    days: defaultdict[str, tuple[list[int], list[int]]] = defaultdict(lambda: ([], []))
    for club, when, way, count in _rows(conn, _MOVES, (MOVES_FROM, before, clubs, clubs)):
        arrivals, departures = days[club]
        if way is not None:
            listed = arrivals if way == "in" else departures
            listed += [(when - date(1970, 1, 1)).days] * int(count)
    moves = {club: Moves(tuple(sorted(a)), tuple(sorted(d))) for club, (a, d) in days.items()}
    return Records([*matches, *coming], figures, players, lineups, moves)


def _sides_of_last(matches: Sequence[Match], coming: Sequence[Match]) -> set[str]:
    closes: dict[str, int] = {}
    for match in coming:
        for club in (match.home, match.away):
            closes[club] = max(closes.get(club, 0), match.kickoff // DAY * DAY - EVE)
    last: defaultdict[str, list[Match]] = defaultdict(list)
    for match in sorted(matches, key=lambda m: (m.kickoff, m.id), reverse=True):
        if not match.is_league:
            continue
        for club in (match.home, match.away):
            if match.kickoff < closes.get(club, 0) and len(last[club]) < LAST:
                last[club].append(match)
    return {side for rows in last.values() for m in rows for side in (m.home_side, m.away_side)}


_PRICES: LiteralString = """
    SELECT h.team_id::text, a.team_id::text, m.match_date, m.odds_home, m.odds_draw, m.odds_away
      FROM training.match m
      JOIN training.team_alias h ON h.division = m.division AND h.training_name = m.home_team
      JOIN training.team_alias a ON a.division = m.division AND a.training_name = m.away_team
     WHERE m.odds_home IS NOT NULL AND m.match_date < %s
     ORDER BY 1, 2, 3, m.division
"""


def read_prices(conn: Conn, matches: Sequence[Match], before: date) -> Prices:
    """The chances a bookmaker's price gave, by match: a line to compare with (D-303).

    The price store names a match by its clubs and its local day, which may be
    the day before or after ours in UTC.
    """
    listed: defaultdict[tuple[str, str], dict[int, tuple[float, float, float]]] = defaultdict(dict)
    for home, away, when, *odds in _rows(conn, _PRICES, (before,)):
        inverse = [1 / float(o) for o in odds]
        day = (when - date(1970, 1, 1)).days
        chances = (inverse[0] / sum(inverse), inverse[1] / sum(inverse), inverse[2] / sum(inverse))
        listed[(home, away)].setdefault(day, chances)
    out: Prices = {}
    for match in matches:
        if not match.is_league:
            continue
        days = listed.get((match.home, match.away), {})
        for near in (0, -1, 1):
            if (found := days.get(match.kickoff // DAY + near)) is not None:
                out[match.id] = found
                break
    return out


def records_sha256(records: Records, prices: Prices) -> str:
    """The hash of everything an edition was made from, whatever order it was read in."""
    out = hashlib.sha256()

    def lines(name: str, rows: Iterable[object]) -> None:
        out.update(f"{name}\n".encode())
        for row in rows:
            out.update(f"{row!r}\n".encode())

    lines("matches", sorted(records.matches, key=lambda m: (m.kickoff, m.id)))
    lines("figures", sorted(records.figures.items(), key=lambda one: one[0]))
    lines("players", sorted(records.players.items(), key=lambda one: one[0]))
    lines("lineups", sorted(records.lineups.items(), key=lambda one: one[0]))
    lines("moves", sorted(records.moves.items(), key=lambda one: one[0]))
    lines("prices", sorted(prices.items()))
    return out.hexdigest()


# --------------------------------------------------------------------------- an edition


def edition_holding(conn: Conn, content: str) -> int | None:
    """The edition that holds just this, if one does: none is taken back, so none is made twice.

    Asked behind the lock an edition is written under, which is held to the commit: of two that
    make the same one at the same moment, the second finds the first's.
    """
    conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (LOCK,))
    row = conn.execute(
        "SELECT number FROM practice_edition WHERE content_sha256 = %s ORDER BY number LIMIT 1",
        (content,),
    ).fetchone()
    return None if row is None else int(row[0])


def write_edition(conn: Conn, edition: Edition, by: str, reason: str) -> int:
    """Store an edition and its columns; its number. Nothing of it is there until the commit.

    It can never be taken back, so one with a number that is none is refused here.
    """
    if found := flaws(edition):
        raise ValueError(f"this edition is not sound: {'; '.join(found)}")
    with conn.cursor() as cur:
        cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (LOCK,))
        cur.execute(
            """
            INSERT INTO practice_edition (
              number, recipe, families, competitions, periods, fit, sums, first_day, last_day,
              learned_to, matches, records_sha256, content_sha256, built_by, reason
            ) SELECT coalesce(max(number), 0) + 1, %s, %s::jsonb, %s::uuid[], %s::text[], %s::jsonb,
                     %s, %s, %s, %s, %s, %s, %s, %s, %s
                FROM practice_edition
            RETURNING id, number
            """,
            (
                edition.recipe,
                json.dumps(families_json(edition)),
                list(edition.competitions),
                list(edition.periods),
                json.dumps(fit_json(edition), allow_nan=False),
                edition.sums_bytes,
                edition.first_day,
                edition.last_day,
                edition.coming.learned_to,
                edition.matches,
                edition.records_sha256,
                content_sha256(edition),
                by,
                reason,
            ),
        )
        row = cur.fetchone()
        assert row is not None
        edition_id, number = row
        for column in edition.columns:
            cur.execute(
                "INSERT INTO practice_column (edition_id, name, width, bytes)"
                " VALUES (%s, %s, %s, %s)",
                (edition_id, column.name, column.width, column.bytes),
            )
    return int(number)


@dataclass(frozen=True, slots=True)
class Stored:
    """A stored edition's own account of itself, and the edition read back."""

    id: str
    number: int
    content_sha256: str
    edition: Edition

    @property
    def flaws(self) -> list[str]:
        """Why it must not be used: other bytes than were written, or numbers that are none."""
        whole = content_sha256(self.edition)
        if whole != self.content_sha256:
            return [f"it is not what was written: {whole}"]
        return flaws(self.edition)


def read_edition(conn: Conn, number: int) -> Stored | None:
    """An edition as it is stored."""
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT id::text, number, recipe, families, competitions::text[], fit, sums, first_day,
                   last_day, matches, records_sha256, content_sha256
              FROM practice_edition WHERE number = %s
            """,
            (number,),
        )
        row = cur.fetchone()
        if row is None:
            return None
        cur.execute(
            "SELECT name, width, bytes FROM practice_column WHERE edition_id = %s ORDER BY name",
            (row[0],),
        )
        stored = tuple(Column(name, width, bytes(data)) for name, width, data in cur)
    families = tuple(_family(one) for one in row[3])
    fits = row[5]["fits"]
    sums = sums_from_bytes(bytes(row[6]), sum(len(f.numbers) for f in families))
    edition = Edition(
        recipe=row[2],
        families=families,
        covered=tuple(float(one["covered"]) for one in row[3]),
        competitions=tuple(row[4]),
        fits=tuple(
            Fitted(
                one["name"],
                date.fromisoformat(one["learned_to"]),
                int(one["matches"]),
                scale_from_json(one),
                own,
            )
            for one, own in zip(fits, sums, strict=True)
        ),
        columns=stored,
        first_day=row[7],
        last_day=row[8],
        matches=int(row[9]),
        records_sha256=row[10],
    )
    return Stored(row[0], int(row[1]), row[11], edition)


def _family(stored: Mapping[str, Any]) -> Family:
    """The family as the code has it: an edition is read by the definition it was made with."""
    for family in FAMILIES:
        if family.key == stored["key"] and family.version == stored["version"]:
            return family
    raise ValueError(f"this code has no family {stored['key']}@{stored['version']}")


def editions_to_serve(conn: Conn) -> list[int]:
    """The newest edition, and every one a running setting was made on."""
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT max(number) FROM practice_edition HAVING max(number) IS NOT NULL
            UNION
            SELECT e.number FROM practice_setting s
              JOIN practice_run r ON r.id = s.run_id
              JOIN practice_edition e ON e.id = r.edition_id
             WHERE s.ended_at IS NULL
            ORDER BY 1
            """
        )
        return [int(row[0]) for row in cur]


# --------------------------------------------------------------------------- matches to come


@dataclass(frozen=True, slots=True)
class Written:
    written: int
    #: There already, from an earlier run of the same day.
    kept: int
    #: Begun, or moved to another day, since they were read.
    passed: int


def _own_numbers(edition: Edition, table: Table) -> Floats:
    """The table's numbers of the edition's own families, in its order.

    The code may have learned another family since the edition was made: its
    settings go on without it.
    """
    place = {number: i for i, number in enumerate(NUMBERS)}
    return table.values[:, [place[(f.key, n)] for f in edition.families for n in f.numbers]]


def write_coming(conn: Conn, stored: Stored, table: Table) -> Written:
    """A row for each match to come, each on its own: one that is refused stops no other."""
    numbers_now = _own_numbers(stored.edition, table)
    scaled = stored.edition.coming.scale.apply(numbers_now, unknown=math.nan)
    written = kept = passed = 0
    for i, match in enumerate(table.ids):
        home, draw, away = table.bases[i]
        numbers = [None if math.isnan(v) else float(v) for v in scaled[i]]
        try:
            with conn.transaction(), conn.cursor() as cur:
                # The day, the kick-off and the sides are stamped from the match as it is now;
                # what is sent for them is of the right type and no more.
                cur.execute(
                    """
                    INSERT INTO practice_coming (edition_id, fixture_id, match_day, kickoff_at,
                      home_team_id, away_team_id, base_home, base_away, numbers)
                    VALUES (%s, %s, '1970-01-01', now(), %s, %s, %s, %s, %s::jsonb)
                    ON CONFLICT (edition_id, fixture_id, match_day) DO NOTHING
                    """,
                    (
                        stored.id,
                        match,
                        match,
                        match,
                        float(home - draw),
                        float(away - draw),
                        json.dumps(numbers, allow_nan=False),
                    ),
                )
                if cur.rowcount:
                    written += 1
                else:
                    kept += 1
        except psycopg.Error as error:
            # PL001: it has begun. The eve: it was moved to a later day.
            constraint = error.diag.constraint_name
            if error.sqlstate != "PL001" and constraint != "practice_coming_eve":
                raise
            passed += 1
    return Written(written, kept, passed)
