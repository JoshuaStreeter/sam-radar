/** The tiny JSON key store the backend runs on: Netlify Blobs in production, a Map in tests. */
export interface Store {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  /** keys under a prefix, e.g. "docs/guides/" */
  list(prefix: string): Promise<string[]>;
}

export class MemoryStore implements Store {
  map = new Map<string, string>();
  async get<T>(key: string) { const v = this.map.get(key); return v === undefined ? null : (JSON.parse(v) as T); }
  async set(key: string, value: unknown) { this.map.set(key, JSON.stringify(value)); }
  async del(key: string) { this.map.delete(key); }
  async list(prefix: string) { return [...this.map.keys()].filter((k) => k.startsWith(prefix)).sort(); }
}

/** Secrets and knobs come from the host's environment (Netlify env vars). */
export interface Env {
  friendsPass: string;
  adminPin: string;
  ntfyTopic: string;
  /** Josh's private ntfy topic: new change requests, plane switches */
  requestTopic: string;
  /** optional FlightAware AeroAPI key: filed flight plans become the scheduled next stop */
  aeroApiKey: string;
}

export function envFrom(e: Record<string, string | undefined>): Env {
  return {
    friendsPass: (e.FRIENDS_PASS ?? e.SAM_PASS ?? "").trim().toLowerCase(),
    adminPin: (e.ADMIN_PIN ?? e.SAM_PIN ?? "").trim(),
    ntfyTopic: e.NTFY_TOPIC ?? "",
    requestTopic: e.REQUEST_TOPIC ?? "",
    aeroApiKey: e.AEROAPI_KEY ?? "",
  };
}
