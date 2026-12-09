# Cold Call Dialer — standalone

Brian's **Cold Call Dialer** for Dental Supply USA — the 305-practice
prospect list with tap-to-call via Google Voice, the implant & bone-graft
pitch on the call screen, call/email logging, and HubSpot sync — as a fully
self-hostable app. This is the standalone conversion of the app that
originally ran on the Muse/Hatch runtime (`@hatch/space-sdk` with a
runtime-injected database). That runtime tie-in was the only thing keeping
it inside Muse; this version replaces it with its own HTTP server and its
own SQLite database, and runs anywhere Bun (or Docker) runs — including
Northflank.

Everything from the original is here: the call queue with statuses and
stats, Add Prospect + CSV import with duplicate skipping, Export for
HubSpot, the Send All Gmail walk-through, and the HubSpot panel — paste a
HubSpot private-app/service key in the app and it syncs companies both
ways (new prospects and logged calls push to HubSpot live; Sync pulls
HubSpot's companies back in).

Seed data: a fresh database seeds itself on first run with the 305
companies exactly as exported from the live app on Dec 9, 2026 (all
statuses "new", no calls logged yet — the same state the app was in).
The HubSpot key is **not** baked in: paste it in the app's HubSpot panel
after deploying, same as in Muse.

## Run it locally

Requires [Bun](https://bun.sh) 1.3+.

```sh
bun install
bun run build        # generates form-field data + builds the client
bun run start        # serves on PORT (default 3000)
```

Data lives in a single SQLite file. Path comes from `DATABASE_PATH`
(default `./data/dialer.db`):

```sh
DATABASE_PATH=/data/dialer.db PORT=8080 bun run start
```

Health check: `GET /healthz` → `{ ok: true, service: "cold-call-dialer" }`.

## Run it in Docker

```sh
docker build -t cold-call-dialer .
docker run -p 8080:8080 -v dialer-data:/data -e DATABASE_PATH=/data/dialer.db cold-call-dialer
```

## Persistence — read this before hosting

Without a persistent volume, the database lives in the container and is
wiped on every redeploy/restart: the app re-seeds the 305 companies, but
call outcomes, statuses, added prospects, and the saved HubSpot key are
lost (re-paste the key, and a HubSpot sync pulls HubSpot-side companies
back). For real daily use, mount a volume and point `DATABASE_PATH` at it.
