"""The rest of a league season, played many times over (T-2428, D-655).

For the lab alone: nothing here is served, stored or shown until D-655's
measurement (T-2429) has passed.
"""

from .rules import CRITERIA, Criterion, SeasonRules
from .simulate import (
    Fixture,
    IncompleteSeasonError,
    Season,
    SeasonOutlook,
    places_within_reach,
    simulate,
    table_on,
)

__all__ = [
    "CRITERIA",
    "Criterion",
    "Fixture",
    "IncompleteSeasonError",
    "Season",
    "SeasonOutlook",
    "SeasonRules",
    "places_within_reach",
    "simulate",
    "table_on",
]
