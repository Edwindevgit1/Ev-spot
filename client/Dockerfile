# EV Spot web app, served by Caddy, which also proxies /api to the two services (as vite.config.ts does in development).
# Build from this folder on its own:  docker build -t evspot-web client
#
# The VITE_ values are compiled into the JavaScript and are visible to every visitor: never pass a secret here.

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG VITE_GOOGLE_CLIENT_ID=""
ARG VITE_GOOGLE_MAPS_API_KEY=""
RUN npm run build

FROM caddy:2-alpine AS runtime
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
EXPOSE 80 443
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:2019/config/ || exit 1
