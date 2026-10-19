import type { ChangeRequest, Snapshot } from "../../shared/types.ts";
import { DemoWorld } from "./demo.ts";

declare const __API__: string;
declare const __PROJECT__: string;

export type Mode = "api" | "artifact" | "cache" | "demo";

export interface Backend {
  mode: Mode;
  /** may submit picks / mail */
  canWrite: boolean;
  isAdmin(): boolean;
  start(on: (s: Snapshot) => void, onError: (msg: string) => void): void;
  stop(): void;
  send(action: string, body: Record<string, unknown>): Promise<void>;
  refresh(): void;
  /** artifact only: Sam's change-request box, kept in the artifact's own db */
  requests?: DbRequests;
}

/**
 * Change requests on the claude.ai page live in the artifact db under `requests/` (Contributors and up only).
 * `requests/_access` is a marker doc Claude writes once: viewers who can read it may use the box; link visitors
 * can't read that path, so it looks missing to them and the box stays hidden.
 */
export class DbRequests {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  constructor(readonly db: any) {}
  watch(onAccess: (ok: boolean) => void, onList: (r: ChangeRequest[]) => void) {
    this.db.doc("requests/_access").onSnapshot((d: { exists: boolean }) => onAccess(d.exists), () => onAccess(false));
    this.db.collection("requests").orderBy("at", "desc").limit(16).onSnapshot(
      (snap: { docs: { id: string; data(): Omit<ChangeRequest, "id"> }[] }) =>
        onList(snap.docs.filter((d) => d.id !== "_access").slice(0, 15).map((d) => ({ ...d.data(), id: d.id }))),
      () => {},
    );
  }
  async add(body: string) {
    await this.db.collection("requests").add({ body, at: Date.now(), status: "new", reply: null });
  }
}

const store = {
  get(k: string): string | null {
    try { return localStorage.getItem(k); } catch { return null; }
  },
  set(k: string, v: string | null) {
    try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ }
  },
};
export { store };

/** The web page's tiny document store over /api/db (crew only): polled, so it feels live enough. */
export class RestDb {
  private pokes = new Set<() => void>();
  constructor(private headers: () => Record<string, string>) {}
  private async call(url: string, init?: RequestInit) {
    const r = await fetch(url, { headers: this.headers(), cache: "no-store", ...init });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  }
  private watch(load: () => Promise<void>, ms: number): () => void {
    let alive = true, timer = 0;
    const tick = () => { clearTimeout(timer); void load().finally(() => { if (alive) timer = window.setTimeout(tick, document.hidden ? ms * 4 : ms); }); };
    this.pokes.add(tick);
    tick();
    return () => { alive = false; clearTimeout(timer); this.pokes.delete(tick); };
  }
  private poke() { this.pokes.forEach((f) => f()); }
  doc(path: string) {
    return {
      onSnapshot: (cb: (d: { exists: boolean; data(): any }) => void, onErr?: (e: Error) => void) =>
        this.watch(() => this.call(`${__API__}/db?doc=${encodeURIComponent(path)}`).then((j) => cb({ exists: !!j.exists, data: () => j.data })).catch((e) => onErr?.(e)), 20_000),
      set: (data: unknown) => this.call(`${__API__}/db`, { method: "POST", body: JSON.stringify({ doc: path, data }) }).then(() => this.poke()),
    };
  }
  collection(name: string) {
    let limit = 50;
    const q = {
      orderBy: () => q,
      limit: (n: number) => { limit = n; return q; },
      onSnapshot: (cb: (s: { docs: { id: string; data(): any }[] }) => void, onErr?: (e: Error) => void) =>
        this.watch(() => this.call(`${__API__}/db?collection=${encodeURIComponent(name)}&limit=${limit}`)
          .then((j) => cb({ docs: (j.docs ?? []).map((d: { id: string; data: unknown }) => ({ id: d.id, data: () => d.data })) })).catch((e) => onErr?.(e)), 30_000),
    };
    return q;
  }
}

