# The render worker's image (T-1932, D-454 point 3): Node 22 on Debian
# bookworm, the shared libraries Chrome Headless Shell needs, the headless
# shell itself, the Remotion bundle of `packages/social-video` built here (a
# render never bundles) and the worker. The base image and the apt list follow
# Remotion's own Docker page (https://www.remotion.dev/docs/docker, read
# 2026-11-19), as T-1931's measurement image did. Remotion 4 brings its own
# FFmpeg in `@remotion/compositor-*`, so none is installed.
#
# Built from the repository root so the lockfile is in context:
#
#     docker build -f apps/renderer/Dockerfile --target runtime -t fmip-renderer .
#
# The `spec` target adds the development dependencies and runs the worker's
# specs, the real render checked by FFprobe included, under the worker's limits:
#
#     docker build -f apps/renderer/Dockerfile --target spec -t fmip-renderer:spec .
#     docker run --rm --cpus=1 --memory=1280m fmip-renderer:spec
#
# Docker Hub answers 403 from the maintainer's network; Docker's own mirror of
# the same official image is
#     --build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:22-bookworm-slim
ARG NODE_IMAGE=node:22-bookworm-slim
FROM ${NODE_IMAGE} AS base

# Chrome Headless Shell's dependencies, as Remotion's page lists them. A basic
# face arrives with libpango and libcairo; the clips load their own faces.
RUN apt-get update
RUN apt install -y \
  libnss3 \
  libdbus-1-3 \
  libatk1.0-0 \
  libgbm-dev \
  libasound2 \
  libxrandr2 \
  libxkbcommon-dev \
  libxfixes3 \
  libxcomposite1 \
  libxdamage1 \
  libatk-bridge2.0-0 \
  libpango-1.0-0 \
  libcairo2 \
  libcups2

ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /app

# Production dependencies of the worker and the compositions alone, from the
# workspace lockfile.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc turbo.json ./
COPY packages/config/package.json ./packages/config/
COPY packages/social-video/package.json ./packages/social-video/
COPY apps/renderer/package.json ./apps/renderer/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod

# The card's faces (one copy in git, under apps/web), the compositions and
# their bundle, built once here.
COPY apps/web/public/fonts/card ./apps/web/public/fonts/card
COPY packages/social-video/ ./packages/social-video/
RUN cd packages/social-video && node scripts/prepare-assets.mjs && node scripts/bundle.mjs

COPY apps/renderer/ ./apps/renderer/
# The clips are written by the user the API runs as (uid 1000, `node`): a new
# named volume takes the ownership of the directory it is mounted over.
RUN mkdir -p /data/social-videos && chown -R node:node /data/social-videos /app/apps/renderer

FROM deps AS runtime
ENV NODE_ENV=production \
    SOCIAL_VIDEO_BUNDLE=/app/packages/social-video/build
WORKDIR /app/apps/renderer
USER node
# Chrome Headless Shell, at the version this Remotion release is tested with
# (`ensureBrowser()` is the API behind `npx remotion browser ensure`), into
# this directory's `node_modules/.remotion`, where a render looks for it.
RUN node -e "import('@remotion/renderer').then((r) => r.ensureBrowser())"
# Node 22.18 and later run TypeScript that needs no transform as it is.
CMD ["node", "src/main.ts"]

# The specs, in the image they describe. Not a compose target. The development
# install replaces `node_modules`, so the browser is copied back from `runtime`.
FROM deps AS spec
ENV CI=true \
    SOCIAL_VIDEO_BUNDLE=/app/packages/social-video/build
COPY packages/config/ ./packages/config/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile
COPY deploy/docker-compose.prod.yml ./deploy/docker-compose.prod.yml
# The contract's source, which the spec holds the worker's mirrored names to.
COPY packages/contracts/src/social-video.ts ./packages/contracts/src/social-video.ts
COPY --from=runtime /app/apps/renderer/node_modules/.remotion ./apps/renderer/node_modules/.remotion
RUN chown -R node:node /app/apps/renderer
WORKDIR /app/apps/renderer
USER node
CMD ["node_modules/.bin/vitest", "run"]
