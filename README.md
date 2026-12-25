# EV Spot

[![CI](https://github.com/Edwindevgit1/Ev-spot/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Edwindevgit1/Ev-spot/actions/workflows/ci.yml)

EV Spot helps drivers find, book and pay for electric vehicle charging, and helps station owners run their stations. It is a
Next.js web app behind an API gateway, with eleven services that each own their data.

## What it does

| For            | Features                                                                                                                                                   |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Drivers        | Station map with directions, bookings and walk-ins, cars, wallet, favorites, live charging progress, chat with owners, notifications, a charging assistant |
| Station owners | Stations and chargers, booking and walk-in requests, charging sessions, wallet, subscription plans and commission                                          |
| Admins         | Station and owner approval, users, plans, revenue, and payments that need attention                                                                        |

## Architecture

```mermaid
flowchart TB
  browser[Browser] --> edge["Edge: Caddy or Istio ingress"]
  edge -->|pages| web["Web app (Next.js)"]
  edge -->|/api| gateway["API gateway (Express)"]
  gateway --> redis[(Redis: rate limits)]
  gateway --> mongoServices["auth, user, notification, station, payment, chat, agent"]
  gateway --> pgServices["booking, charging, wallet, subscription"]
  mongoServices <--> pgServices
  mongoServices & pgServices -->|notices| rabbitmq[[RabbitMQ]]
  rabbitmq --> mongoServices
  mongoServices --> mongo[(MongoDB)]
  pgServices --> postgres[(PostgreSQL)]
  mongoServices -->|agent only| ollama["Ollama (language model)"]
```

- **One way in.** The gateway checks the session and role, limits how often each client may ask, and passes each address to the
  service that owns it. An address that is not in its table is a 404.
- **Every service owns its database.** No service reads another's. They call each other over HTTP, under `/internal`, with a shared
  key. The gateway never exposes those addresses.
- **Notices go through RabbitMQ**, which keeps each one until the notification service has stored it. Without RabbitMQ they go over
  HTTP. See [rabbitmq/README.md](rabbitmq/README.md).
- **Live updates** (notifications and messages) are server-sent events.
- **On Kubernetes**, Istio adds mutual TLS, rules for who may call whom, retries for reads, timeouts and circuit breakers.
- **Watching it** (Kubernetes): metrics in Prometheus, logs in Loki, traces in Tempo, alerts, and Grafana to see them. See [deploy](deploy/README.md#watching-a-kubernetes-deployment).

| Folder                                                   | Purpose                                                 | Port | Database   |
| -------------------------------------------------------- | ------------------------------------------------------- | ---- | ---------- |
| [`client`](client/README.md)                             | Web app                                                 | 5173 |            |
| `api-gateway`                                            | Sessions, roles, routing, rate limits                   | 4000 | Redis      |
| [`agent-service`](agent-service/README.md)               | Charging assistant (Python, FastAPI, LangGraph, Ollama) | 4002 | MongoDB    |
| [`auth-service`](auth-service/README.md)                 | Sign-up, sign-in, Google sign-in, passwords, sessions   | 4003 | MongoDB    |
| [`user-service`](user-service/README.md)                 | Accounts, roles, drivers' cars                          | 4004 | MongoDB    |
| [`notification-service`](notification-service/README.md) | Notifications, live stream, email                       | 4005 | MongoDB    |
| [`station-service`](station-service/README.md)           | Stations, map, directions, favorites                    | 4006 | MongoDB    |
| [`booking-service`](booking-service/README.md)           | Bookings, walk-ins, charger availability                | 4007 | PostgreSQL |
| [`charging-service`](charging-service/README.md)         | Charger reports and live charging progress              | 4008 | PostgreSQL |
| [`wallet-service`](wallet-service/README.md)             | Balances and their history                              | 4009 | PostgreSQL |
| [`payment-service`](payment-service/README.md)           | Plan payments, revenue, commission                      | 4010 | MongoDB    |
| [`subscription-service`](subscription-service/README.md) | Owners' plans                                           | 4011 | PostgreSQL |
| [`chat-service`](chat-service/README.md)                 | Messages between drivers and owners                     | 4012 | MongoDB    |
| [`rabbitmq`](rabbitmq/README.md)                         | Message broker: settings and image                      | 5672 |            |
| `e2e`                                                    | Browser tests                                           |      |            |
| [`deploy`](deploy/README.md)                             | Docker Compose, Kubernetes and Istio                    |      |            |

The services other than the agent are NestJS apps in TypeScript, all laid out alike: a folder for each feature, with its module,
controller, service, `dto/`, `domain/` and `infrastructure/persistence/`. Each service's README has its layout. Outside
production each describes its API at `/docs`.

## Run it with Docker

Needs Docker Engine with Compose 2.24 or later. This starts everything, databases included.

```sh
cp deploy/.env.example deploy/.env    # fill in the values; on a new installation set LEGACY_DATA=none
docker compose up -d --build --wait
docker compose exec ollama ollama pull llama3.2:latest   # once, a few GB; only the assistant needs it
```

Open <http://localhost>. Stop with `docker compose down`. More in [deploy/README.md](deploy/README.md).

## Run it for development

Needs Node.js 24 (20.19 or later works), Python 3.12, MongoDB, PostgreSQL and, for the assistant, [Ollama](https://ollama.com).
Redis and RabbitMQ are optional.

1. **Install.** Every folder is a project of its own.

   ```sh
   npm ci
   for d in client api-gateway auth-service user-service notification-service station-service booking-service \
            charging-service wallet-service payment-service subscription-service chat-service e2e; do
     npm ci --prefix "$d"
   done
   npm run setup --prefix agent-service
   ```

2. **Create the PostgreSQL databases.** Tables are made at startup, and MongoDB makes its own databases.

   ```sh
   for db in booking_db charging_db wallet_db subscription_db; do createdb "$db"; done
   ```

3. **Configure.** Copy `.env.example` to `.env` in the client, the gateway and each service. This does not replace a file that is
   already there:

   ```sh
   for d in client api-gateway *-service; do [ -f "$d/.env" ] || cp "$d/.env.example" "$d/.env"; done
   ```

   Then set the values under [Configuration](#configuration).

4. **Start** everything with `npm run dev` in the root folder, and stop it with `Ctrl+C`. To start only what you need, run
   `npm run dev` in each folder, in its own terminal. Signing in needs `client`, `api-gateway`, `auth-service`, `user-service`
   and `notification-service`.

Open <http://localhost:5173>. To make the first administrator, see [deploy/README.md](deploy/README.md#after-the-first-deployment).

## Configuration

Each `.env.example` explains every setting of its project. These matter most:

| Setting                | Where                                                             | Notes                                                                                       |
| ---------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `JWT_ACCESS_SECRET`    | gateway and every service but the agent                           | Required. The same value everywhere, at least 32 characters                                 |
| `INTERNAL_SERVICE_KEY` | every service but the agent                                       | Required in production. The same value everywhere, at least 32 characters                   |
| `LEGACY_DATA`          | wallet, payment, subscription, booking                            | `none` on a new installation. Until it is set or older data is imported, no money is served |
| `REDIS_URL`            | gateway                                                           | Shares the rate limits between copies of the gateway. Empty: each copy counts for itself    |
| `RABBITMQ_URL`         | user, station, booking, payment, subscription, chat, notification | Sends notices through RabbitMQ. Empty: they go over HTTP                                    |
| `SMTP_*`               | notification                                                      | The mail server that sends verification codes                                               |
| `RAZORPAY_*`           | payment                                                           | Adding money to a wallet. Test keys outside production, live keys in it. Empty: off         |
| `PAYMENTS_SIMULATED`   | wallet and payment                                                | `true` allows test payments. Production refuses it                                          |

Make a secret with:

```sh
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Never commit a `.env` file. Values that start with `NEXT_PUBLIC_` are visible to every visitor, so they must not be secrets.

## Tests and checks

| Command (from the root)    | What it does                                  |
| -------------------------- | --------------------------------------------- |
| `npm run check`            | Lint, formatting, types, and the mesh's files |
| `npm run test:unit`        | Unit tests, no database needed                |
| `npm run test:integration` | Services against real, throwaway databases    |
| `npm run test:e2e`         | Whole journeys in a real browser              |

Integration and browser tests use their own database servers, never the development ones. Set those up first:
[docs/TESTING.md](docs/TESTING.md).

## Deployment

1. **CI** runs on every push and pull request: checks, all tests, the Docker stack, and the service mesh on a throwaway cluster.
2. **Release** runs when CI passes on `main`. It publishes an image for the web app, the gateway, RabbitMQ and each service to
   `ghcr.io`, tagged with the commit and `latest`.
3. **Deployment to a server** is off until the repository variable `DEPLOY_ENABLED` is `true`.

For the server setup, backups and rolling back, see [deploy/README.md](deploy/README.md). For Kubernetes, fill in
`deploy/k8s/secrets.env` from [its example](deploy/k8s/secrets.example.env), then run `deploy/k8s/deploy.sh <image tag>` against
your cluster. It needs `kubectl`, `istioctl` 1.32 and a TLS certificate.

The gateway and the services answer on `/health` (running) and `/ready` (able to work).

## Known limits

- **Money comes in through Razorpay, into wallets only.** Outside production it works with Razorpay's test keys. Production needs
  live keys, which have never been tried here, and there is no refund to a card or bank account from EV Spot: use Razorpay's
  dashboard, and note that it does not take the money out of the wallet. See
  [payment-service/README.md](payment-service/README.md#adding-money-with-razorpay).
- **Live updates and the services' own rate limits are kept in memory**, so run one copy of each service. The gateway and the web
  app can run in several.
- **The Docker Compose deployment uses one server** and is down for a few seconds during an update.

## More documentation

- [docs/TESTING.md](docs/TESTING.md): how to run and write tests
- [deploy/README.md](deploy/README.md): Docker, deployment, chargers, rolling back
- [docs/design/PAYMENT-DESIGN.md](docs/design/PAYMENT-DESIGN.md): how money moves, and what happens when something fails half way
- [docs/design/GROUNDEDCO-DESIGN.md](docs/design/GROUNDEDCO-DESIGN.md): the visual design reference
