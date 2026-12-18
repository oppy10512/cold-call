// Standalone SQLite layer — replaces the Hatch runtime's injected ctx.db.
//
// - Database file path comes from the DATABASE_PATH env var and defaults to
//   ./data/dialer.db (relative to the process working directory).
//   On Northflank, point DATABASE_PATH at a file on the persistent volume,
//   e.g. DATABASE_PATH=/data/dialer.db, so contact-form inquiries
//   and site settings survive restarts/redeploys.
// - Tables are created from the app's own Drizzle migration files in
//   ../../drizzle/ the first time the server boots (and verified on every
//   boot). Already-existing tables are left untouched, so restarts keep data.

import { Database } from "bun:sqlite";
import { drizzle, type BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import * as schema from "./schema";

export const DATABASE_PATH = process.env.DATABASE_PATH ?? "./data/dialer.db";

function applyMigrations(sqlite: Database): void {
  const dir = join(import.meta.dir, "..", "..", "drizzle");
  if (!existsSync(dir)) return;
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const sql = readFileSync(join(dir, file), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) {
      const trimmed = stmt.trim();
      if (!trimmed) continue;
      try {
        sqlite.exec(trimmed);
      } catch (err) {
        // Re-running migrations on an existing database is expected:
        // CREATE TABLE for a table that already exists is a no-op for us.
        const msg = err instanceof Error ? err.message : String(err);
        if (!/already exists|duplicate column/i.test(msg)) throw err;
      }
    }
  }
}

let cached: BunSQLiteDatabase<typeof schema> | null = null;

export function getDb(): BunSQLiteDatabase<typeof schema> {
  if (cached) return cached;
  const dir = dirname(DATABASE_PATH);
  if (dir && dir !== ".") mkdirSync(dir, { recursive: true });
  const sqlite = new Database(DATABASE_PATH, { create: true });
  sqlite.exec("PRAGMA journal_mode = WAL;");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  applyMigrations(sqlite);
  cached = drizzle(sqlite, { schema });
  return cached;
}
