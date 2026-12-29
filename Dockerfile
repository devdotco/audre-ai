# SPDX-License-Identifier: AGPL-3.0-only
FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages packages
COPY apps apps
RUN pnpm install --frozen-lockfile --filter '!@audre/desktop' && pnpm --filter @audre/web build \
 && rm -rf node_modules packages/*/node_modules apps/*/node_modules \
 && pnpm install --frozen-lockfile --prod --filter '@audre/server...' --filter '@audre/cli...' --filter '@audre/cloud...' --filter '@audre/billing...'

FROM node:24-bookworm-slim
# Debian's FFmpeg package may be redistributed. See docs/LICENSE-AUDIT.md.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app .
COPY LICENSE THIRD-PARTY-NOTICES.md ./
RUN mkdir /data /work /reader && chown node:node /data /work /reader
USER node
ENV NODE_ENV=production ORT_DISABLE_TELEMETRY=1 AUDRE_DATA_DIR=/data AUDRE_HOST=0.0.0.0 AUDRE_PORT=4747
VOLUME /data
EXPOSE 4747
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD ["node", "-e", "fetch('http://localhost:4747/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/server/src/main.ts"]
