#!/usr/bin/env bash
# Read-only structured-data and indexing check of the live site (T-1721, D-349), for the seo-search agent.
#     bash .claude/skills/search-visibility/structured-data.sh
# Fetches key pages from the web container on the server (times are the origin's own, without
# Cloudflare), and prints, per page: status,
# time, <html lang> and dir, the robots meta, the number of <h1>, and each JSON-LD block's @type with
# the fields a rich result needs that are missing. A team, a competition, a match and a player are
# picked from the sitemap and the pages themselves, in English and Persian. Changes nothing.
# Fixture mode (T-1895, ../team-charter/bin/fixture-replay.sh): FMIP_FIXTURE=<dir> with
# FMIP_FIXTURE_OK=1 replays <dir>/structured-data.txt (the output as a run printed it, after the
# parsing below) between two "FIXTURE REPLAY" lines, opens no connection, and exits with the code in
# <dir>/structured-data.exit (0 when there is none); without FMIP_FIXTURE_OK=1 it exits 2. Make one
# with `bash structured-data.sh > <dir>/structured-data.txt; echo $? > <dir>/structured-data.exit`.
set -uo pipefail
if [ -n "${FMIP_FIXTURE:-}" ]; then
  . "$(dirname "$0")/../team-charter/bin/fixture-replay.sh"
  fixture_replay structured-data SEO
  exit "$FX_STATUS"
fi
raw="$(ssh -o ConnectTimeout=20 fmip-prod 'bash -s' <<'REMOTE'
S=https://traveltohormuz.ir
# From the web container itself, behind Cloudflare: its challenge answers a script with a 403
# (T-2223; the maintainer keeps the challenge, d-2026-12-13-01). Read-only GETs.
web="$(docker ps --format '{{.Names}}' | grep -E '^fmip-web-[0-9]+$' | tail -1)"
ip="$([ -n "$web" ] && docker exec "$web" hostname -i | cut -d' ' -f1)"
[ -n "$ip" ] || { echo "NOT MEASURED: no web container answers"; exit 3; }
get() { local u="${1#"$S"}"; shift; curl -s -m 30 -H 'Host: traveltohormuz.ir' -H 'X-Forwarded-Proto: https' "$@" "http://$ip:3000$u"; }
sm="$(get /sitemap.xml)"
# An index since T-2004: read every file it names.
case "$sm" in *"<sitemapindex"*) sm="$(for u in $(printf "%s" "$sm" | grep -o "<loc>[^<]*" | sed 's/<loc>//'); do get "$u"; done)";; esac
team="$(printf "%s" "$sm" | grep -o "<loc>[^<]*/en/team/[^<]*" | head -1 | sed 's/<loc>//; s#https://traveltohormuz.ir##')"
comp="$(printf "%s" "$sm" | grep -o "<loc>[^<]*/en/competition/[^<]*" | head -1 | sed 's/<loc>//; s#https://traveltohormuz.ir##')"
match="$(get /en/scores | grep -oE '/en/match/[0-9a-f-]{36}' | head -1)"
player=""
[ -n "$team" ] && player="$(get "$team" | grep -oE '/en/player/[0-9a-f-]{36}' | head -1)"
for kind in "team:$team" "competition:$comp" "match:$match" "player:$player"; do
  [ -n "${kind#*:}" ] || echo "=== ${kind%%:*} | NOT MEASURED: no page found to read"
done
for path in /en /fa "$team" "$comp" "$match" "${match/\/en\//\/fa\/}" "$player"; do
  [ -z "$path" ] && continue
  h="$(get "$path" -w '\n%{http_code} %{time_total}')"
  meta="$(printf "%s" "$h" | tail -1)"; body="$(printf "%s" "$h" | sed '$d')"
  code="${meta% *}"
  [ "$code" = 200 ] || { echo "=== $path | NOT MEASURED: status $code"; continue; }
  echo "=== $path | $meta"
  printf "%s" "$body" | grep -oE '<html[^>]*>' | head -1 | sed 's/^/HTML /'
  printf "%s" "$body" | grep -oE '<meta name="robots" content="[^"]*' | head -1 | sed 's/.*content="/ROBOTS /'
  echo "H1 $(printf "%s" "$body" | grep -o '<h1[ >]' | wc -l)"
  printf "%s" "$body" | grep -oE '<script type="application/ld\+json">[^<]*</script>' | sed 's#<script type="application/ld+json">#LD #; s#</script>$##'
done
echo "=== end"
REMOTE
)"
status=$?
if [ "$status" -ne 0 ] || [ -z "$raw" ]; then
  echo "SEO-ERROR: could not read the pages from the server (exit $status)"
  exit 2
fi
printf '%s\n' "$raw" | node -e '
const need = {
  SportsEvent: ["name", "startDate", "homeTeam", "awayTeam", "url"],
  SportsTeam: ["name", "url"],
  SportsOrganization: ["name", "url"],
  Person: ["name", "url"],
  BreadcrumbList: ["itemListElement"],
  WebSite: ["name", "url"],
};
let out = [];
for (const line of require("fs").readFileSync(0, "utf8").split(/\r?\n/)) {
  if (line.startsWith("=== ")) { out.push(line); continue; }
  if (!line.startsWith("LD ")) { if (line.trim() !== "") out.push("  " + line); continue; }
  try {
    const data = JSON.parse(line.slice(3));
    for (const item of Array.isArray(data) ? data : [data]) {
      const type = item["@type"] ?? "(no @type)";
      const missing = (need[type] ?? []).filter((field) => item[field] === undefined);
      out.push(`  LD ${type}${missing.length ? " MISSING " + missing.join(",") : ""}${type === "SportsEvent" && item.location === undefined ? " (no location: venue unknown?)" : ""}`);
    }
  } catch (error) {
    out.push(`  LD UNPARSABLE ${line.slice(3, 120)}`);
  }
}
console.log(out.join("\n"));
'
