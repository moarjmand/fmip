"""How a run is judged (T-2498, D-662): its gain, the error of it, and the rising bar.

The API judges the page's runs, in TypeScript and again in the database's own
check; this is the same arithmetic, for the command that proves an edition and
for the tests the two are held to.
"""

from __future__ import annotations

from typing import Literal

import numpy as np
from scipy.stats import t as student

from .families import Floats, Ints

WEEK = 604_800
#: The chance of ever calling luck a gain, over every run there will be.
CHANCE = 0.05
FEWEST_MATCHES = 2500
FEWEST_WEEKS = 40
#: A difference under one point (0.001 of log loss) is none, however sure.
SMALLEST = 0.001

Answer = Literal["better", "worse", "no_difference", "too_few"]


def weeks_of(kickoffs: Ints) -> Ints:
    """The week of each match, Thursday to Wednesday UTC."""
    out: Ints = kickoffs // WEEK
    return out


def spread(gains: Floats, weeks: Ints) -> tuple[float, float]:
    """The mean gain and its error, with a week's matches taken as one block."""
    _, block = np.unique(weeks, return_inverse=True)
    blocks = int(block.max()) + 1
    mean = float(gains.mean())
    off = np.bincount(block, gains, blocks) - np.bincount(block, minlength=blocks) * mean
    return mean, float(np.sqrt((off**2).sum() * blocks / (blocks - 1))) / len(gains)


def bar(run: int, weeks: int) -> float:
    """How many errors the run of this number needs: 0.05/(t(t+1)) adds up to 0.05 for ever."""
    return float(student.isf(CHANCE / (run * (run + 1)), weeks - 1))


def answer(gain: float, error: float, run: int, matches: int, weeks: int) -> Answer:
    if matches < FEWEST_MATCHES or weeks < FEWEST_WEEKS:
        return "too_few"
    height = bar(run, weeks)
    if gain - height * error > 0 and gain >= SMALLEST:
        return "better"
    if gain + height * error < 0 and gain <= -SMALLEST:
        return "worse"
    return "no_difference"
