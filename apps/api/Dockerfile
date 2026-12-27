# Built from the repository root so the lockfile and workspace packages are in
# context:  docker build -f apps/api/Dockerfile .
FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /app

# Dependencies are installed from the manifests alone, so editing source does
# not invalidate the install layer.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc turbo.json ./
COPY packages/config/package.json ./packages/config/
COPY packages/contracts/package.json ./packages/contracts/
# `@fmip/ingestion` became a dependency of the API in T-026. A workspace package
# missing here installs nothing and the build fails two stages later, which is
# why `06-session-handoff.md` says to re-run the image emulation whenever a
# workspace dependency is added.
COPY packages/ingestion/package.json ./packages/ingestion/
COPY apps/api/package.json ./apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
# Through Turbo, so @fmip/contracts is built first. Building apps/api alone
# bypasses the dependency graph and fails to type check.
RUN pnpm exec turbo run build --filter=@fmip/api
# `--legacy` because pnpm 10 refuses to deploy from a workspace that does not
# inject its packages, and injecting (hard copies instead of symlinks) would
# change how every workspace links locally for the sake of one image. The
# legacy deploy still copies the built @fmip/contracts into the output.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @fmip/api --prod deploy --legacy /tmp/api

FROM base AS runtime
ENV NODE_ENV=production
# The media volume's mount point (T-1320, D-176), owned by the user the API
# runs as: a new named volume takes the ownership of the directory it is
# mounted over, so the non-root API can write crests and news photos into it.
RUN mkdir -p /data/media && chown node:node /data/media
# The clips' volume (T-1942), shared with the renderer, which writes as the same user.
RUN mkdir -p /data/social-videos && chown node:node /data/social-videos
# The console's pictures of competitors (T-2373, D-620), on a volume of their own.
RUN mkdir -p /data/competitors && chown node:node /data/competitors
# Run as a non-root user; the node image ships one.
USER node
COPY --from=build --chown=node:node /tmp/api/node_modules ./node_modules
COPY --from=build --chown=node:node /tmp/api/package.json ./package.json
COPY --from=build --chown=node:node /app/apps/api/dist ./dist
EXPOSE 3001
CMD ["node", "dist/main.js"]
