# The chances of the title and of relegation, measured once (T-2429, D-655)

Model `dixon-coles-elo@0.7.0`, 2026-12-29. The mark was fixed in D-655 before this run. Lower log loss is better.

- **Drift:** 0.06 a week, learned from 26 league seasons.
- **1. Distance:** met. 21164 matches more than eight weeks ahead; log loss against the league's own shares -0.07339 (95%: -0.078603 to -0.068578).

## Title: not passed

117 league seasons. Log loss: model 0.65648, past seasons 0.84187, this season's table 0.75535.

- **2. Better:** met. Against past seasons -0.1854 (95%: -0.28495 to -0.08638); against the table alone -0.09888.
- **3. Honest:** NOT met. Slope 1.173 (95%: 1.002 to 1.433); given 95% or more, 65 of 66 did it; given 5% or less, 3 of 5643.
- **4. Broad:** met.
- For information: on the 76 league seasons before 2020/21, which no constant of the model was chosen on, against past seasons -0.21469 (95%: -0.3495 to -0.08596) and against the table alone -0.1682.

| League | Seasons | Model against past seasons |
|---|---|---|
| D1 | 12 | -0.27215 |
| E0 | 12 | -0.11372 |
| F1 | 11 | -0.13373 |
| G1 | 6 | -0.14508 |
| I1 | 12 | -0.22853 |
| N1 | 11 | -0.31824 |
| P1 | 12 | -0.33085 |
| SP1 | 12 | -0.11823 |
| T1 | 12 | +0.03601 |

## Relegation: passed

112 league seasons. Log loss: model 0.1938, past seasons 0.20508, this season's table 0.2173.

- **2. Better:** met. Against past seasons -0.01128 (95%: -0.01885 to -0.00337); against the table alone -0.0235.
- **3. Honest:** met. Slope 0.896 (95%: 0.793 to 1.031); given 95% or more, 111 of 117 did it; given 5% or less, 30 of 3991.
- **4. Broad:** met.
- For information: on the 71 league seasons before 2020/21, which no constant of the model was chosen on, against past seasons -0.00855 (95%: -0.01792 to 0.00116) and against the table alone -0.02253.
- Not judged, their places not being known: G1 2011/12, G1 2012/13, G1 2013/14, G1 2016/17, T1 2019/20.

| League | Seasons | Model against past seasons |
|---|---|---|
| D1 | 12 | -0.01712 |
| E0 | 12 | -0.02741 |
| F1 | 11 | -0.02793 |
| I1 | 12 | -0.00291 |
| N1 | 11 | -0.00018 |
| P1 | 12 | +0.00721 |
| SP1 | 12 | -0.01186 |
| T1 | 11 | +0.00606 |

## Read with it

- A match left is played on the day it was really played, which nobody knew beforehand.
- The simulation from the table alone walks with the drift learned for the model.
- Serie A since 2022/23 plays off a level first place and a level seventeenth; here the matches between the clubs decide.
- Points taken off without a known day are known at the end alone.

## Seasons left out

- F1 2019/20: ended early, in the spring of 2020
- G1 2014/15: two clubs withdrew during the season and their matches were awarded
- G1 2018/19: one match was given up and is not in our results
- N1 2019/20: ended early, in the spring of 2020
- T1 2022/23: two clubs withdrew after the earthquake of February 2023 and their matches were awarded
