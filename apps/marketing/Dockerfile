# The audre.ai website. Build from the top folder: docker build -f apps/marketing/Dockerfile .
# Add --build-arg AUDRE_SITE_LIVE=1 for the public site. Without it, search engines are told to stay away.
FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile --filter @audre/marketing --filter @audre/web
ARG AUDRE_SITE_LIVE=0
ENV AUDRE_SITE_LIVE=$AUDRE_SITE_LIVE NEXT_TELEMETRY_DISABLED=1
RUN node apps/web/demo/build.mjs && pnpm --filter @audre/marketing build
RUN if [ "$AUDRE_SITE_LIVE" = 1 ]; then : > /app/robots.conf; else echo 'add_header X-Robots-Tag "noindex, nofollow" always;' > /app/robots.conf; fi

FROM nginxinc/nginx-unprivileged:1.29-alpine
COPY apps/marketing/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/robots.conf /etc/nginx/robots.conf
COPY --from=build /app/apps/marketing/out /usr/share/nginx/html
