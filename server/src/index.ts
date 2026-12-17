// Cold Call Dialer — standalone HTTP server.
//
// Replaces the Muse/Hatch space runtime entirely:
// - Listens on PORT (env, default 3000) on 0.0.0.0.
// - Serves the built React client from client/dist (SPA fallback to
//   index.html — the app routes between its pages in client state).
// - Implements the space "actions" RPC protocol the client already speaks:
//     POST /actions  { action: string, args: object }
//     -> 200 { data: <handler result> }
//     -> 4xx/5xx { error: { message: string } }
//   Request arguments are validated (and defaults applied) with the same
//   Zod request schemas the original runtime enforced.
// - Data lives in its own SQLite file (see db.ts / DATABASE_PATH).
// - ctx.agent.spawnTask exists only to satisfy the Ctx shape the actions
//   were written against; no dialer action calls it, so the stub simply
//   reports failure if anything ever does.

import { existsSync, readFileSync } from "node:fs";
import { join, normalize } from "node:path";
import { Actions } from "./actions";
import { getDb, DATABASE_PATH } from "./db";
import type { Ctx } from "./sdk";

const PORT = Number(process.env.PORT ?? 3000);
const DIST = join(import.meta.dir, "..", "..", "client", "dist");

const ctx: Ctx = {
  db: (() => getDb()) as Ctx["db"],
  invalidateQueries: () => {},
  agent: {
    spawnTask: async () => ({
      ok: false as const,
      error:
        "No agent channel on the standalone host.",
    }),
  },
};

// Warm the database at boot so migration problems fail fast and loudly.
getDb();
console.log(`[dialer] database ready at ${DATABASE_PATH}`);

async function handleAction(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: { message: "Request body was not valid JSON." } }, { status: 400 });
  }
  const { action, args } = (body ?? {}) as { action?: unknown; args?: unknown };
  if (typeof action !== "string" || !(action in Actions)) {
    return Response.json({ error: { message: `Unknown action: ${String(action)}` } }, { status: 404 });
  }
  const spec = Actions[action as keyof typeof Actions];
  const parsed = spec.request.safeParse(args ?? {});
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const message = first
      ? `Invalid arguments for ${action}: ${first.path.join(".") || "args"} — ${first.message}`
      : `Invalid arguments for ${action}.`;
    return Response.json({ error: { message } }, { status: 400 });
  }
  try {
    const data = await spec.handler(ctx as never, parsed.data as never);
    return Response.json({ data });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[dialer] action ${action} failed:`, err);
    // Handler-thrown errors in this app are user-facing sentences. The client
    // shows them verbatim for sub-502 statuses, exactly as it did on the
    // Hatch runtime.
    return Response.json({ error: { message } }, { status: 400 });
  }
}

function serveStatic(pathname: string): Response {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const filePath = normalize(join(DIST, rel));
  if (filePath.startsWith(DIST) && existsSync(filePath)) {
    return new Response(Bun.file(filePath));
  }
  // SPA fallback: every page of the app is a client-side view.
  const index = join(DIST, "index.html");
  if (existsSync(index)) return new Response(Bun.file(index));
  return new Response("Client not built. Run: bun run build", { status: 503 });
}


// Catalog PDFs, served for the email attach step. Stored base64 (the
// GitHub snapshot push is UTF-8 only) and decoded on request; download
// filename is Brian's exact Alta-order name.
const CATALOG_FILES: Record<string, string> = {
  "1": "Dental Supply USA sp - AlloBone Plus Special Pricing.pdf",
  "2": "Dental Supply USA Catalog full 2026.pdf",
  "3": "Implant-catalog.pdf",
};
function serveCatalog(id: string): Response {
  const name = CATALOG_FILES[id];
  if (!name) return new Response("Not found", { status: 404 });
  const b64Path = join(import.meta.dir, "..", "catalogs", `catalog-${id}.b64`);
  if (!existsSync(b64Path)) return new Response("Catalog missing", { status: 500 });
  const bytes = Buffer.from(readFileSync(b64Path, "utf8"), "base64");
  return new Response(bytes, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Content-Length": String(bytes.length),
    },
  });
}

const server = Bun.serve({
  port: PORT,
  hostname: "0.0.0.0",
  idleTimeout: 120,
  async fetch(req) {
    const url = new URL(req.url);
    const catalogMatch = url.pathname.match(/^\/catalogs\/([123])$/);
    if ((req.method === "GET" || req.method === "HEAD") && catalogMatch) {
      return serveCatalog(catalogMatch[1] as string);
    }
    if (url.pathname === "/healthz") {
      return Response.json({ ok: true, service: "cold-call-dialer" });
    }
    if (req.method === "POST" && (url.pathname === "/actions" || url.pathname === "/actions/")) {
      return handleAction(req);
    }
    if (req.method === "GET" || req.method === "HEAD") {
      return serveStatic(url.pathname);
    }
    return new Response("Not found", { status: 404 });
  },
});

console.log(`[dialer] listening on http://0.0.0.0:${server.port} (PORT=${PORT})`);
