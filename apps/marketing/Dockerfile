# The audre.ai website. Build from the top folder: docker build -f apps/marketing/Dockerfile .
# Add --build-arg AUDRE_SITE_LIVE=1 for the public site. Without it, search engines are told to stay away.
FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile --filter @audre/marketing --filter @audre/web --filter @audre/catalog...
ARG AUDRE_SITE_LIVE=0
# With 1, the free library is fetched from GitHub and shown.
ARG AUDRE_LIBRARY=0
# With an address, such as https://tlk.ai/books, every page sends people to the same page there.
ARG AUDRE_MOVED_TO=
ENV AUDRE_MOVED_TO=$AUDRE_MOVED_TO AUDRE_SITE_LIVE=$AUDRE_SITE_LIVE AUDRE_LIBRARY=$AUDRE_LIBRARY NEXT_TELEMETRY_DISABLED=1
RUN node apps/web/demo/build.mjs && node apps/marketing/scripts/library.ts && pnpm --filter @audre/marketing build
RUN cp -r apps/marketing/public apps/marketing/.next/standalone/apps/marketing/public && cp -r apps/marketing/.next/static apps/marketing/.next/standalone/apps/marketing/.next/static

FROM node:24-slim
WORKDIR /app
# The server rewrites its own pages when articles change, so it owns its files.
COPY --from=build --chown=node:node /app/apps/marketing/.next/standalone ./
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=8080
USER node
EXPOSE 8080
CMD ["node", "apps/marketing/server.js"]
