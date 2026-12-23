# EV Spot: CI/CD and deployment

## The pipeline

| Workflow      | When                          | What it does                                                                                                                                                                                                  |
| ------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`      | every push and pull request   | lint, format, typecheck, unit, integration, coverage, end-to-end, image smoke test                                                                                                                            |
| `release.yml` | after CI passes on `main`     | publishes `-server`, `-auth`, `-user`, `-notification`, `-station`, `-booking`, `-charging`, `-wallet`, `-payment`, `-subscription`, `-chat`, `-agent` and `-web` images to `ghcr.io`, tagged with the commit |
| `release.yml` | same run, if deployment is on | backs up the database and deploys that commit over SSH                                                                                                                                                        |

Publishing needs no setup. Deployment stays off until you complete the steps below.

## Running the stack locally

With Docker Engine and Compose 2.24 or later, from the repository root:

```sh
cp deploy/.env.example deploy/.env    # then fill in the values; never commit it
docker compose config --quiet         # check the configuration
docker compose up -d --build --wait   # web, server, the services, MongoDB and Ollama
docker compose exec ollama ollama pull llama3.2:latest   # once; a few GB
```

The web app is on `http://localhost` (set `HTTP_PORT` to move it) and the agent also on `http://127.0.0.1:4002`
(`/health` is liveness, `/ready` also checks MongoDB, the EV Spot server and the model). Containers reach each other by
service name (`mongo`, `server`, `auth`, `user`, `notification`, `station`, `booking`, `charging`, `wallet`, `payment`, `subscription`, `chat`, `agent`, `ollama`), never `localhost`.

The agent can run by itself, with its database: `docker compose up -d --build --wait agent mongo`. It is then live but not
ready, until `server`, `auth`, `user` and `ollama` are up too (or `OLLAMA_URL` names a model server elsewhere). Compose still needs the
required values in `deploy/.env`.

Stop with `docker compose down`. The database, the model and Caddy's certificates stay in named volumes;
`docker compose down -v` deletes them.

## Turning deployment on

1. **A Linux server (x86-64)** with Docker Engine and the Compose plugin, ports 80 and 443 open, a domain pointing at it,
   and enough memory for the model (8 GB is a sensible minimum). Use a user that may run `docker`.
2. **A deploy key.** `ssh-keygen -t ed25519 -f evspot_deploy -N ""`, and append `evspot_deploy.pub` to that user's
   `~/.ssh/authorized_keys`.
3. **Settings on the server.** Create `~/evspot/.env` from [.env.example](.env.example), then `chmod 600 ~/evspot/.env`.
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

## Moving to the booking service

Once, when a deployment that already has bookings first gets the booking service: the deployment starts it and the new
server together, and earlier bookings stay in the server's database until they are copied. Until then their drivers and
owners cannot see them; the booking fees held for them are not touched. From a checkout that can reach the server's
MongoDB (as above):

```sh
cd booking-service && npm ci
export SOURCE_MONGODB_URI=mongodb://127.0.0.1:<tunnel port>/evspot MONGODB_URI=mongodb://127.0.0.1:<tunnel port>/booking_db
npm run import:server              # says what it would do
npm run import:server -- --apply   # does it
```

Back up the database first. Rolling back to a version without the booking service is not tested: that server would treat
the copies of newer bookings as its own records.

## Moving to the wallet service

Once, when a deployment that already has wallets first gets the wallet service. Balances and their history stay in the
server's database until they are copied, and **until then nothing that touches money works**: the wallet pages, booking
and paying, refunds and plan purchases answer "unavailable" (503). Plan to do this straight after the deployment. From a
checkout that can reach the server's MongoDB (as above):

```sh
cd wallet-service && npm ci
export SOURCE_MONGODB_URI=mongodb://127.0.0.1:<tunnel port>/evspot MONGODB_URI=mongodb://127.0.0.1:<tunnel port>/wallet_db
npm run import:server              # says what it would do
npm run import:server -- --apply   # does it
```

Back up the database first. The server's `wallets` and `wallet_transactions` are left as they were, but nothing writes
them any more. Rolling back to a version without the wallet service is not tested, and that version would use the old
balances: everything paid, refunded or earned since the copy would be missing from them.

## Moving to the payment service

Once, when a deployment that already has owners' plans first gets the payment service. Plan payments, revenue and commission
stay in the server's database until they are copied, and **until then** the payment service answers "unavailable" (503): no
plan can be paid for and no commission recorded. The plans themselves are the subscription service's (see below). Plan to do this straight after the deployment (and after the wallets, if those move too). From a checkout that
can reach the server's MongoDB (as above):

```sh
cd payment-service && npm ci
export SOURCE_MONGODB_URI=mongodb://127.0.0.1:<tunnel port>/evspot MONGODB_URI=mongodb://127.0.0.1:<tunnel port>/payment_db
npm run import:server              # says what it would do
npm run import:server -- --apply   # does it
```

Back up the database first. The server's collections are left as they were, but nothing writes them any more. Rolling back
to a version without the payment service is not tested, and that version would miss every plan bought and all commission
taken since the copy. If `PAYMENT_GATEWAY_SECRET` was set in `server.env`, move it to `payment.env`.

## Moving to the subscription service

Once, when a deployment that already has owners' plans first gets the subscription service. Until the plans are copied into
`subscription_db`, **nobody can book**: the service answers "unavailable" (503), so the server cannot tell which owners have a
live plan. Plan to do this straight after the deployment (after the payment service's import, if both are new).

Copy from the database that has the plans now: `payment_db` if the payment service has been running, otherwise the server's
`evspot`. From a checkout that can reach MongoDB (as above):

```sh
cd subscription-service && npm ci
export SOURCE_MONGODB_URI=mongodb://127.0.0.1:<tunnel port>/payment_db MONGODB_URI=mongodb://127.0.0.1:<tunnel port>/subscription_db
npm run import:server              # says what it would do
npm run import:server -- --apply   # does it
```

Back up the databases first. The source's collections are left as they were, but nothing writes them any more. Rolling back
to a version without the subscription service is not tested, and that version would miss every plan chosen, bought or
cancelled since the copy.

## Connecting a charger

A charger (or the adapter in front of one) reports to `https://<your domain>/api/charger/start`, `/meter` and `/stop`,
with its key in the `x-evspot-charger-key` header. Without one, station owners keep entering the energy by hand. Make a key
from a checkout that can reach the `mongo` container (as above); see [charging-service/README.md](../charging-service/README.md):

```sh
cd charging-service && npm ci
MONGODB_URI=mongodb://127.0.0.1:<tunnel port>/charging_db npm run charger -- register <stationId> <chargerIndex>
```

## Rolling back

Actions → Release → Run workflow, with the full SHA of an earlier published commit. Read "Rolling out" in
[PAYMENT-DESIGN.md](../PAYMENT-DESIGN.md) first: some older versions must not run against newer data.

## Limits

- One host: a deployment has a few seconds of downtime.
- MongoDB runs without a password, reachable only from the containers. For more isolation, or for backups that leave the
  machine, use a managed database.
- Backups are written to `~/evspot/backups` on the same server (the newest 10 are kept).