/* ---------------- standalone web: Supabase edge API ---------------- */
export class ApiBackend implements Backend {
  mode: Mode = "api";
  canWrite = true;
  private timer = 0;
  private on: ((s: Snapshot) => void) | null = null;
  private onError: ((m: string) => void) | null = null;
  /** Layover Guide storage (needs the PIN) */
  docs = new RestDb(() => this.headers());
  constructor(private pass: string) {}
  isAdmin() { return !!store.get("sr-pin"); }
  private headers(): Record<string, string> {
    const h: Record<string, string> = { "x-sam-pass": this.pass, "content-type": "application/json" };
    const pin = store.get("sr-pin");
    if (pin) h["x-sam-admin"] = pin;
    return h;
  }
  start(on: (s: Snapshot) => void, onError: (m: string) => void) {
    this.on = on;
    this.onError = onError;
    this.refresh();
    this.timer = window.setInterval(() => this.refresh(), 30_000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) this.refresh(); });
  }
  stop() { clearInterval(this.timer); }
  refresh() {
    fetch(__API__, { headers: this.headers(), cache: "no-store" })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (r.status === 401) { store.set("sr-pass", null); this.onError?.("401"); return; }
        if (!r.ok) { this.onError?.(j.error ?? `Radar hiccup (${r.status}).`); return; }
        this.on?.(j as Snapshot);
      })
      .catch(() => this.onError?.("Can't reach the radar right now — retrying."));
  }
  async send(action: string, body: Record<string, unknown>) {
    const r = await fetch(__API__, { method: "POST", headers: this.headers(), body: JSON.stringify({ action, ...body }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error ?? `Failed (${r.status})`);
    this.refresh();
  }
}

/* ---------------- claude.ai artifact: owner via Supabase connector, others via cached db doc ---------------- */
type Claude = { use(name: string): Promise<any> }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** The Supabase connector answers `{"result": "…<untrusted-data-…>[rows]</untrusted-data-…>…"}`; pull the rows out. */
export function parseSql(payload: unknown): Record<string, unknown>[] {
  const inner = (payload as { result?: unknown } | null)?.result;
  const text = typeof payload === "string" ? payload : typeof inner === "string" ? inner : JSON.stringify(payload);
  // the preamble also names the tag, so take the last opening tag before the closing one
  const end = text.indexOf("</untrusted-data-");
  const open = end > 0 ? text.lastIndexOf("<untrusted-data-", end) : -1;
  const body = open >= 0 ? text.slice(text.indexOf(">", open) + 1, end) : text;
  const rows = JSON.parse(body);
  return Array.isArray(rows) ? rows : [];
}

export class ArtifactBackend implements Backend {
  mode: Mode = "artifact";
  canWrite = true;
  private timer = 0;
  private on: ((s: Snapshot) => void) | null = null;
  private onError: ((m: string) => void) | null = null;
  private lastCached = 0;
  private busy = false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  requests?: DbRequests;
  constructor(private mcp: any, private db: any) { if (db) this.requests = new DbRequests(db); }
  isAdmin() { return true; }
  private async sql(query: string): Promise<Record<string, unknown>[]> {
    const r = await this.mcp.callTool("Supabase", "execute_sql", { project_id: __PROJECT__, query }, { cache: false });
    return parseSql(r.payload ?? r.content?.[0]?.text);
  }
  start(on: (s: Snapshot) => void, onError: (m: string) => void) {
    this.on = on;
    this.onError = onError;
    this.refresh();
    this.timer = window.setInterval(() => { if (!document.hidden) this.refresh(); }, 45_000);
  }
  stop() { clearInterval(this.timer); }
  refresh() {
    if (this.busy) return;
    this.busy = true;
    this.sql(`select samradar.api('{"action":"snapshot","role":"admin"}'::jsonb) as a, samradar.api('{"action":"snapshot","role":"friend"}'::jsonb) as f`)
      .then(async (rows) => {
        const a = rows[0]?.a as Snapshot | undefined;
        const f = rows[0]?.f as Snapshot | undefined;
        if (!a || (a as unknown as { error?: string }).error) { this.onError?.("Radar is warming up — try again in two minutes."); return; }
        this.on?.(a);
        if (this.db && f && f.v !== this.lastCached) {
          this.lastCached = f.v;
          await this.db.doc("cache/snapshot").set({ snap: f, v: f.v }).catch(() => {});
        }
      })
      .catch((e: { code?: string; message?: string }) => {
        const code = e?.code ?? "";
        const msg = code === "server_not_connected" ? "Add the Supabase connector in claude.ai Settings → Connectors to see live radar."
          : code === "needs_reauth" ? "Reconnect Supabase in claude.ai Settings → Connectors."
          : code === "not_in_manifest" ? "Live radar is switched off for this page. Allow Supabase for this artifact to turn it back on."
          : `Live radar unavailable (${code || e?.message || "error"}).`;
        this.onError?.(msg);
      })
      .finally(() => { this.busy = false; });
  }
  async send(action: string, body: Record<string, unknown>) {
    const json = JSON.stringify({ action, ...body, role: "admin", ip: "artifact" }).replace(/\$/g, "\\u0024");
    const rows = await this.sql(`select samradar.api($sr$${json}$sr$::jsonb) as out`);
    const out = rows[0]?.out as { error?: string } | undefined;
    if (out?.error) throw new Error(out.error);
    this.refresh();
  }
}

/** Read-only viewers of the artifact: the owner's page keeps a copy in the shared store. */
export class CacheBackend implements Backend {
  mode: Mode = "cache";
  canWrite = false;
  private unsub: (() => void) | null = null;
  requests: DbRequests;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  constructor(private db: any) { this.requests = new DbRequests(db); }
  isAdmin() { return false; }
  start(on: (s: Snapshot) => void, onError: (m: string) => void) {
    // cache/snapshot: full copy (written when Josh has the page open). cache/live: compact recent state
    // (sam, settings, rounds, last two legs) written every 15 min by a scheduled task. Show whichever is newer, merged.
    let full: Snapshot | null = null, live: Partial<Snapshot> | null = null;
    const emit = () => {
      if (!full) return;
      if (!live?.now || live.now <= full.now) { on(full); return; }
      const legs = new Map(full.legs.map((l) => [l.id, l]));
      for (const l of live.legs ?? []) legs.set(l.id, l);
      on({ ...full, ...live, legs: [...legs.values()].sort((a, b) => a.offAt - b.offAt) } as Snapshot);
    };
    const u1 = this.db.doc("cache/snapshot").onSnapshot(
      (doc: { exists: boolean; data(): { snap?: Snapshot; json?: string } | undefined }) => {
        const d = doc.exists ? doc.data() : undefined;
        full = d?.snap ?? (d?.json ? (JSON.parse(d.json) as Snapshot) : null);
        if (full) emit(); else onError("No radar copy yet — check back soon.");
      },
      () => onError("The shared radar copy isn't reachable right now."),
    );
    const u2 = this.db.doc("cache/live").onSnapshot(
      (doc: { exists: boolean; data(): { live?: Partial<Snapshot> } | undefined }) => { live = doc.exists ? doc.data()?.live ?? null : null; emit(); },
      () => {},
    );
    this.unsub = () => { u1(); u2(); };
  }
  stop() { this.unsub?.(); }
  refresh() {}
  async send() { throw new Error("Picks and notes are sent from the web version of Sam Radar."); }
}

export class DemoBackend implements Backend {
  mode: Mode = "demo";
  canWrite = true;
  world = new DemoWorld();
  private timer = 0;
  private on: ((s: Snapshot) => void) | null = null;
  isAdmin() { return true; }
  start(on: (s: Snapshot) => void) {
    this.on = on;
    this.refresh();
    this.timer = window.setInterval(() => this.refresh(), 1000);
  }
  stop() { clearInterval(this.timer); }
  refresh() { this.on?.(this.world.snapshot()); }
  async send(action: string, body: Record<string, unknown>) {
    const w = this.world;
    const now = w.now();
    if (action === "pick") {
      w.picks = w.picks.filter((p) => !(p.round === body.round && p.who.toLowerCase() === String(body.who).toLowerCase()));
      w.picks.push({ id: "u" + now, round: String(body.round), who: String(body.who), icao: String(body.icao), at: now, insider: !!body.insider });
    } else if (action === "mail") {
      w.mail.push({ id: "u" + now, who: String(body.who), body: String(body.body), stamp: String(body.stamp), reelOk: !!body.reelOk, at: now, deliveredAt: null, deliveredTo: null, deliveredTz: null });
    } else if (action === "settings") {
      Object.assign(w.settings, body.patch as object);
    } else if (action === "hideMail") {
      w.mail = w.mail.map((m) => (m.id === body.id ? { ...m, hidden: body.hidden !== false } : m));
    } else if (action === "backPick") {
      const round = String(body.round);
      if (w.picks.some((p) => p.round === round && p.who.toLowerCase() === String(body.who).toLowerCase())) throw new Error("You already locked in a guess — no take-backs!");
      w.picks.push({ id: "u" + now, round, who: String(body.who), icao: "KVNY", at: now, insider: !!body.insider, guessDay: Number(body.day) });
    } else if (action === "switchTail") {
      throw new Error("Plane switching is live-only — the demo sticks with one jet.");
    } else if (action === "resetDerby") {
      w.picks = [];
    } else if (action === "calendar") {
      throw new Error("Calendar upload is live-only.");
    } else if (action === "request") {
      w.requests.unshift({ id: now, body: String(body.body), at: now, status: "new", reply: null });
    }
    this.refresh();
  }
}

/** Pick the richest backend this page can run. */
export async function chooseBackend(forceDemo: boolean): Promise<Backend | "needs-pass"> {
  if (forceDemo) return new DemoBackend();
  // On claude.ai (especially the mobile app) the page's runtime can show up a moment after the script starts;
  // wait briefly for it before falling back to the passcode screen of the standalone web version.
  const hasPass = !!store.get("sr-pass") || location.hash.includes("pass=");
  for (let i = 0; i < 40 && !hasPass && !(window as unknown as { claude?: Claude }).claude?.use; i++) await new Promise((r) => setTimeout(r, 100));
  const claude = (window as unknown as { claude?: Claude }).claude;
  if (claude?.use) {
    const [mcp, db] = await Promise.all([claude.use("mcp").catch(() => null), claude.use("db").catch(() => null)]);
    const user = await claude.use("user").catch(() => null);
    const owner = user ? await user.isOwner().catch(() => false) : false;
    if (mcp && owner) return new ArtifactBackend(mcp, db);
    if (db) return new CacheBackend(db);
    return new DemoBackend();
  }
  const hash = new URLSearchParams(location.hash.slice(1));
  const fromHash = hash.get("pass");
  if (fromHash) {
    store.set("sr-pass", fromHash.trim().toLowerCase());
    history.replaceState(null, "", location.pathname + location.search);
  }
  const pass = store.get("sr-pass");
  return pass ? new ApiBackend(pass) : "needs-pass";
}
