/**
 * /api            GET snapshot · POST {action, ...}        (x-sam-pass; x-sam-admin for crew actions)
 * /api/db         GET ?doc=… | ?collection=…&limit=… · POST {doc, data} | {delete: doc}   (crew only)
 * /api/research   GET — the research task's brief: no secrets in, nothing secret out · POST {icao, guide} — a finished guide (only for a current stop)
 * /api/poll       POST — run the tracker now (crew only; the schedule runs it anyway)
 */
import type { Config, Context } from "@netlify/functions";
import { api, dbDelete, dbGet, dbList, dbSet, dropGuide, researchBrief, type Ctx } from "../../server/core.ts";
import { notify, poll } from "../../server/poll.ts";
import { blobStore } from "../../server/blobs.ts";
import { envFrom } from "../../server/store.ts";
import airports from "../../data/airports.json";
import { toRef, type AirportRow } from "../../shared/airports.ts";
import { SAM_ICS } from "../../seed/sam-schedule.ts";

const ROWS = airports as AirportRow[];
const byIcao = new Map(ROWS.map((r) => [r[0], r]));
const airport = (icao: string) => { const r = byIcao.get(icao); return r ? toRef(r) : null; };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

function same(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export default async (req: Request, context: Context) => {
  const env = envFrom(process.env);
  if (!env.friendsPass || !env.adminPin) return json({ error: "not configured" }, 503);
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");
  const store = blobStore();
  const ctx: Ctx = { store, env, now: Date.now(), airport, notify: (topic, title, body) => notify((u, i) => fetch(u, i), topic, title, body, "wrench") };

  if (path === "/api/research") {
    if (req.method === "GET") return json(await researchBrief(ctx));
    const text = await req.text();
    if (text.length > 80_000) return json({ error: "Too long." }, 413);
    let b: { icao?: unknown; guide?: unknown };
    try { b = JSON.parse(text); } catch { return json({ error: "Bad request." }, 400); }
    const out = (await dropGuide(ctx, context.ip || "?", b)) as { error?: string; status?: number };
    return json(out, out?.error ? out.status ?? 400 : 200);
  }

  if (!same((req.headers.get("x-sam-pass") ?? "").trim().toLowerCase(), env.friendsPass)) return json({ error: "Wrong passcode." }, 401);
  const admin = same(req.headers.get("x-sam-admin") ?? "", env.adminPin);
  let body: Record<string, unknown> = {};
  if (req.method === "POST") {
    const text = await req.text();
    if (text.length > 250_000) return json({ error: "Too long." }, 413);
    try { body = text.trim() ? JSON.parse(text) : {}; } catch { return json({ error: "Bad request." }, 400); }
  }

  if (path === "/api/db") {
    if (!admin) return json({ error: "Crew only." }, 403);
    let out: unknown;
    if (req.method === "GET") {
      const doc = url.searchParams.get("doc"), coll = url.searchParams.get("collection");
      out = doc ? await dbGet(store, doc) : coll ? await dbList(store, coll, Number(url.searchParams.get("limit") ?? 50)) : { error: "doc or collection?" };
    } else if (typeof body.delete === "string") out = await dbDelete(store, body.delete);
    else out = await dbSet(store, String(body.doc ?? ""), body.data);
    const e = out as { error?: string; status?: number };
    return json(out, e?.error ? e.status ?? 400 : 200);
  }

  if (path === "/api/poll" && req.method === "POST") {
    if (!admin) return json({ error: "Crew only." }, 403);
    return json(await poll({ store, env, airports: ROWS, seedIcs: SAM_ICS }));
  }

  if (path === "/api") {
    if (req.method === "GET") body = { action: "snapshot" };
    if (body.website) return json({ ok: true }); // honeypot
    const ip = context.ip || (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "?";
    const out = (await api(ctx, { ...body, role: admin ? "admin" : "friend", ip })) as { error?: string; status?: number };
    return json(out, out?.error ? out.status ?? 400 : 200);
  }
  return json({ error: "not found" }, 404);
};

export const config: Config = { path: ["/api", "/api/db", "/api/research", "/api/poll"] };
