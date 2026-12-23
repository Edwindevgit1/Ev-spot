# EV Spot payment service (Next.js). Build from this folder on its own:  docker build -t evspot-payment payment-service
#
# Configuration comes from the environment (see .env.example). In production MONGODB_URI, JWT_ACCESS_SECRET, USER_SERVICE_URL,
# WALLET_SERVICE_URL, SUBSCRIPTION_SERVICE_URL, NOTIFICATION_SERVICE_URL, STATION_SERVICE_URL, BOOKING_SERVICE_URL and INTERNAL_SERVICE_KEY are needed; see ../deploy/README.md. The build needs none of them.

FROM node:24-alpine AS build
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY next.config.ts tsconfig.json ./
COPY src ./src
RUN BUILD_STANDALONE=1 npm run build

FROM node:24-alpine AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=4010 HOSTNAME=0.0.0.0
WORKDIR /app
# Only the files the service needs to run, its dependencies included.
COPY --from=build /app/.next/standalone ./
# Runs as the unprivileged user that the Node image provides.
USER node
EXPOSE 4010
# Liveness only. Readiness (MongoDB) is GET /ready, for the orchestrator's readiness probe.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4010)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
