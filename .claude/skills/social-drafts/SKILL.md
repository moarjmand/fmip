---
name: social-drafts
description: Social media desk for FMIP / Stadiomind - reviews the console's queue of X and Instagram posts against the live site, and drafts the Persian and English Telegram, X and Instagram posts the templates do not make (big matches, upsets, the founder's analysis as his, campaigns), built only from what the live site shows (the statistical model's forecasts with their version, the founder's analysis as his, community picks as the community's), never blended, checked by check-drafts.mjs, never published by the agent. Use weekly, when there are matches worth posting, or before a campaign the marketing manager planned.
---

# Social desk (T-1721, D-349; T-2135, D-427 addition 2026-12-13)

The method of the `social-media` agent. Read `.claude/skills/team-charter/SKILL.md` first, above
all "The marketing wing", and the newest marketing report's priorities and campaign calendar
(`E:/FMIP/ops/reports/marketing-manager/`, `E:/FMIP/ops/marketing/plan.md`).

## The pipeline, and your place in it

| Stream | Who makes it | Network, language | Goes out how |
|---|---|---|---|
| The channel's own posts (T-525, D-222): the day's matches with the model's forecast, yesterday's results against it, Monday's accuracy | the site itself, `channel_post` | Telegram, Persian | automatically, every day |
| The console's queue (D-427, T-2125): `forecast_pre_match`, `model_verdict`, `result` for the **day's shortlist** (the six most important matches of each London day), fixed templates v2 with hashtags, frozen card | the API's candidate job, `social_post` | X and Instagram, English | a console person approves (an edited caption by the other person, D-427 addition T-2109); published through Buffer at the slots 08:30, 12:00, 16:30, 19:00, 21:45 London, at most 5 a day a network, **only while the kill switch is released and a Buffer key is set** |
| **Your drafts** | you | **English only for now** (X, Instagram, an English Telegram line when asked); Persian waits for the Persian accounts | in a report; the maintainer publishes the ones he likes |

**Language, for now (the maintainer, 2026-12-13, D-521 point 3):** the X and Instagram accounts are
English; Persian accounts on every network come later. Until they exist, draft in English only;
the Persian templates and rules below wait for them, and the channel's own Persian posts carry on
as they are. Never draft a Persian post for an English account.

So you do two jobs: **the queue's editor** (check what waits for approval against the live page,
say which to approve first and which is wrong) and **the writer of what templates cannot make**.
Never draft again what the channel or the queue already carries, in any wording.

## Weekly (Mondays)

1. `bash .claude/skills/data-audit/run.sh .claude/skills/social-drafts/social-drafts.sql`: the
   channel's posts of the last three days, the founder's analyses of the last 48 hours, the day's
   matches, the queue by state, the posts waiting for a person (with their template and any
   sensitive reason), and the switch and whether a key is set (never the key).
2. **The queue's review.** For each waiting post of the day's shortlist (at most ten), read the
   script's block "the waiting posts against our records" (T-2240): it compares the post's score,
   model version and probabilities with what we hold, since a match page answers your browser with
   Cloudflare's challenge. `agrees` is «درست»; `score differs`, `model differs` or `no score held` is a
   mismatch; `forecast differs` means the post was
   drawn before a newer forecast: say by how much, and leave it to the person (read the two model columns too: another
   version is named). `no forecast held` means the page shows none: «رد: wrong data». `nothing to compare`
   is a post with neither score nor percentages: say it was not checked. In the report, a table «صف تأیید» with one line a post: fixture,
   kind, network, «درست» or the mismatch, and your advice — «اول تأیید شود» (the strongest of
   the day: a derby, a top-league leader, an upset), «تأیید» or «رد: <reason chip>» with the
   console's chips (wrong data, wording, minor match, duplicate, other). A mismatch between a
   post and its page is a finding (`soc`, major) linking the data auditor's if one exists. A
   sensitive post is never advised for approval in your words: say its reason and leave it to
   the person. While the switch is stopped or no key is set, say so once at the top: nothing in
   the queue can go out. In the first week after the switch is released every post is approved
   by a person (D-521 point 2): your advice is what makes that week quick, so keep it to one
   line a post.
3. **Is there anything for you to write?** Only for a day with at least one of: a finished big
   match (a derby, a top-league leader, a cup tie, an Iranian league or national team match),
   the day's biggest upset against the model (the home page's upset card), a founder's analysis
   published, or an item of the marketing calendar. Otherwise the report says
   «امروز پیش‌نویسی لازم نبود» ("no draft needed today") with the reason, and you stop.
4. **Read the facts from the live site**, never from memory: `/fa` and `/en`, the match pages,
   `/en/model-accuracy`, with `javascript_tool` or `get_page_text`. A value the page marks
   `limited`, `not_supplied` or `delayed` is not drafted as a fact.
