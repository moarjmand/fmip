#!/usr/bin/env bash
# Read-only search and sharing health of the live site (T-1694, D-339), for the product and strategy agent.
#     bash .claude/skills/product-strategy/seo-check.sh
# Fetches robots.txt, the sitemap and key pages from the web container on the server (times are the
# origin's own, without Cloudflare) and prints, per page: status, time, title, description (full, with its length), canonical, the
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
# From the web container itself, behind Cloudflare: its challenge answers a script with a 403
# (T-2223; the maintainer keeps the challenge, d-2026-12-13-01). Read-only GETs.
web="$(docker ps --format '{{.Names}}' | grep -E '^fmip-web-[0-9]+$' | tail -1)"
ip="$([ -n "$web" ] && docker exec "$web" hostname -i | cut -d' ' -f1)"
[ -n "$ip" ] || { echo "NOT MEASURED: no web container answers"; exit 3; }
get() { local u="${1#"$S"}"; shift; curl -s -m 30 -H 'Host: traveltohormuz.ir' -H 'X-Forwarded-Proto: https' "$@" "http://$ip:3000$u"; }
echo "== public route (through Cloudflare): /robots.txt $(curl -s -m 20 -o /dev/null -w "%{http_code}" "$S/robots.txt"), /en $(curl -s -m 20 -o /dev/null -w "%{http_code}" "$S/en")"
echo "== robots.txt"; get /robots.txt | head -14
sm="$(get /sitemap.xml)"
# An index since T-2004: read every file it names. The files belong at the site root
# (/sitemap-<id>.xml): a sitemap counts only for URLs under its own directory.
files=""
case "$sm" in *"<sitemapindex"*)
  files="$(printf "%s" "$sm" | grep -o "<loc>[^<]*" | sed 's/<loc>//')"
  sm="$(for u in $files; do get "$u" -f || echo "<failed>"; done)";; esac
echo "== sitemap"; [ -n "$files" ] && echo "files: $(printf "%s\n" "$files" | sed "s#$S##" | tr '\n' ' ')"
case "$sm" in *"<failed>"*) echo "NOT MEASURED: a sitemap file did not load";; *) echo "urls: $(printf "%s" "$sm" | grep -o "<loc>" | wc -l)";; esac
for kind in team competition match news/story; do echo "$kind: $(printf "%s" "$sm" | grep -o "<loc>[^<]*/$kind/[^<]*" | wc -l)"; done
team="$(printf "%s" "$sm" | grep -o "<loc>[^<]*/en/team/[^<]*" | head -1 | sed 's/<loc>//; s#https://traveltohormuz.ir##')"
comp="$(printf "%s" "$sm" | grep -o "<loc>[^<]*/en/competition/[^<]*" | head -1 | sed 's/<loc>//; s#https://traveltohormuz.ir##')"
match="$(get /en/scores | grep -oE '/en/match/[0-9a-f-]{36}' | head -1)"
story="$(printf "%s" "$sm" | grep -o "<loc>[^<]*/en/news/story/[^<]*" | head -1 | sed 's/<loc>//; s#https://traveltohormuz.ir##')"
for path in /en /fa /en/scores /en/news /fa/news /en/model-accuracy /en/competitions /en/leaderboard /en/about "$team" "$comp" "$match" "$story"; do
  [ -z "$path" ] && continue
  h="$(get "$path" -w '\n%{http_code} %{time_total}')"
  meta="$(printf "%s" "$h" | tail -1)"; body="$(printf "%s" "$h" | sed '$d')"
  code="${meta% *}"
  [ "$code" = 200 ] || { echo "$path | NOT MEASURED: status $code"; continue; }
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
status=$?
printf '%s\n' "$out"
count="$(printf '%s\n' "$out" | sed -n 's/^urls: //p')"
# A zero or a missing count is a failed read, never a sitemap of no pages (seo-2026-12-14-01).
if [ "$status" -ne 0 ] || [ -z "$count" ] || [ "$count" = 0 ]; then
  echo "SEO-ERROR: the sitemap was not measured (exit $status); its count is not logged"
  exit 2
fi
mkdir -p "$ops" && echo "$(date -u +%F) $count" >> "$ops/sitemap-count.log"
