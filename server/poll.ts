/** The tracker: every 2 minutes, pull the jet's positions, segment legs, fill weather and time zones, send alerts. */
import type { Leg, Pt, SamState, Weather } from "../shared/types.ts";
import { makeNearest, type AirportRow, type Nearest } from "../shared/airports.ts";
import { nNumberToHex } from "../shared/nnumber.ts";
import { parseLive, parseTrace, thin } from "../shared/trace.ts";
import { deriveRounds, openRound, segment } from "../shared/legs.ts";
import { clock, placeName, waterName } from "../shared/text.ts";
import type { Store, Env } from "./store.ts";
import { K, defaultSettings, type Settings, type State } from "./core.ts";
import { rotationNow, type RotationBlock } from "./calendar.ts";
import { filedPlan } from "./aero.ts";

const UA = { "User-Agent": "sam-radar/1.0 (private friend-and-family flight tracker)" };
const DAY = 86_400_000;
const HOUR = 3_600_000;

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface PollDeps { store: Store; env: Env; airports: AirportRow[]; fetch?: Fetch; now?: number; /** her calendar file, loaded once if none was uploaded yet */ seedIcs?: string }

/** why the last fetch came back empty — shows up in the poll log so a blocked feed is visible */
let lastFail = "";
async function fetchJson(f: Fetch, url: string, headers: Record<string, string> = UA): Promise<unknown | null> {
  try {
    const r = await f(url, { headers, signal: AbortSignal.timeout(12_000) });
    if (!r.ok) { lastFail = `HTTP ${r.status}`; return null; }
    const buf = new Uint8Array(await r.arrayBuffer());
    if (buf[0] === 0x1f && buf[1] === 0x8b) {
      const s = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
      return JSON.parse(await new Response(s).text());
    }
    return JSON.parse(new TextDecoder().decode(buf));
  } catch (e) {
    lastFail = String((e as Error)?.message ?? e).slice(0, 80);
    return null;
  }
}

const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "/");
const pointsKey = (tail: string) => `points/${tail}`;

async function ingestTail(d: Required<Pick<PollDeps, "store" | "fetch" | "now">>, tail: string, backfillFrom: number, log: string[]): Promise<{ type: string | null; pts: Pt[] }> {
  const { store, fetch: f, now } = d;
  const hex = nNumberToHex(tail);
  if (!hex) return { type: null, pts: [] };
  const sub = hex.slice(-2);
  const trace = await fetchJson(f, `https://globe.adsb.lol/data/traces/${sub}/trace_full_${hex}.json`);
  if (!trace) log.push(`${tail}: trace empty (${lastFail})`);
  const live = await fetchJson(f, `https://api.adsb.lol/v2/hex/${hex}`);
  if (!live) log.push(`${tail}: live empty (${lastFail})`);
  const t = trace ? parseTrace(trace) : { pts: [], type: null };
  const l = live ? parseLive(live) : { pt: null, type: null };
  const incoming = l.pt ? [...t.pts, l.pt] : t.pts;
  const stored = ((await store.get<Pt[]>(pointsKey(tail))) ?? []).filter((p) => p.t >= backfillFrom - 2 * DAY);
  const lastT = stored.length ? stored[stored.length - 1].t : 0;
  const fresh = thin([...(stored.length ? [stored[stored.length - 1]] : []), ...incoming.filter((p) => p.t > lastT)]).filter((p) => p.t > lastT);
  log.push(`${tail}: +${fresh.length} live`);

  // walk backwards through history days, two per poll, until the rotation window is covered
  const bf = (await store.get<Record<string, number>>("kv/backfill")) ?? {};
  let day = bf[tail] ?? Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate()) - DAY;
  const old: Pt[] = [];
  for (let i = 0; i < 2 && day >= backfillFrom - DAY; i++, day -= DAY) {
    const h = await fetchJson(f, `https://globe.adsb.lol/globe_history/${ymd(day)}/traces/${sub}/trace_full_${hex}.json`);
    const hp = h ? thin(parseTrace(h).pts) : [];
    old.push(...hp);
    log.push(`${tail}: backfill ${ymd(day)} +${hp.length}${h ? "" : ` (${lastFail})`}`);
  }
  bf[tail] = day;
  await store.set("kv/backfill", bf);

  const have = new Set(stored.map((p) => p.t));
  const pts = [...stored, ...fresh, ...old.filter((p) => !have.has(p.t))].sort((a, b) => a.t - b.t);
  await store.set(pointsKey(tail), pts);
  return { type: t.type ?? l.type, pts };
}

