---
name: walk-gotchas
description: How to measure the live site reliably when the browser pane is shared, and false alarms already ruled out
metadata:
  type: project
---

- The built-in browser tabs may be navigated by another session mid-walk (happened again 2026-12-15 on the seed tab: use your own tab via tabs_create, then resize_window 1280x900 on it). A fresh tab has innerWidth 0 until `resize_window` is set on it. Robust method: in one javascript_exec, define the helper inline (it is lost after any navigation), load each page in a hidden same-origin iframe (width 375 or 1280), wait ~2 s, run the check on iframe.contentWindow. 3-5 pages per call.
- innerWidth 0 makes overflowX true everywhere: a false alarm. iframe scrollWidth reads 15 px under the width (scrollbar): normal; use threshold >16 at 1280, header/skip-link right=375/376 is a false alarm.
- False alarms: fa home model list tie order; "Tasnim News Agency (CC BY 4.0)" and "Khabar Varzeshi" in /fa/news and team tags in /en/news are credits not stories; "Updated 7 days ago" on a not-started match is normal; PL table "Updated" date during a break is normal; match with an own goal shows no scorers in header (by design); line-ups pitch lists away first (by design); home en/fa match counts differ by Tehran day boundary; Hull City in Premier League is real data in this season.
- Console errors are not readable via iframes. Headless Edge via Playwright (apps/web, `channel: 'msedge'`) can read them (2026-11-22 method).
- Cloudflare: 2026-12-14 and 2026-12-15 /match/, /competition/, /player/ returned 403 cf-mitigated challenge to the built-in browser (12-15 after only ~10 requests; aud-2026-12-14-01, qa-2026-12-15-01). Never bypass; other pages stay 200. Next time try one match page first; if challenged, report it and do not retry.
- 2026-12-16: challenge came on the FIRST match page of a fresh pane (3rd day), so it is not burst-related. Scratchpad is shared by agents: name evidence files with a qa- prefix (e1.txt belonged to another agent; I filed wrong evidence once). Pass literal paths to finding.mjs, `$VAR` is refused by the guard. Long iframe loops time out at 45 s when the pane is hidden: start in background (window.__q) and poll.
- Baselines: model-accuracy 1,832 matches 54.7%, RPS 0.203 vs 0.241 (to 14 Dec). Earlier 1,822 (13 Dec), 997 / 57.3% (22 Nov). Open: qa-2026-10-31-01 cold Home load.
- /en/scores?date=YYYY-MM-DD gives other days. Persian Gulf Pro League comp id 1cc6df09-..., PL 607293fd-..., MLS 9458f030-....
