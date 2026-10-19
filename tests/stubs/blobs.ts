/** In-memory stand-in for @netlify/blobs, for running the bundled functions locally. */
const mem = new Map<string, string>();
export function getStore(_: unknown) {
  return {
    async get(key: string, _o?: unknown) { const v = mem.get(key); return v === undefined ? null : JSON.parse(v); },
    async setJSON(key: string, v: unknown) { mem.set(key, JSON.stringify(v)); },
    async delete(key: string) { mem.delete(key); },
    list({ prefix }: { prefix: string }) {
      const blobs = [...mem.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key }));
      return { async *[Symbol.asyncIterator]() { yield { blobs }; } };
    },
  };
}
