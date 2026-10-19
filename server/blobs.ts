import { getStore } from "@netlify/blobs";
import type { Store } from "./store.ts";

/** Netlify Blobs, strongly consistent, one site-wide store. */
export function blobStore(): Store {
  const s = getStore({ name: "samradar", consistency: "strong" });
  return {
    async get<T>(key: string) { return (await s.get(key, { type: "json" })) as T | null; },
    async set(key: string, value: unknown) { await s.setJSON(key, value); },
    async del(key: string) { await s.delete(key); },
    async list(prefix: string) {
      const out: string[] = [];
      for await (const page of s.list({ prefix, paginate: true })) for (const b of page.blobs) out.push(b.key);
      return out.sort();
    },
  };
}
