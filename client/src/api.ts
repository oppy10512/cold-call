// Typed RPC client. Types come straight from `server/src/actions.ts` — no
// codegen. `createActionClient` returns a proxy that POSTs `{action, args}`
// to `./actions` and returns the typed response.
//
// In the Hatch build these helpers came from `@hatch/space-sdk/client`;
// here they come from `./action-client`, a local module speaking the exact
// same wire protocol to this app's own HTTP server.
//
// `import type { Actions }` is type-only by design: the client bundle never
// pulls in any server runtime (bun:sqlite, file APIs, etc.). With
// `verbatimModuleSyntax: true`, dropping `type` is a compile error.

import type { Actions } from "../../server/src/actions";
import { createActionClient } from "./action-client";

export const api = createActionClient<typeof Actions>();

// Re-exported for convenience so client code can do
//
//     import { api, type ApiResponse } from "./api";
//     type Company = ApiResponse<typeof api, "getDialer">["companies"][number];
//
// They are also available directly from "./action-client".
export type { ApiRequest, ApiResponse } from "./action-client";
