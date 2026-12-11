# EV Spot agent service. Build from this folder on its own:  docker build -t evspot-agent agent-service
#
# Configuration comes from the environment (see .env.example). In production MONGODB_URI, EVSPOT_API_URL and OLLAMA_URL
# are required and must name other containers or hosts: inside this container, localhost is the container itself.

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# Runs as the unprivileged user that the Node image provides.
USER node
EXPOSE 4002
# Liveness only. Readiness (MongoDB, EV Spot server, Ollama) is GET /ready, for the orchestrator's readiness probe.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4002)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
