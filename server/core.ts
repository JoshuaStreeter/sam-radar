/**
 * Sam Radar backend core: every read and write, over a plain key store. Ported from the old SQL
 * samradar.api(jsonb). Stealth sanitization happens here, server-side: public output never carries
 * the tail, hex, callsign or operator, and Fuzzy/Classified are enforced before anything leaves.
 */
import type { AirportRef, ChangeRequest, Leg, Mail, Pick, Round, SamState, Scheduled, Snapshot, Stealth } from "../shared/types.ts";
import type { Store, Env } from "./store.ts";
import { rotationNow, type RotationBlock } from "./calendar.ts";

export interface Settings {
  tails: string[];
  tailHistory: { tail: string; from: number }[];
  stealth: Stealth;
  dnd: boolean;
  dndMsg: string;
  status: string;
  rotationStart: number;
  rotationEnd: number | null;
  home: { name: string; lat: number; lon: number };
  scheduled?: Scheduled | null;
  backBet?: { icao: string; since: number } | null;
}

export interface State { sam: SamState; samTail: string; rounds: Round[]; currentRound: Round | null; updatedAt: number }

export interface Prefs { loves: string[]; food: string; getAround: string[]; budget: string; avoid: string; more: string; updatedAt: number }

const DAY = 86_400_000;
const HOUR = 3_600_000;

export function defaultSettings(now: number): Settings {
  const start = now - 7 * DAY;
  return {
    tails: ["N7509", "N7508"],
    tailHistory: [{ tail: "N7509", from: start }],
    stealth: "OFF", dnd: false, dndMsg: "", status: "",
    rotationStart: start, rotationEnd: null,
    home: { name: "St. Petersburg", lat: 27.7676, lon: -82.6403 },
    scheduled: null, backBet: null,
  };
}

// ---------- keys ----------
export const K = {
  settings: "kv/settings", state: "kv/state", legs: "kv/legs", picks: "kv/picks", mail: "kv/mail", requests: "kv/requests",
  rotation: "kv/rotation", events: "kv/events",
  doc: (path: string) => `docs/${path}`,
};

export const err = (error: string, status = 400) => ({ error, status });

type Req = Record<string, unknown> & { action?: string; role?: string; ip?: string };

export interface Ctx { store: Store; env: Env; now: number; airport: (icao: string) => AirportRef | null; notify: (topic: string, title: string, body: string) => Promise<void> }

const fuzzLL = (v: number) => Math.round(v / 3) * 3;

/** Everything the page needs, shaped for the viewer's role. */
export async function snapshot(ctx: Ctx, isAdmin: boolean): Promise<Snapshot | ReturnType<typeof err>> {
  const { store, now } = ctx;
  const s = await store.get<Settings>(K.settings);
  const st = await store.get<State>(K.state);
  if (!s || !st) return err("Radar is warming up — try again in two minutes.", 503);
  const stealth = s.stealth ?? "OFF";
  const rot = s.rotationStart;
  let sam: SamState | null = st.sam ? { ...st.sam } : null;
  let legs: Leg[] = (await store.get<Leg[]>(K.legs)) ?? [];
  let rounds: Round[] = st.rounds ?? [];

  if (!isAdmin && stealth === "FULL") {
    sam = { phase: "CLASSIFIED", since: now, lastSeen: 0 };
    legs = []; rounds = [];
  } else if (!isAdmin && stealth === "FUZZY" && sam) {
    const { est: _e, pos, airport, weather, ...rest } = sam;
    sam = { ...rest, fuzzy: true };
    if (pos) sam.pos = { lat: fuzzLL(pos.lat), lon: fuzzLL(pos.lon), alt: null, gs: null, trk: null, vr: null, t: pos.t };
    if (airport) sam.airport = { icao: "", iata: "", name: "", city: "", cc: airport.cc, lat: fuzzLL(airport.lat), lon: fuzzLL(airport.lon) };
    if (weather) sam.weather = weather;
    legs = legs.map((l) => (l.onAt === null || l.onAt > now - 2 * HOUR ? { ...l, path: [], to: null } : l));
    rounds = rounds.map((r) => (r.closesAt === null || r.closesAt > now - 2 * HOUR ? { ...r, from: null, answer: null } : r));
  }

  const since = rot - 2 * DAY;
  const picks = ((await store.get<Pick[]>(K.picks)) ?? []).filter((p) => p.at >= since).sort((a, b) => a.at - b.at);

  const allLegs = (await store.get<Leg[]>(K.legs)) ?? [];
  const landed = allLegs.filter((l) => l.status === "landed" && l.onAt !== null).sort((a, b) => a.onAt! - b.onAt!);
  const mail: Mail[] = ((await store.get<Mail[]>(K.mail)) ?? [])
    .filter((m) => m.at >= since && (isAdmin || !m.hidden))
    .sort((a, b) => a.at - b.at)
    .map((m) => {
      const d = landed.find((l) => l.onAt! > m.at && l.onAt! <= now) ?? null;
      const showTo = !!d && (isAdmin || stealth === "OFF" || (stealth === "FUZZY" && d.onAt! < now - 2 * HOUR));
      return {
        id: m.id, who: m.who, stamp: m.stamp, reelOk: m.reelOk, at: m.at, hidden: m.hidden,
        body: d ? m.body : null,
        deliveredAt: d ? d.onAt : null,
        deliveredTo: showTo ? d!.to : null,
        deliveredTz: d ? d.toTz ?? null : null,
      };
    });

  const pub: Snapshot["settings"] & Record<string, unknown> = {
    dnd: !!s.dnd, dndMsg: s.dndMsg ?? "", status: s.status ?? "",
    rotationStart: rot, rotationEnd: s.rotationEnd, home: s.home,
    scheduled: isAdmin || stealth === "OFF" ? s.scheduled ?? null : null,
    backBet: s.backBet ?? null,
  };
  if (isAdmin) {
    Object.assign(pub, { tails: s.tails, tailHistory: s.tailHistory, stealth, samTail: st.samTail, ntfyTopic: ctx.env.ntfyTopic });
    const rotation = await store.get<{ blocks: RotationBlock[]; updatedAt: number }>(K.rotation);
    if (rotation) Object.assign(pub, { rotation: { blocks: rotation.blocks.length, updatedAt: rotation.updatedAt, ...rotationNow(rotation.blocks, now) } });
  }

  const out: Snapshot = { v: st.updatedAt, now, stealth, sam, legs, settings: pub, picks, mail, rounds, admin: isAdmin };
  if (isAdmin) out.requests = ((await store.get<ChangeRequest[]>(K.requests)) ?? []).slice(-15).reverse();
  return out;
}

