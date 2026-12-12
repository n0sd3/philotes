import { vi } from "vitest";

type Reply = { status?: number; body?: unknown };
type Route = { method?: string; path: string; reply: Reply | ((init: RequestInit | undefined) => Reply) };

/** Like `mockApi`, but a route can answer differently each time (a refetch after a conflict, a body that depends on the request). */
export function routeFetch(routes: Route[]) {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const route = routes.find((r) => (r.method ?? "GET") === method && url === `/api/v1${r.path}`);
    const reply = route ? (typeof route.reply === "function" ? route.reply(init) : route.reply) : { status: 404, body: { error: { code: "NOT_FOUND", message: "not mocked" } } };
    const status = reply.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(reply.body), { status, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

export const apiError = (status: number, code: string, details?: Record<string, unknown>): Reply => ({ status, body: { error: { code, message: code, details } } });
