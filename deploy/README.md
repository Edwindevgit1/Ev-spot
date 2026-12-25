# EV Spot: CI/CD and deployment

## The pipeline

| Workflow      | When                          | What it does                                                                                                                                                                                       |
| ------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`      | every push and pull request   | lint, format, typecheck, unit, integration, coverage, end-to-end, image smoke test                                                                                                                 |
| `release.yml` | after CI passes on `main`     | publishes `-auth`, `-user`, `-notification`, `-station`, `-booking`, `-charging`, `-wallet`, `-payment`, `-subscription`, `-chat`, `-agent` and `-web` images to `ghcr.io`, tagged with the commit |
| `release.yml` | same run, if deployment is on | backs up the database and deploys that commit over SSH                                                                                                                                             |

Publishing needs no setup. Deployment stays off until you complete the steps below.

## Running the stack locally

With Docker Engine and Compose 2.24 or later, from the repository root:

```sh
cp deploy/.env.example deploy/.env    # then fill in the values; never commit it
docker compose config --quiet         # check the configuration
docker compose up -d --build --wait   # web, the services, MongoDB, PostgreSQL and Ollama
docker compose exec ollama ollama pull llama3.2:latest   # once; a few GB
```

The web app is on `http://localhost` (set `HTTP_PORT` to move it) and the agent also on `http://127.0.0.1:4002`
(`/health` is liveness, `/ready` also checks the database, the services it calls and the model). Containers reach each other by
service name (`mongo`, `postgres`, `auth`, `user`, `notification`, `station`, `booking`, `charging`, `wallet`, `payment`, `subscription`, `chat`, `agent`, `ollama`), never `localhost`.

The agent can run by itself, with its database: `docker compose up -d --build --wait agent mongo`. It is then live but not
ready, until `auth`, `user`, `station`, `booking`, `wallet` and `ollama` are up too (or `OLLAMA_URL` names a model server elsewhere). Compose still needs the
required values in `deploy/.env`.

Stop with `docker compose down`. The database, the model and Caddy's certificates stay in named volumes;
`docker compose down -v` deletes them.

## Turning deployment on

1. **A Linux server (x86-64)** with Docker Engine and the Compose plugin, ports 80 and 443 open, a domain pointing at it,
   and enough memory for the model (8 GB is a sensible minimum). Use a user that may run `docker`.
2. **A deploy key.** `ssh-keygen -t ed25519 -f evspot_deploy -N ""`, and append `evspot_deploy.pub` to that user's
   `~/.ssh/authorized_keys`.
3. **Settings on the server.** Create `~/evspot/.env` from [.env.example](.env.example), then `chmod 600 ~/evspot/.env`.
   A server that was set up before RabbitMQ was added needs `RABBITMQ_PASSWORD` in it before the next deployment.
   On a new installation set `LEGACY_DATA=none`: without it the wallet, payment and subscription services wait for an import
   and answer "unavailable" (503).
4. **In GitHub**, Settings → Environments → `production`, add the secrets:

   | Secret               | Value                                                              |
   | -------------------- | ------------------------------------------------------------------ |
   | `DEPLOY_HOST`        | the server's address                                               |
   | `DEPLOY_USER`        | the user from step 1                                               |
   | `DEPLOY_SSH_KEY`     | the contents of `evspot_deploy` (the private key)                  |
   | `DEPLOY_KNOWN_HOSTS` | the output of `ssh-keyscan <server>`, after checking it is correct |

5. **In Settings → Secrets and variables → Actions → Variables**, add `DEPLOY_ENABLED` = `true`. Optional:
   `VITE_GOOGLE_CLIENT_ID` and `VITE_GOOGLE_MAPS_API_KEY` (public values, compiled into the web app).

To approve each deployment by hand, add yourself as a required reviewer on the `production` environment.

## After the first deployment

Create the administrator. The production images do not include the admin scripts yet, so run them from a checkout of
this repository that can reach the server's MongoDB (for example through an SSH tunnel to the `mongo` container) and the
user service:

```sh
cd auth-service
read -rsp "Admin password (12+ characters): " ADMIN_PASSWORD && export ADMIN_PASSWORD && echo
MONGODB_URI=mongodb://127.0.0.1:<tunnel port>/auth_db USER_SERVICE_URL=<user service address> \
  ADMIN_EMAIL=you@example.com ADMIN_NAME="Your Name" npm run admin:create
unset ADMIN_PASSWORD
```

`INTERNAL_SERVICE_KEY` and `JWT_ACCESS_SECRET` must be the production values. Then make them a super admin with
`npm run superadmin:grant -- you@example.com` in `user-service/` (with `MONGODB_URI` pointing at `user_db`).

## Moving off the EV Spot server

Earlier releases had one server (database `evspot`) beside the services. It is gone: every page and API is
now a service's own, and each service has its own database. A new installation has nothing to do here.

A deployment that ran the old server still holds data in `evspot` that has to be copied once. Nothing in `evspot` is
changed or deleted by copying, and each command can be run again. Until then:

| Service      | What is still in `evspot`                        | Until it is copied                                                                |
| ------------ | ------------------------------------------------ | --------------------------------------------------------------------------------- |
| station      | favorites (and stations, if never copied)        | drivers do not see their favorites                                                |
| user         | cars, and account notices not yet delivered      | drivers do not see their cars                                                     |
| wallet       | wallets and their history, if never copied       | nothing that touches money works (503)                                            |
| payment      | plan payments, revenue, commission, if not moved | no plan can be paid for and no commission recorded (503)                          |
| subscription | owners' plans, if not moved                      | nobody can book (503)                                                             |
| booking      | bookings and walk-ins, if never copied           | their drivers and owners cannot see them; the fees held for them are not returned |

Deploy with `LEGACY_DATA` empty in `.env`, then run the imports straight away, in the order of the table. A service that
was already copied by an earlier release says so and changes nothing. From a checkout of this repository that can reach
the server's MongoDB (as above), **after backing up every database**:

```sh
export TUNNEL=mongodb://127.0.0.1:<tunnel port>
export PG=postgresql://evspot:<password>@127.0.0.1:<postgres tunnel port>
(cd station-service && npm ci && SOURCE_MONGODB_URI=$TUNNEL/evspot MONGODB_URI=$TUNNEL/station_db npm run import:server)
(cd user-service && npm ci && SOURCE_MONGODB_URI=$TUNNEL/evspot MONGODB_URI=$TUNNEL/user_db npm run import:server)
(cd wallet-service && npm ci && SOURCE_MONGODB_URI=$TUNNEL/evspot DATABASE_URL=$PG/wallet_db npm run import:server)
(cd payment-service && npm ci && SOURCE_MONGODB_URI=$TUNNEL/evspot MONGODB_URI=$TUNNEL/payment_db npm run import:server)
(cd subscription-service && npm ci && SOURCE_MONGODB_URI=$TUNNEL/evspot DATABASE_URL=$PG/subscription_db npm run import:server)
(cd booking-service && npm ci && SOURCE_MONGODB_URI=$TUNNEL/evspot DATABASE_URL=$PG/booking_db npm run import:server)
```

Each command only says what it would do. Read it, then run it again with `-- --apply` to copy.

**None of these commands copies accounts or passwords.** Those have been `user_db` and `auth_db` since the user and auth
services were split out. An account that exists only in `evspot`, from before that, cannot sign in, and what is copied
for it (cars, wallet, bookings) stays out of reach until it can.

- **Subscription:** if the payment service has been running with its own plans, the source is `$TUNNEL/payment_db`, where
  they are newer, not `evspot`.
- **User:** sending the notices needs `NOTIFICATION_SERVICE_URL` and the production `INTERNAL_SERVICE_KEY`.
- `PAYMENT_GATEWAY_SECRET` set in `server.env` moves to `payment.env`; `OSRM_URL` and `OSRM_WALKING_URL` move to
  `station.env`. `CLIENT_URL` is no longer read.
- Rolling back to a release with the server is not tested: that server would not see anything written since the copy.

The money report the server used to print is now `npm run reconcile:report` in `payment-service/` (read only).

## Moving from the MongoDB versions of four services

The wallet, subscription, charging and booking services keep their data in PostgreSQL. An installation that ran them on
MongoDB sets `POSTGRES_PASSWORD` in `.env`, keeps `LEGACY_DATA` empty, and after deploying copies each one's former
database, as above (first without, then with `-- --apply`):