// per-instance rate limit: fine for a function that mostly serves one family of friends
const rl = new Map<string, { minute: number; n: number }>();
function limited(ip: string, now: number): boolean {
  const minute = Math.floor(now / 60_000);
  const r = rl.get(ip);
  if (!r || r.minute !== minute) { rl.set(ip, { minute, n: 1 }); return false; }
  r.n++;
  return r.n > 12;
}

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** The single entry point. role 'admin' means the crew PIN matched (checked by the caller). */
export async function api(ctx: Ctx, req: Req): Promise<unknown> {
  const { store, now } = ctx;
  const action = req.action ?? "snapshot";
  const isAdmin = req.role === "admin";
  if (action === "snapshot") return snapshot(ctx, isAdmin);
  if (!isAdmin && limited(String(req.ip ?? "?"), now)) return err("Slow down a little — try again in a minute.", 429);

  const who = String(req.who ?? "").trim().slice(0, 24);

  if (action === "pick") {
    const st = await store.get<State>(K.state);
    const rid = st?.currentRound?.id;
    if (!rid || rid !== req.round) return err("Betting is closed for this leg.", 409);
    if (!who) return err("Add your name first.");
    const icao = String(req.icao ?? "").toUpperCase();
    if (!ctx.airport(icao)) return err("Pick an airport from the list.");
    const picks = (await store.get<Pick[]>(K.picks)) ?? [];
    const i = picks.findIndex((p) => p.round === rid && p.who.toLowerCase() === who.toLowerCase());
    const pick: Pick = { id: i >= 0 ? picks[i].id : newId(), round: rid, who, icao, at: now, insider: isAdmin && !!req.insider };
    if (i >= 0) picks[i] = pick; else picks.push(pick);
    await store.set(K.picks, picks);
    return { ok: true };
  }

  if (action === "mail") {
    if (!who) return err("Add your name first.");
    const body = String(req.body ?? "").trim();
    if (!body || body.length > 280) return err("Notes are 1–280 characters.");
    const mail = (await store.get<Mail[]>(K.mail)) ?? [];
    mail.push({ id: newId(), who, body, stamp: String(req.stamp ?? "✈️").slice(0, 8), reelOk: !!req.reelOk, at: now, deliveredAt: null, deliveredTo: null, deliveredTz: null });
    await store.set(K.mail, mail);
    return { ok: true };
  }

  if (action === "backPick") {
    const s = await store.get<Settings>(K.settings);
    const bet = s?.backBet;
    if (!bet) return err("No homecoming bet is running.", 409);
    const legs = (await store.get<Leg[]>(K.legs)) ?? [];
    if (legs.some((l) => l.status === "landed" && l.to?.icao === bet.icao && (l.onAt ?? 0) > bet.since)) return err("She's already back — this one is settled.", 409);
    if (!who) return err("Add your name first.");
    const day = Number(req.day);
    const today = Math.floor(now / DAY);
    if (!Number.isInteger(day) || day < today - 1 || day > today + 180) return err("Pick a date in the next few months.");
    const picks = (await store.get<Pick[]>(K.picks)) ?? [];
    const round = `back-${bet.since}`;
    if (picks.some((p) => p.round === round && p.who.toLowerCase() === who.toLowerCase())) return err("You already locked in a guess — no take-backs!", 409);
    picks.push({ id: newId(), round, who, icao: bet.icao, at: now, insider: isAdmin && !!req.insider, guessDay: day });
    await store.set(K.picks, picks);
    return { ok: true };
  }

  if (!isAdmin) return err("Crew only.", 403);

  if (action === "settings") {
    const s = (await store.get<Settings>(K.settings)) ?? defaultSettings(now);
    const patch = (req.patch ?? {}) as Record<string, unknown>;
    const allowed = ["stealth", "dnd", "dndMsg", "status", "rotationStart", "rotationEnd", "home", "tails", "scheduled", "backBet"];
    for (const k of Object.keys(patch)) if (!allowed.includes(k)) return err(`Unknown setting ${k}`);
    if ("stealth" in patch && !["OFF", "FUZZY", "FULL"].includes(String(patch.stealth))) return err("Bad stealth level");
    const sc = patch.scheduled as Scheduled | null | undefined;
    if (sc && typeof sc === "object" && !ctx.airport(sc.icao)) return err("Pick an airport from the list.");
    Object.assign(s, patch);
    if ("rotationStart" in patch && s.tailHistory[0]) s.tailHistory[0].from = Number(patch.rotationStart);
    await store.set(K.settings, s);
    return { ok: true };
  }

  if (action === "switchTail") {
    const tail = String(req.tail ?? "").toUpperCase();
    if (!/^N[1-9][0-9A-HJ-NP-Z]{0,4}$/.test(tail)) return err("Use a US tail like N7509.");
    const s = (await store.get<Settings>(K.settings)) ?? defaultSettings(now);
    s.tailHistory.push({ tail, from: Number(req.from) || now });
    if (!s.tails.includes(tail)) s.tails.push(tail);
    await store.set(K.settings, s);
    void ctx.notify(ctx.env.requestTopic, "Sam switched planes", `Now tracking ${tail}.`);
    return { ok: true };
  }

  if (action === "hideMail") {
    const mail = (await store.get<Mail[]>(K.mail)) ?? [];
    const m = mail.find((x) => x.id === req.id);
    if (m) { m.hidden = req.hidden !== false; await store.set(K.mail, mail); }
    return { ok: true };
  }

  if (action === "request") {
    const body = String(req.body ?? "").trim();
    if (body.length < 3 || body.length > 2000) return err("Requests are 3–2000 characters.");
    const reqs = (await store.get<ChangeRequest[]>(K.requests)) ?? [];
    reqs.push({ id: newId(), body, at: now, status: "new", reply: null });
    await store.set(K.requests, reqs.slice(-100));
    void ctx.notify(ctx.env.requestTopic, "Sam asked for a change", body.slice(0, 300));
    return { ok: true };
  }

  if (action === "requestStatus") {
    const reqs = (await store.get<ChangeRequest[]>(K.requests)) ?? [];
    const r = reqs.find((x) => String(x.id) === String(req.id));
    if (!r) return err("No such request.", 404);
    if (["new", "working", "done", "declined"].includes(String(req.status))) r.status = req.status as ChangeRequest["status"];
    if (typeof req.reply === "string") r.reply = req.reply.slice(0, 500);
    await store.set(K.requests, reqs);
    return { ok: true };
  }

  if (action === "resetDerby") {
    await store.set(K.picks, []);
    return { ok: true };
  }

  if (action === "calendar") {
    const { parseIcs } = await import("./calendar.ts");
    const blocks = parseIcs(String(req.ics ?? ""));
    if (!blocks.length) return err("That file has no rotation dates in it.");
    await store.set(K.rotation, { blocks, updatedAt: now });
    return { ok: true, blocks: blocks.length };
  }

  return err("Unknown action");
}

