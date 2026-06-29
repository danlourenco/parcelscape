import type { KVNamespace } from "@cloudflare/workers-types";

/** Returns a fake fetch that maps URL-substring → JSON response body. */
export function mockFetch(routes: { match: string; body: unknown; status?: number }[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    const route = routes.find((r) => url.includes(r.match));
    if (!route) throw new Error(`mockFetch: no route for ${url}`);
    return new Response(JSON.stringify(route.body), {
      status: route.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

/** Minimal in-memory KVNamespace for tests. */
export function mockKV(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: (async (key: string, type?: string) => {
      const v = store.get(key);
      if (v == null) return null;
      return type === "json" ? JSON.parse(v) : v;
    }) as KVNamespace["get"],
    put: (async (key: string, value: string) => { store.set(key, value); }) as KVNamespace["put"],
    delete: (async (key: string) => { store.delete(key); }) as KVNamespace["delete"],
  } as KVNamespace;
}
