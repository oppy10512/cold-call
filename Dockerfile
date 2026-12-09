# Cold Call Dialer — standalone (Brian's Dental Supply USA cold-call app)
#
# Single-container build: installs dependencies, builds the React client,
# and runs the HTTP server (server/src/index.ts), which serves the client
# and the /actions API from one process. All app files are plain files —
# the only binary in the repo is the 16K icon.webp, so there is no
# base64 decode step (unlike the Dental Supply USA deploy).
#
# Northflank: build from this Dockerfile, expose port 8080 (or set PORT).
# Data note: attach a persistent volume and set DATABASE_PATH to a file on
# it (e.g. /data/dialer.db) so call logs, statuses, and the saved HubSpot
# token survive restarts/redeploys. Without a volume the app still runs —
# it re-seeds the 305 companies on first boot — but anything logged since
# the last deploy is lost and the HubSpot key must be pasted again.

FROM oven/bun:1.3 AS build
WORKDIR /app
COPY package.json bun.lock* bunfig.toml ./
RUN bun install --frozen-lockfile || bun install
COPY . .
RUN bun run build

FROM oven/bun:1.3-slim
WORKDIR /app
ENV NODE_ENV=production
# Northflank injects PORT; 8080 is the local/default fallback.
ENV PORT=8080
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/client/dist ./client/dist
COPY --from=build /app/server ./server
COPY --from=build /app/drizzle ./drizzle
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD bun -e "const r = await fetch('http://127.0.0.1:' + (process.env.PORT ?? 8080) + '/healthz'); process.exit(r.ok ? 0 : 1)"
CMD ["bun", "run", "server/src/index.ts"]
