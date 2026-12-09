// Standalone replacement for `@hatch/space-sdk/client`'s action client.
//
// Speaks the exact same wire protocol the app was built against —
//   POST ./actions  { action, args, actionCallId }  ->  { data } / { error }
// — but talks straight to this app's own HTTP server (server/src/index.ts)
// instead of the Hatch host bridge. No viewer/host messaging, no auth
// refresh dance: outside Muse there is no host.

export class ActionError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ActionError";
    this.status = status;
  }
}

export type ApiRequest<
  C extends Record<string, (args: never) => Promise<unknown>>,
  K extends keyof C,
> = Parameters<C[K]>[0];

export type ApiResponse<
  C extends Record<string, (args: never) => Promise<unknown>>,
  K extends keyof C,
> = Awaited<ReturnType<C[K]>>;

function resolveEndpoint(relative: string): string {
  const href = globalThis.location?.href;
  if (typeof href !== "string" || href.length === 0) return relative;
  const base = new URL(href);
  base.hash = "";
  base.search = "";
  return new URL(relative, base).toString();
}

type ClientActionShape = {
  request: import("zod").ZodType;
  response: import("zod").ZodType;
};

export type ActionClient<A extends Record<string, ClientActionShape>> = {
  [K in keyof A]: (
    args: import("zod").input<A[K]["request"]>,
  ) => Promise<import("zod").output<A[K]["response"]>>;
};

export function createActionClient<A extends Record<string, ClientActionShape>>(
  options: { endpoint?: string } = {},
): ActionClient<A> {
  const endpoint = options.endpoint ?? resolveEndpoint("./actions");
  return new Proxy(
    {},
    {
      get(_target, name) {
        if (typeof name !== "string") return undefined;
        if (name === "then" || name === "catch" || name === "finally") return undefined;
        return async (args: unknown) => {
          let response: Response;
          try {
            response = await fetch(endpoint, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                action: name,
                args: args ?? {},
                actionCallId:
                  typeof crypto !== "undefined" && "randomUUID" in crypto
                    ? crypto.randomUUID()
                    : `action-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
              }),
            });
          } catch {
            throw new ActionError(
              "The app could not confirm the result. Reload to check your changes before trying again.",
              0,
            );
          }
          const text = await response.text();
          let body: unknown = null;
          try {
            body = text ? JSON.parse(text) : null;
          } catch {
            body = text;
          }
          if (!response.ok) {
            const err =
              body !== null && typeof body === "object" && "error" in body
                ? (body as { error: unknown }).error
                : undefined;
            const message =
              typeof err === "string"
                ? err
                : err !== null && typeof err === "object" && "message" in err
                  ? String((err as { message: unknown }).message)
                  : `action ${name} failed: ${response.status}`;
            throw new ActionError(message.replace(/^Error: /, ""), response.status);
          }
          if (body !== null && typeof body === "object" && "error" in body && (body as { error: unknown }).error) {
            throw new ActionError(`action ${name} error: ${String((body as { error: unknown }).error)}`, response.status);
          }
          return (body as { data: unknown }).data;
        };
      },
    },
  ) as ActionClient<A>;
}