```sh
(cd wallet-service && npm ci && SOURCE_MONGODB_URI=$TUNNEL/wallet_db DATABASE_URL=$PG/wallet_db npm run import:server)
(cd subscription-service && npm ci && SOURCE_MONGODB_URI=$TUNNEL/subscription_db DATABASE_URL=$PG/subscription_db npm run import:server)
(cd booking-service && npm ci && SOURCE_MONGODB_URI=$TUNNEL/booking_db DATABASE_URL=$PG/booking_db npm run import:server)
```

`LEGACY_DATA=none` here would serve empty wallets and, in booking, give back the fees of bookings not yet copied. The
charging service has no import: register each charger again. Its earlier energy records stay in MongoDB.

## Connecting a charger

A charger (or the adapter in front of one) reports to `https://<your domain>/api/charger/start`, `/meter` and `/stop`,
with its key in the `x-evspot-charger-key` header. Without one, station owners keep entering the energy by hand. Make a key
from a checkout that can reach the `mongo` container (as above); see [charging-service/README.md](../charging-service/README.md):

```sh
cd charging-service && npm ci
DATABASE_URL=postgresql://evspot:<password>@127.0.0.1:<postgres tunnel port>/charging_db npm run charger -- register <stationId> <chargerIndex>
```

## Watching a Kubernetes deployment

`k8s/deploy.sh` also installs what watches the services. It is on Kubernetes only: the Docker Compose stack has none of it.

| What    | Tool                                                                          | Kept   |
| ------- | ----------------------------------------------------------------------------- | ------ |
| Metrics | Prometheus, fed by the mesh's proxies and kube-state-metrics                  | 7 days |
| Logs    | Loki, fed by Alloy                                                            | 7 days |
| Traces  | Tempo, fed by the mesh's proxies (5% of requests, `TRACE_PERCENT` changes it) | 7 days |
| Alerts  | Raised by Prometheus and Loki, sent on by Alertmanager                        |        |

To look, run `kubectl -n evspot port-forward deploy/grafana 3000` and open http://localhost:3000. The **EV Spot** dashboard
shows traffic, errors and response times, and searches the logs. Every log line written while a request is handled carries
its `requestId` (the `x-request-id` of the response) and, in the cluster, its `traceId`: paste either into the dashboard's
search box. A trace id in a log line opens the trace, and a span opens its log lines.

| Alert                                              | Means                                                                           |
| -------------------------------------------------- | ------------------------------------------------------------------------------- |
| `ServiceDown`, `DatabaseDown`, `ServiceRestarting` | A service or database has no ready pod, or keeps restarting                     |
| `ErrorsRising`                                     | More than 1 in 20 answers of a service is a server error                        |
| `ServiceUnreachable`, `CircuitBreakerOpen`         | Calls between services do not arrive                                            |
| `PaymentStuck`, `PaymentSweepFailing`              | Money could not be moved: run `npm run obligations:report` in `booking-service` |
| `DeadLetter`                                       | A notice was set aside: see [rabbitmq/README.md](../rabbitmq/README.md)         |
| `MonitoringBlind`                                  | Prometheus cannot see which pods are ready                                      |

**Alerts are sent nowhere until you say where.** Copy `k8s/base/observability/alertmanager.yml` to `k8s/alertmanager.yml`,
fill in an email or Slack receiver, and run `deploy.sh` again. Until then they are only listed, in Grafana under Alerting.

Grafana has no password, and Loki, Tempo and Prometheus have none either. None is reachable from outside the cluster, but
whatever runs inside it can read them. Logs, traces and metrics are lost when their pod is replaced.

## Rolling back

Actions → Release → Run workflow, with the full SHA of an earlier published commit. Read "Rolling out" in
[PAYMENT-DESIGN.md](../PAYMENT-DESIGN.md) first: some older versions must not run against newer data.

## Limits

- One host: a deployment has a few seconds of downtime.
- MongoDB runs without a password; it, PostgreSQL and RabbitMQ are reachable only from the containers. For more isolation, or for backups that leave the
  machine, use a managed database.
- Backups are written to `~/evspot/backups` on the same server (the newest 10 of each database
  server are kept).
