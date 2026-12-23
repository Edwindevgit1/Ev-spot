# EV Spot API gateway. Build from this folder on its own:  docker build -t evspot-gateway api-gateway
#
# Configuration comes from the environment (see .env.example). In production JWT_ACCESS_SECRET and every *_SERVICE_URL are
# needed. The build needs none of them.

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine AS runtime
ENV NODE_ENV=production PORT=4000
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# Runs as the unprivileged user that the Node image provides.
USER node
EXPOSE 4000
# Liveness only. Whether it takes requests is GET /ready, for the orchestrator's readiness probe.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
