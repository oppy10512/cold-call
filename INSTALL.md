# Cold Call Dialer — Install on Northflank

This folder is the complete, install-ready package. Nothing else needs to be
built or assembled: app source, Dockerfile, and the first-run seed (the same
305 Dental Supply USA companies) are all in here. Follow the steps top to
bottom.

## What you're installing

- A single Bun server that serves the dialer UI and its action endpoints
  (`POST /actions`) from one process.
- Data in one SQLite file, path set by `DATABASE_PATH`.
- Listens on port **8080**. Health check: `GET /healthz` → `{ ok: true }`.
- First boot on an empty database seeds all **305 companies** automatically.
- The HubSpot key is **not** in this package. After install, paste it into
  the dialer's own HubSpot Sync panel (top of the app) — same as in Muse.

## Step 1 — Push this folder to a GitHub repo

1. Brian creates a new **empty private repo** on GitHub (e.g. `cold-call-dialer`).
   Muse's GitHub connector cannot create repos, so this one step is his.
2. Push the contents of this folder to that repo — the files at the top level
   of the repo must be `Dockerfile`, `package.json`, `server/`, `client/`,
   `drizzle/`, etc. (i.e. push the folder's contents, not the folder itself).
3. No base64/decode step is needed — every file ships as a plain file
   (the only binary is the 16K `icon.webp`).

## Step 2 — Create the Northflank service

In the Northflank **Default project**:

1. **Add service → Build service** (build from Git repository).
2. Connect/select the repo from Step 1, branch `main`.
3. Build type: **Dockerfile** (Northflank detects the `Dockerfile` at the
   repo root — no build command or custom settings needed).
4. Name it e.g. `cold-call-dialer`.
5. **Port: 8080** (HTTP). This is the port the container exposes.
6. Plan/instance: the free-plan compute size is fine (same class as the
   dental-supply-usa service).

Per Brian's Dec 9 direction, this service goes in the slot freed by removing
the **oppenheimer-aerospace** service, so it runs alongside
**dental-supply-usa**. Deleting the Aerospace service is a separate,
deliberate step in the Northflank console — do it only when Brian confirms.

## Step 3 — Set environment variables

On the new service, set:

| Variable | Value | Notes |
|---|---|---|
| `PORT` | `8080` | The Dockerfile already defaults to 8080; set it explicitly so Northflank routing and the app agree. |
| `DATABASE_PATH` | `./data/dialer.db` | No-volume setup (see Step 4). If a volume is mounted at `/data`, use `/data/dialer.db` instead. |

No other env vars are required. Do **not** put the HubSpot key in an env
var or in the repo — it goes in the app's HubSpot panel after install.

## Step 4 — Storage (read before first deploy)

Northflank's free plan allows only **one volume**, and it is currently
attached to **dental-supply-usa**. So the dialer launches **without** a
persistent volume:

- ✅ Works fine day to day while the service stays up.
- ⚠️ On every redeploy/restart, the database resets: the app re-seeds the
  305 companies on first boot, and a HubSpot re-sync pulls company data
  back — but **call logs, company statuses / last-called stamps, email
  logs, and the saved HubSpot token are lost** and the key must be pasted
  again. (Call outcomes pushed to HubSpot as notes at log time are the
  only off-box copy.)
- Recommendation: run it without a volume to start; if the dialer becomes
  daily-use, move the volume decision up — either upgrade the Northflank
  plan for a second volume, or accept re-seed + re-sync on redeploys.
  Brian's call, not a blocker for install.

## Step 5 — Deploy and verify

1. Create/deploy the service and wait for the build to finish.
2. Open the service URL and check the health endpoint:
   `https://<service-url>/healthz` → should return `{ "ok": true, ... }`.
3. Open `https://<service-url>/` — the dialer loads with **305 companies**,
   all status "new", 164 with email on file.
4. Paste the HubSpot service key into the app's **HubSpot Sync panel**
   (top of the app) and run a sync.
5. Brian's own tap-through on the live URL is the final check — tap-to-call,
   log a test call, confirm it sticks.

## Local smoke test (optional, before pushing)

Requires Bun 1.3+:

```sh
bun install
bun run build
PORT=8080 DATABASE_PATH=./data/dialer.db bun run server/src/index.ts
# then: curl http://localhost:8080/healthz
```

## Notes

- Redeploys: edit the pristine source in `~/workspace/dialer-standalone/`,
  copy the changed files over this deploy folder, push, and Northflank
  rebuilds — the service URL stays the same.
- The Muse artifact version of the dialer is untouched by this install;
  both keep working independently.
