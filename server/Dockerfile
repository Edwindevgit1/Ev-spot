# EV Spot server. Build from this folder on its own:  docker build -t evspot-server server
#
# Configuration comes from the environment (see .env.example). In production MONGODB_URI, JWT_ACCESS_SECRET, CLIENT_URL,
# INTERNAL_SERVICE_KEY, NOTIFICATION_SERVICE_URL and AGENT_SERVICE_KEY are needed; see ../deploy/README.md.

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
EXPOSE 4001
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4001)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
