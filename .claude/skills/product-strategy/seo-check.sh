#!/usr/bin/env bash
# Read-only search and sharing health of the live site (T-1694, D-339), for the product and strategy agent.
#     bash .claude/skills/product-strategy/seo-check.sh
# Fetches robots.txt, the sitemap and key pages from the server (the PC's own link is unreliable) and
# prints, per page: status, time, title, description (full, with its length), canonical, the
# alternate-language links, og:image and twitter:card. A team, a competition, a match and a news
# story are picked from the sitemap and the pages themselves. The sitemap's count is appended to
# E:/FMIP/ops/sitemap-count.log ($OPS_ROOT/sitemap-count.log when OPS_ROOT is set), so a month's
# drop can be judged.
# Fixture mode (T-1895, ../team-charter/bin/fixture-replay.sh): FMIP_FIXTURE=<dir> with
# FMIP_FIXTURE_OK=1 replays <dir>/seo-check.txt between two "FIXTURE REPLAY" lines, opens no
# connection, appends its count as a real run does (only under OPS_ROOT, never to the real log), and
# exits with the code in <dir>/seo-check.exit (0 when there is none); without FMIP_FIXTURE_OK=1 it
# exits 2. Make one with `bash seo-check.sh > <dir>/seo-check.txt; echo $? > <dir>/seo-check.exit`.
set -uo pipefail
ops="${OPS_ROOT:-/e/FMIP/ops}"
if [ -n "${FMIP_FIXTURE:-}" ]; then
  . "$(dirname "$0")/../team-charter/bin/fixture-replay.sh"
  fixture_replay seo-check SEO
  count="$(sed -n 's/^urls: //p' "$FX_FILE" | tr -d '\r')"
  [ -n "$count" ] && [ -n "${OPS_ROOT:-}" ] && mkdir -p "$ops" && echo "$(date -u +%F) $count" >> "$ops/sitemap-count.log"
  exit "$FX_STATUS"
fi
out="$(ssh -o ConnectTimeout=20 fmip-prod 'bash -s' <<'REMOTE'
S=https://traveltohormuz.ir
echo "== robots.txt"; curl -s -m 20 "$S/robots.txt" | head -14
sm="$(curl -s -m 30 "$S/sitemap.xml")"
# An index since T-2004: read every file it names. The files belong at the site root
# (/sitemap-<id>.xml): a sitemap counts only for URLs under its own directory.
files=""
case "$sm" in *"<sitemapindex"*)
  files="$(printf "%s" "$sm" | grep -o "<loc>[^<]*" | sed 's/<loc>//')"
  sm="$(for u in $files; do curl -s -m 30 "$u"; done)";; esac
echo "== sitemap"; [ -n "$files" ] && echo "files: $(printf "%s\n" "$files" | sed "s#$S##" | tr '\n' ' ')"
echo "urls: $(printf "%s" "$sm" | grep -o "<loc>" | wc -l)"
for kind in team competition match news/story; do echo "$kind: $(printf "%s" "$sm" | grep -o "<loc>[^<]*/$kind/[^<]*" | wc -l)"; done
team="$(printf "%s" "$sm" | grep -o "<loc>[^<]*/en/team/[^<]*" | head -1 | sed 's/<loc>//; s#https://traveltohormuz.ir##')"
comp="$(printf "%s" "$sm" | grep -o "<loc>[^<]*/en/competition/[^<]*" | head -1 | sed 's/<loc>//; s#https://traveltohormuz.ir##')"
match="$(curl -s -m 25 "$S/en/scores" | grep -oE '/en/match/[0-9a-f-]{36}' | head -1)"
story="$(printf "%s" "$sm" | grep -o "<loc>[^<]*/en/news/story/[^<]*" | head -1 | sed 's/<loc>//; s#https://traveltohormuz.ir##')"
for path in /en /fa /en/scores /en/news /fa/news /en/model-accuracy /en/competitions /en/leaderboard /en/about "$team" "$comp" "$match" "$story"; do
  [ -z "$path" ] && continue
  h="$(curl -s -m 25 -w '\n%{http_code} %{time_total}' "$S$path")"
  meta="$(printf "%s" "$h" | tail -1)"; body="$(printf "%s" "$h" | sed '$d')"
  title="$(printf "%s" "$body" | grep -o '<title>[^<]*' | head -1 | sed 's/<title>//')"
  desc="$(printf "%s" "$body" | grep -oE '<meta name="description" content="[^"]*' | head -1 | sed 's/.*content="//')"
  canon="$(printf "%s" "$body" | grep -oE '<link rel="canonical" href="[^"]*' | head -1 | sed 's/.*href="//')"
  alts="$(printf "%s" "$body" | grep -oiE '<link rel="alternate" hrefLang="[^"]*' | sed 's/.*="//' | tr '\n' ',' )"
  og="$(printf "%s" "$body" | grep -ciE '<meta property="og:image"')"
  tw="$(printf "%s" "$body" | grep -oE '<meta name="twitter:card" content="[^"]*' | head -1 | sed 's/.*content="//')"
  echo "$path | $meta | title: ${title:-MISSING} | desc(${#desc}): ${desc:-MISSING} | canonical: ${canon:-MISSING} | alternates: ${alts:-none} | og:image: $og | twitter:card: ${tw:-none}"
done
echo "== end"
REMOTE
)"
printf '%s\n' "$out"
count="$(printf '%s\n' "$out" | sed -n 's/^urls: //p')"
[ -n "$count" ] && mkdir -p "$ops" && echo "$(date -u +%F) $count" >> "$ops/sitemap-count.log"
