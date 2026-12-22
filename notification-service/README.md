# notification-service

EV Spot notifications and email: the notices a person sees in the app (stored 24 hours), and the emails other services
write (sign-up and password codes). A Next.js app that serves only an API, with the same layers as the other services.
Its own database: `notification_db`.

## Run it

```sh
npm install
cp .env.example .env     # JWT_ACCESS_SECRET must be the same as in the other services
npm run dev              # http://localhost:4005
```

In development without `SMTP_HOST`, every email (with its code) is printed to this service's terminal.

| Command                              | What it does                                                           |
| ------------------------------------ | ---------------------------------------------------------------------- |
| `npm run build` then `npm start`     | the production server                                                  |
| `npm test`                           | unit and integration tests (needs the throwaway MongoDB on port 27018) |
| `npm run typecheck` / `npm run lint` | types / ESLint                                                         |

## API

| Method | Path                                                           | Who                                                                                 |
| ------ | -------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| GET    | `/user/notifications`                                          | the signed-in person: the newest 30 and the unread count                            |
| PATCH  | `/user/notifications/read-all`, `/user/notifications/:id/read` | the signed-in person, their own only                                                |
| POST   | `/internal/notifications`                                      | the server's outbox, with `x-evspot-service-key`: stored once per `key`             |
| POST   | `/internal/emails`                                             | the auth service: sends one email; 502 when the mail server fails                   |
| GET    | `/user/notifications/stream?session=`                          | the signed-in person: the live stream (Server-Sent Events), an event per new notice |
| GET    | `/health`, `/ready`                                            | alive; alive and connected to the database                                          |

## How it works with the other services

- **Server.** Saves every notice (booking confirmed, charging started, account blocked, ...) to its own outbox first, then
  hands it here. One that does not get here (this service was down) is handed over again later, waiting longer after each
  failure. The outbox id is the `key`, so a repeat is stored once.
- **Auth service.** Writes its emails and sends them through here, so only this service has the mail server's settings.
- **User service.** Asked on every signed-in request whether the account still exists and is not blocked.

## Live updates

`GET /user/notifications/stream` is a Server-Sent Events stream. It sends `ready` when it opens, then a `notification`
event (`{ type, title, createdAt }`) each time a notice is stored for that person (a repeat of a stored notice is not
sent again). The web app then reloads the list, and the pages that show bookings and walk-ins reload theirs, so an owner
sees a new booking at once.

- The session is named in `?session=`, because the browser's EventSource cannot set headers. The cookie still decides.
- A comment line every 25 seconds keeps proxies from closing a quiet stream. A stream ends after 5 minutes and the browser
  opens a new one, so the session and a block are checked again well before the 15-minute access token runs out. A refused
  stream (expired cookie) makes the web app load the list through the API, which refreshes the cookie, then try again.
- At most 5 streams per person: the oldest is closed when another opens. While the stream is down, the web app polls.
- The gateway does not compress it (see client/Caddyfile).
- **One instance only.** Streams are held in this process's memory. To run several, publish each notice through Redis
  (or MongoDB change streams) so every instance hears it.

## What is not here yet

- **Email retries.** A failed email is reported to the auth service, which tells the person to ask for the code again.