async function weatherAt(store: Store, f: Fetch, key: string, lat: number, lon: number, now: number, maxAgeMs: number): Promise<Weather | null> {
  const cached = await store.get<Weather>("kv/wx:" + key);
  if (cached && now - cached.at < maxAgeMs) return cached;
  const j = (await fetchJson(f,
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&current=temperature_2m,weather_code,is_day&daily=sunrise,sunset&timezone=auto&forecast_days=1&timeformat=unixtime`,
  )) as Record<string, any> | null;
  if (!j?.current) return cached;
  const w: Weather = {
    tempC: Math.round(j.current.temperature_2m), code: j.current.weather_code, isDay: j.current.is_day === 1,
    sunrise: (j.daily?.sunrise?.[0] ?? 0) * 1000, sunset: (j.daily?.sunset?.[0] ?? 0) * 1000,
    utcOffsetSec: j.utc_offset_seconds ?? 0, tz: j.timezone ?? "", at: now,
  };
  await store.set("kv/wx:" + key, w);
  return w;
}

/** Opaque per-tail prefix for leg ids, so public ids never reveal the registration. */
export function tailKey(tail: string): string {
  let h = 2166136261;
  for (const c of tail.toUpperCase()) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0).toString(36).slice(0, 4);
}

function tailAt(history: Settings["tailHistory"], t: number): string {
  let tail = history[0]?.tail ?? "";
  for (const h of history) if (h.from <= t) tail = h.tail;
  return tail;
}

export async function notify(f: Fetch, topic: string, title: string, body: string, tags: string, log?: string[]) {
  if (!topic) return;
  try {
    const r = await f(`https://ntfy.sh/${encodeURIComponent(topic)}`, { method: "POST", body, headers: { Title: title, Tags: tags, Priority: "default" }, signal: AbortSignal.timeout(8000) });
    log?.push(`ntfy ${r.status}: ${title}`);
  } catch (e) {
    log?.push(`ntfy failed: ${e}`);
  }
}

function whereIs(lat: number, lon: number, nearest: Nearest): string {
  const n = nearest(lat, lon, 150);
  return n ? `near ${placeName(n.ap)}` : `over ${waterName(lat, lon)}`;
}

/** Rotation dates come from her calendar when she has uploaded one; otherwise whatever Crew Mode set. */
function applyCalendar(s: Settings, blocks: RotationBlock[] | null, now: number): boolean {
  if (!blocks?.length) return false;
  const { current, last, next } = rotationNow(blocks, now);
  const want = current ? { start: current.start, end: current.end } : last ? { start: last.start, end: last.end } : next ? { start: next.start, end: null } : null;
  if (!want || (s.rotationStart === want.start && s.rotationEnd === want.end)) return false;
  s.rotationStart = want.start;
  s.rotationEnd = want.end;
  if (s.tailHistory[0]) s.tailHistory[0].from = Math.min(s.tailHistory[0].from, want.start);
  return true;
}

export async function poll(deps: PollDeps): Promise<{ log: string[] }> {
  const log: string[] = [];
  const store = deps.store, env = deps.env, f: Fetch = deps.fetch ?? ((u, i) => fetch(u, i));
  const now = deps.now ?? Date.now();
  const d = { store, fetch: f, now };
  let settings = await store.get<Settings>(K.settings);
  if (!settings) { settings = defaultSettings(now); await store.set(K.settings, settings); }
  let rotation = await store.get<{ blocks: RotationBlock[] }>(K.rotation);
  if (!rotation && deps.seedIcs) {
    const { parseIcs } = await import("./calendar.ts");
    const blocks = parseIcs(deps.seedIcs, now);
    if (blocks.length) { rotation = { blocks }; await store.set(K.rotation, { blocks, updatedAt: now }); log.push(`calendar seeded: ${blocks.length} rotations`); }
  }
  if (applyCalendar(settings, rotation?.blocks ?? null, now)) { await store.set(K.settings, settings); log.push("rotation dates from calendar"); }

  const nearest = makeNearest(deps.airports);
  const lookup = (icao: string) => { const r = deps.airports.find((a) => a[0] === icao); return r ? { icao: r[0], iata: r[1], name: r[2], city: r[3], cc: r[4], lat: r[5], lon: r[6] } : null; };
  const windowFrom = Math.max(settings.rotationStart - 2 * DAY, now - 30 * DAY);
  const tails = [...new Set(settings.tailHistory.map((h) => h.tail))];
  const types: Record<string, string | null> = (await store.get("kv/types")) ?? {};

  const samLegs: Leg[] = [];
  const perTail: Record<string, { legs: Leg[]; state: SamState }> = {};
  for (const tail of tails) {
    const { type, pts } = await ingestTail(d, tail, windowFrom, log);
    if (type) types[tail] = type;
    const res = segment(pts.filter((p) => p.t >= windowFrom), nearest, now, tailKey(tail) + "-");
    perTail[tail] = res;
    for (const l of res.legs) {
      const prev = await store.get<number>("kv/tz:" + (l.to?.icao ?? "-"));
      if (prev !== null) l.toTz = prev;
      if (tailAt(settings.tailHistory, l.offAt) === tail && l.offAt >= settings.rotationStart - DAY) samLegs.push(l);
    }
  }
  await store.set("kv/types", types);
  samLegs.sort((a, b) => a.offAt - b.offAt);

  // fill destination time zones (a few per poll)
  let tzBudget = 4;
  for (const l of samLegs) {
    if (l.toTz != null || !l.to || tzBudget <= 0) continue;
    tzBudget--;
    const w = await weatherAt(store, f, l.to.icao, l.to.lat, l.to.lon, now, 6 * HOUR);
    if (w) { l.toTz = w.utcOffsetSec; await store.set("kv/tz:" + l.to.icao, w.utcOffsetSec); }
  }
  await store.set(K.legs, samLegs);

  const curTail = settings.tailHistory[settings.tailHistory.length - 1]?.tail ?? tails[0];
  const cur = perTail[curTail];
  const sam: SamState = cur ? { ...cur.state } : { phase: "UNKNOWN", since: now, lastSeen: 0 };
  sam.type = types[curTail] ?? null;
  if (sam.phase === "PARKED" && sam.airport) sam.weather = await weatherAt(store, f, sam.airport.icao, sam.airport.lat, sam.airport.lon, now, 30 * 60_000);
  else if (sam.phase === "AIR" && sam.pos) sam.weather = await weatherAt(store, f, "air", sam.pos.lat, sam.pos.lon, now, 45 * 60_000);
  else if (sam.phase === "DARK" && sam.est) sam.weather = await weatherAt(store, f, "air", sam.est.lat, sam.est.lon, now, 60 * 60_000);

  const rounds = deriveRounds(samLegs, sam);
  const current = openRound(rounds, now);
  const prev = await store.get<State>(K.state);
  await store.set(K.state, { sam, samTail: curTail, rounds, currentRound: current, updatedAt: now });

  // a filed flight plan (FlightAware AeroAPI, optional) becomes the scheduled next stop while she's parked
  if (env.aeroApiKey && sam.phase === "PARKED") {
    const checkedAt = (await store.get<number>("kv/aeroCheckedAt")) ?? 0;
    if (now - checkedAt > HOUR) {
      await store.set("kv/aeroCheckedAt", now);
      const plan = await filedPlan(f, env.aeroApiKey, curTail, now, lookup);
      const sc = settings.scheduled;
      if (plan && (!sc || sc.icao !== plan.icao || sc.at !== plan.at)) {
        settings.scheduled = { ...plan, setAt: now, source: "filed" } as Settings["scheduled"];
        await store.set(K.settings, settings);
        log.push(`filed plan: ${plan.icao}`);
      } else if (!plan && sc && (sc as { source?: string }).source === "filed") {
        settings.scheduled = null;
        await store.set(K.settings, settings);
        log.push("filed plan gone");
      }
    }
  }

  // notifications: only for things that happened after the tracker first ran
  let since = await store.get<number>("kv/eventsSince");
  if (since === null) { since = now; await store.set("kv/eventsSince", now); }
  const stealth = settings.stealth;
  const topic = stealth === "FULL" ? "" : env.ntfyTopic;
  const fuzzy = stealth === "FUZZY";
  const sent = new Set((await store.get<string[]>(K.events)) ?? []);
  const emit = async (id: string, title: string, body: string, tags: string) => {
    if (sent.has(id)) return;
    sent.add(id);
    await notify(f, topic, title, body, tags, log);
  };
  const last = samLegs[samLegs.length - 1];
  const mail = (await store.get<{ at: number; hidden?: boolean }[]>(K.mail)) ?? [];
  for (const l of samLegs.slice(-3)) {
    if (l.offAt > since && now - l.offAt < 3 * HOUR) {
      await emit(`off-${l.id}`, "Wheels up", `✈️ Sam is wheels-up from ${fuzzy ? "somewhere" : placeName(l.from)}. Destination: classified. Place your bets!`, "airplane");
    }
    if (l.status === "landed" && l.onAt && l.onAt > since && now - l.onAt < 3 * HOUR) {
      const tz = l.toTz ?? Math.round((l.to?.lon ?? 0) / 15) * 3600;
      const wx = sam.airport?.icao === l.to?.icao ? sam.weather : null;
      const where = fuzzy ? `somewhere in ${l.to?.cc ?? "the world"}` : placeName(l.to);
      await emit(`on-${l.id}`, "Wheels down", `🛬 Sam landed in ${where} — ${clock(now, tz)} local${wx ? `, ${wx.tempC}°C` : ""}.`, "airplane_arrival");
      const prevOn = samLegs[samLegs.indexOf(l) - 1]?.onAt ?? 0;
      const n = mail.filter((m) => !m.hidden && m.at < l.onAt! && m.at > prevOn).length;
      if (n > 0) await emit(`mail-${l.id}`, "Landing Mail", `✉️ ${n} Landing Mail note${n > 1 ? "s" : ""} just delivered to Sam.`, "envelope");
    }
  }
  if (prev?.sam?.phase === "DARK" && sam.phase === "AIR" && sam.pos && last) {
    await emit(`reacq-${last.id}-${Math.floor(now / HOUR)}`, "Found her", `📡 Found her! Back on radar ${fuzzy ? "somewhere" : whereIs(sam.pos.lat, sam.pos.lon, nearest)}.`, "satellite");
  }
  await store.set(K.events, [...sent].slice(-500));
  log.push(`state ${sam.phase} ${sam.airport?.icao ?? ""} legs=${samLegs.length} round=${current?.id ?? "-"}`);
  return { log };
}
