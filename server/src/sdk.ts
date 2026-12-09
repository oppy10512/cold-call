// Standalone replacement for the server-side surface of `@hatch/space-sdk`.
//
// The original Cold Call Dialer server was written against the Muse/Hatch
// space runtime: `defineAction` from `@hatch/space-sdk`, and a runtime-injected
// `ctx.db()` / `ctx.invalidateQueries()` / `ctx.agent.spawnTask()`. This module
// provides the same shapes locally so `actions.ts` runs unchanged (apart from
// its import line) on any host with Bun.
//
// - `defineAction(spec)` simply returns the spec object; the HTTP server in
//   `server/src/index.ts` reads `request` / `response` / `handler` off it.
// - `Ctx` is the context object the server constructs per call: `db()` hands
//   back the app's own Drizzle (bun:sqlite) database, and
//   `invalidateQueries()` is a no-op — in the standalone build the client
//   refetches through its own query cache instead of a host bridge.
// - `agent.spawnTask()` has no standalone equivalent: on the Hatch runtime it
//   asked Brian's Muse agent to send the contact-form email through his
//   connected Gmail account. Outside Muse there is no agent channel, so the
//   server passes an implementation that reports failure; the inquiry is
//   still saved in the database and its row is marked emailStatus "failed"
//   with the reason, exactly as the original code path handles a task that
//   could not be started.

import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { z } from "zod";

export { z };

export interface AgentTaskOptions {
  expectsAction?: string;
  dedupeKey?: string;
  allowParallel?: boolean;
}

export type AgentTaskResult =
  | { ok: true; taskId: string; agentId: string; messageId: string }
  | { ok: false; error: string };

export interface Ctx {
  db<TSchema extends Record<string, unknown> = Record<string, unknown>>(): BunSQLiteDatabase<TSchema>;
  invalidateQueries(): void;
  agent: {
    spawnTask(message: string, options?: AgentTaskOptions): Promise<AgentTaskResult>;
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyZod = z.ZodType<any, any, any>;

export interface Action<Req extends AnyZod = AnyZod, Res extends AnyZod = AnyZod> {
  __brand: "@hatch/space-sdk/action/v1";
  description?: string;
  request: Req;
  response: Res;
  handler: (ctx: Ctx, args: z.output<Req>) => Promise<z.output<Res>>;
}

export function defineAction<Req extends AnyZod, Res extends AnyZod>(spec: {
  description?: string;
  request: Req;
  response: Res;
  handler: (ctx: Ctx, args: z.output<Req>) => Promise<z.output<Res>>;
}): Action<Req, Res> {
  return { __brand: "@hatch/space-sdk/action/v1", ...spec };
}

export type ActionsModule = Record<string, Action>;