// ---------- the little document store the Layover Guide and research task use ----------
const DOC_PATH = /^[a-z]+\/[A-Za-z0-9_.-]{1,40}$/;

export async function dbGet(store: Store, path: string) {
  if (!DOC_PATH.test(path)) return err("Bad path.");
  const data = await store.get<unknown>(K.doc(path));
  return { exists: data !== null, data: data ?? undefined };
}

export async function dbList(store: Store, collection: string, limit: number) {
  if (!/^[a-z]+$/.test(collection)) return err("Bad collection.");
  const keys = await store.list(K.doc(collection) + "/");
  const docs = [];
  for (const k of keys) {
    const data = await store.get<Record<string, unknown>>(k);
    if (data) docs.push({ id: k.slice(K.doc(collection).length + 1), data });
  }
  docs.sort((a, b) => Number(b.data.createdAt ?? b.data.updatedAt ?? 0) - Number(a.data.createdAt ?? a.data.updatedAt ?? 0));
  return { docs: docs.slice(0, Math.max(1, Math.min(100, limit || 50))) };
}

export async function dbSet(store: Store, path: string, data: unknown) {
  if (!DOC_PATH.test(path)) return err("Bad path.");
  if (!data || typeof data !== "object" || JSON.stringify(data).length > 200_000) return err("Bad document.");
  await store.set(K.doc(path), data);
  return { ok: true };
}