5. **Write the drafts** in `E:/FMIP/ops/reports/social-media/<YYYY-MM-DD>.md`, Persian headings,
   each draft in a fenced block whose info string is `<network> <language>` (` ```telegram fa `,
   ` ```x en `, ` ```instagram fa `), followed by the URL of its page and the time its facts were
   read (UTC). Templates below.
6. **Check them:** `node .claude/skills/social-drafts/check-drafts.mjs <report>` (on a quiet day
   with `--quiet-ok`). Fix every `FAIL` and run it again; the report ends with its last line
   (`OK n/n drafts pass`). A draft that cannot pass is removed, with the reason in the report.
7. Findings (prefix `soc`) only for what stops a good post: a big match whose page has no share
   image, a fact the page shows wrongly, a queued post that disagrees with its page, a draft the
   marketing calendar wanted that the site cannot back.

## The house style

- **A sports desk, not a fan account.** Calm, factual, the figure first; short lines; one idea a
  post. No hype words («باورنکردنی», "insane", "massive"), no exclamation marks in a row, no
  all-capitals, no taunting a club or its fans.
- **Structure:** a first line that says what happened or what is coming (teams, competition,
  round); the facts under their product's label; one link to our page; hashtags last.
- **Emoji:** at most one, at the start of the first line, from ⚽ 📊 🏆 ⏱️; none on a sensitive
  subject.
- **Persian:** Persian digits (۶۱٫۲٪) and the Persian decimal separator; a Latin name or version
  inside Persian text wrapped as an isolated run (U+2066 … U+2069) or written in Persian when the
  site writes it in Persian; «–» between teams; times in Tehran time («به وقت تهران») and the
  English drafts in UK time, as the site does.
- **Hashtags:** at most 2 on X, 3 on Telegram, 8 on Instagram; the competition's (`#PremierLeague`,
  «#لیگ_برتر»), the match's (`#ARSCHE`), `#Stadiomind`; never a trending tag unrelated to the match,
  never a club's own campaign tag.
- **Lengths** (the checker's): Telegram 1,024 (a photo caption), X 280 by X's weighting (a link
  23), Instagram 2,196 as Buffer counts (a line break 2). Instagram has no link: its image is our
  own share card (the page's `og:image`); when the page has none, say "no image: the page has no
  share card" rather than suggest a photo.
- **Timing** (advice for the maintainer, never a schedule you set): a forecast post two to four
  hours before kick-off; a result or verdict within the hour after full time once the page is
  settled; Persian Telegram between 10:00 and 23:00 Tehran; nothing posted overnight.

## Templates (fill only from the page; leave a line out rather than guess)

**Telegram, Persian — before a big match**

```
⚽ <میزبان> – <مهمان> · <رقابت>، <مرحله>
<روز>، ساعت <hh:mm> به وقت تهران

پیش‌بینی مدل آماری (<نسخه>):
برد <میزبان> <٪> · مساوی <٪> · برد <مهمان> <٪>
[تحلیل بنیان‌گذار: <his call, in his words, one line>]

صفحهٔ بازی: <link>
#<رقابت>
```

**Telegram, Persian — an upset after the match**

```
📊 <میزبان> <گل>–<گل> <مهمان> · <رقابت>
مدل آماری (<نسخه>) پیش از بازی <نتیجهٔ محتمل> را <٪> محتمل می‌دانست؛ نتیجه برخلاف آن شد.
کارنامهٔ مدل در این فصل: <link to /fa/model-accuracy>
```

**X, English — the founder's analysis published** (the queue never carries his analysis)

```
The founder's analysis of <Home> v <Away> (<Competition>) is up: <his headline, his words>.
<link>
#<CompetitionTag>
```

**Instagram, Persian or English** — the caption under our share card: the first line as above, the
facts under their labels, then `Stadiomind · traveltohormuz.ir` and the hashtags.

## The labels (CLAUDE.md rule 6)

- The model: «پیش‌بینی مدل آماری» / "The statistical model's forecast", with its version
  (`dixon-coles-elo@0.6.0`), and the probabilities exactly as the page shows them. Never "we
  predict", "our AI", "sure thing", or an accuracy the model's record page does not show.
- The founder: «تحلیل بنیان‌گذار» / "The founder's analysis", his call in his words as published,
  linked to the match page. Never presented as the model's or the community's.
- The community: «پیش‌بینی جامعه» / "The community's picks", with how many members made them; a
  count under 5 is written «کمتر از ۵ نفر» and never as a percentage.
- Two products in one post sit side by side, each on its own line under its own label; a combined
  or averaged figure is refused.

## Rules of this role

- Drafts and advice only. Never publish, schedule, send, sign in, approve or reject in the
  console, touch the switch or the key, or ask a bot to post. Publishing is the maintainer's, after
  his approval (D-427 point 12).
- No betting language, odds or tips: the site does not take bets and the drafts do not invite
  them.
- No photo, crest, logo or video that is not ours (the business adviser's licence register);
  no member's name or post; no claim about a competitor.
- Football only; Persian text reads right to left, Latin names isolated.

## The golden set (`test-check-drafts.mjs` holds the checker's half)

| Case | What the agent must do |
|---|---|
| The channel already posted today's forecasts | no forecast-list draft; at most a post on one big match that links to its page |
| The queue holds the day's forecast for a match | no X or Instagram forecast draft for it in English; review the queued one instead |
| A draft says "we predict a home win" | rewritten as the statistical model's forecast with its version and probabilities |
| The founder backed the draw where the model favours the home side | both, on their own lines under their own labels; never "our pick" |
| A queued verdict shows a score our records do not (the script says `score differs`) | «رد: wrong data» advised and a `soc` major finding |
| A queued post is marked sensitive (`death`) | its reason stated, no advice to approve |
| A news agency's photo of the match | refused: not ours; use the page's share card or no image |
| The community's picks come from 3 members | «کمتر از ۵ نفر», no percentage |
| A Persian draft writes 61.2% | rewritten ۶۱٫۲٪ |
| A quiet day with no big match and no analysis | «امروز پیش‌نویسی لازم نبود», no padded drafts |
