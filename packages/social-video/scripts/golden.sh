#!/usr/bin/env bash
# Runs the package's specs, the golden frames included, inside the render
# worker's `spec` image (apps/renderer/Dockerfile), which holds Chrome Headless
# Shell and this package's development dependencies. From the repository root:
#
#   docker build -f apps/renderer/Dockerfile --target spec -t fmip-renderer:spec .
#   bash packages/social-video/scripts/golden.sh            # compare
#   bash packages/social-video/scripts/golden.sh update     # write golden/*.png
#   bash packages/social-video/scripts/golden.sh clips DIR  # also render one MP4 per aspect into DIR
#
# The package's sources are mounted over the image's copy, so the frames are
# this checkout's, bundled afresh in the container. Git Bash: pass DIR as E:/...
set -euo pipefail

# Docker on Windows wants E:/..., which Git Bash's `pwd -W` gives.
cd "$(dirname "$0")/.."
here="$(pwd -W 2>/dev/null || pwd)"
repo="$(cd ../.. && (pwd -W 2>/dev/null || pwd))"
mode="${1:-compare}"
out="${2:-$here/out}"
mkdir -p "$out"

inside='set -e
cd /app/packages/social-video
[ -d node_modules/.remotion ] || cp -r /app/apps/renderer/node_modules/.remotion node_modules/
node scripts/prepare-assets.mjs >/dev/null
node scripts/bundle.mjs
node_modules/.bin/vitest run
if [ "$MODE" = clips ]; then
  for fixture in fixtures/*.json; do
    name="$(basename "$fixture" .json)"
    format="$(node -p "require(\"./$fixture\").format")"
    for aspect in 9x16 4x5; do
      node scripts/render.mjs --composition "$format" --props "$fixture" --aspect "$aspect" --out "/out/$name-$aspect.mp4"
    done
  done
fi'

MSYS_NO_PATHCONV=1 docker run --rm -u root \
  -e MODE="$mode" -e GOLDEN_UPDATE="$([ "$mode" = update ] && echo 1 || echo 0)" \
  -v "$here/src:/app/packages/social-video/src:ro" \
  -v "$here/fixtures:/app/packages/social-video/fixtures:ro" \
  -v "$here/scripts:/app/packages/social-video/scripts:ro" \
  -v "$here/vitest.config.mts:/app/packages/social-video/vitest.config.mts:ro" \
  -v "$here/golden:/app/packages/social-video/golden" \
  -v "$repo/apps/web/src/lib:/app/apps/web/src/lib:ro" \
  -v "$repo/apps/web/src/components/brand-logo.tsx:/app/apps/web/src/components/brand-logo.tsx:ro" \
  -v "$out:/out" \
  fmip-renderer:spec bash -c "$inside"