export async function dbDelete(store: Store, path: string) {
  if (!DOC_PATH.test(path)) return err("Bad path.");
  await store.del(K.doc(path));
  return { ok: true };
}

const dropRl = new Map<string, number[]>();

/**
 * The research task hands a finished guide back here. No secret needed: a guide is accepted only for a city the
 * site itself is currently asking about (so stealth and plane switches gate it), it must look like a guide, and
 * each caller gets a few per hour. The worst a stranger could do is write Sam a travel guide.
 */
export async function dropGuide(ctx: Ctx, ip: string, body: { icao?: unknown; guide?: unknown }) {
  const hits = (dropRl.get(ip) ?? []).filter((t) => t > ctx.now - HOUR);
  if (hits.length >= 6) return err("Slow down.", 429);
  dropRl.set(ip, [...hits, ctx.now]);
  const icao = String(body.icao ?? "").toUpperCase();
  const brief = await researchBrief(ctx);
  if (!brief.targets.some((t) => t.icao === icao)) return err("Not a current stop.", 409);
  const g = body.guide as Record<string, unknown> | undefined;
  const sections = g?.sections as { title?: unknown; items?: unknown }[] | undefined;
  if (!g || !Array.isArray(sections) || !sections.length || !sections.every((s) => typeof s.title === "string" && Array.isArray(s.items) && (s.items as { name?: unknown; why?: unknown }[]).every((i) => typeof i.name === "string" && typeof i.why === "string"))) return err("That doesn't look like a guide.");
  if (JSON.stringify(g).length > 60_000) return err("Too long.", 413);
  const a = ctx.airport(icao)!;
  await store_set(ctx, icao, { ...g, icao, city: typeof g.city === "string" && g.city ? g.city : a.city || a.name, createdAt: ctx.now, source: "research" });
  return { ok: true };
}
const store_set = (ctx: Ctx, icao: string, guide: unknown) => ctx.store.set(K.doc(`guides/${icao}`), guide);

/** What the research task needs, with nothing secret in it: where to research, what Sam likes, what's fresh. */
export async function researchBrief(ctx: Ctx) {
  const { store, now } = ctx;
  const s = await store.get<Settings>(K.settings);
  const st = await store.get<State>(K.state);
  const targets: { icao: string; name: string; city: string; cc: string; lat: number; lon: number; why: string }[] = [];
  const add = (icao: string | undefined | null, why: string) => {
    const a = icao ? ctx.airport(icao) : null;
    if (a && !targets.some((t) => t.icao === a.icao)) targets.push({ icao: a.icao, name: a.name, city: a.city, cc: a.cc, lat: a.lat, lon: a.lon, why });
  };
  // stealth on = nothing about where she is or goes leaves the server
  if (s && s.stealth === "OFF") {
    add(s.scheduled?.icao, s.scheduled && (s.scheduled as Scheduled & { source?: string }).source === "filed" ? "filed flight plan" : "scheduled next stop");
    if (st?.sam?.phase === "PARKED") add(st.sam.airport?.icao, "on the ground there now");
  }
  const guides = await dbList(store, "guides", 100) as { docs: { id: string; data: Record<string, unknown> }[] };
  const prefs = await store.get<Prefs>(K.doc("prefs/sam"));
  return {
    targets,
    prefs: prefs ?? null,
    guides: guides.docs.map((d) => ({ icao: d.id, createdAt: Number(d.data.createdAt ?? 0), source: String(d.data.source ?? "") })),
    now,
  };
}
