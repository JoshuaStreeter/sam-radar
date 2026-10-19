import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { toRef, type AirportRow } from "../shared/airports.ts";
import { DEMO_ROUTE, simulate } from "../shared/sim.ts";
import type { Pt, Snapshot } from "../shared/types.ts";
import { MemoryStore, envFrom } from "../server/store.ts";
import { api, dropGuide, K, researchBrief, type Ctx } from "../server/core.ts";
import { poll } from "../server/poll.ts";
import { parseIcs, rotationNow } from "../server/calendar.ts";

const rows = JSON.parse(readFileSync("data/airports.json", "utf8")) as AirportRow[];
const byIcao = new Map(rows.map((r) => [r[0], toRef(r)]));
const ap = (icao: string) => byIcao.get(icao)!;
const H = 3_600_000, DAY = 24 * H;

const env = envFrom({ FRIENDS_PASS: "pass", ADMIN_PIN: "1234", NTFY_TOPIC: "t-alerts", REQUEST_TOPIC: "t-req", AEROAPI_KEY: "k" });

/** A pretend internet: adsb.lol traces cut from the simulated rotation, Open-Meteo, ntfy, AeroAPI, the guides file. */
function fakeNet(pts: Pt[], clock: () => number, hooks: { aero?: () => unknown } = {}) {
  const sent: string[] = [];
  const f = async (url: string, init?: RequestInit): Promise<Response> => {
    const now = clock();
    if (url.includes("trace_full_")) {
      const dayMatch = /globe_history\/(\d{4})\/(\d{2})\/(\d{2})/.exec(url);
      const from = dayMatch ? Date.UTC(+dayMatch[1], +dayMatch[2] - 1, +dayMatch[3]) : now - DAY;
      const to = dayMatch ? from + DAY : now;
      const sel = pts.filter((p) => p.t >= from && p.t < to && p.t <= now);
      if (!sel.length) return new Response("", { status: 404 });
      const base = sel[0].t / 1000;
      return Response.json({ timestamp: base, t: "GL7T", trace: sel.map((p) => [p.t / 1000 - base, p.lat, p.lon, p.gnd ? "ground" : p.alt, p.gs, p.trk, 0, p.vr]) });
    }
    if (url.includes("api.adsb.lol/v2/hex")) return Response.json({ ac: [], now: now });
    if (url.includes("open-meteo")) return Response.json({ current: { temperature_2m: 21, weather_code: 1, is_day: 1 }, daily: { sunrise: [now / 1000], sunset: [now / 1000 + 40000] }, utc_offset_seconds: 3600, timezone: "Europe/Paris" });
    if (url.includes("ntfy.sh")) { sent.push(`${init?.headers && (init.headers as Record<string, string>).Title}: ${init?.body}`); return new Response("ok"); }
    if (url.includes("aeroapi")) return Response.json(hooks.aero?.() ?? { flights: [] });
    return new Response("", { status: 404 });
  };
  return { f, sent };
}

describe("backend on the simulated rotation", () => {
  const anchor = Date.UTC(2026, 8, 20, 12, 0);
  const { pts, times } = simulate(DEMO_ROUTE, ap, 5, anchor);
  const start = pts[0].t;
  let now = start;
  const store = new MemoryStore();
  const net = fakeNet(pts, () => now, {
    aero: () => ({ flights: [{ status: "Scheduled", scheduled_out: new Date(now + 5 * H).toISOString(), origin: { code_icao: "KVNY" }, destination: { code_icao: "PHOG" } }] }),
  });
  const ctx = (): Ctx => ({ store, env, now, airport: (i) => byIcao.get(i) ?? null, notify: async () => {} });
  const run = () => poll({ store, env, airports: rows, fetch: net.f, now });

  it("tracks the rotation poll by poll and ends parked with every leg landed", async () => {
    await store.set(K.settings, { ...((await store.get(K.settings)) ?? {}), tails: ["N7509"], tailHistory: [{ tail: "N7509", from: start - DAY }], stealth: "OFF", dnd: false, dndMsg: "", status: "", rotationStart: start - DAY, rotationEnd: null, home: { name: "St. Petersburg", lat: 27.77, lon: -82.64 } });
    await run(); // first run sets eventsSince
    const end = times[times.length - 1].onAt + 3 * H;
    for (now = start + 2 * H; now < end; now += 90 * 60_000) await run();
    now = end;
    const { log } = await run();
    expect(log[log.length - 1]).toMatch(/state PARKED KVNY legs=9/);
    const snap = (await api(ctx(), { action: "snapshot", role: "admin" })) as Snapshot;
    expect(snap.legs.map((l) => `${l.from?.icao}-${l.to?.icao}`)).toEqual(DEMO_ROUTE.map((r) => `${r.from}-${r.to}`));
    expect(snap.legs.every((l) => l.status === "landed")).toBe(true);
    expect(net.sent.some((s) => s.startsWith("Wheels up"))).toBe(true);
    expect(net.sent.some((s) => s.startsWith("Wheels down"))).toBe(true);
    // no identifiers in what a friend sees
    const friend = JSON.stringify(await api(ctx(), { action: "snapshot" }));
    expect(friend).not.toMatch(/N7509|aa1d9c/i);
  });

  it("turns a filed flight plan into the scheduled next stop and takes a guide back only for a current stop", async () => {
    const s = (await api(ctx(), { action: "snapshot", role: "admin" })) as Snapshot;
    expect(s.settings.scheduled?.icao).toBe("PHOG");
    const brief = await researchBrief(ctx());
    expect(brief.targets.map((t) => `${t.icao}:${t.why}`)).toEqual(["PHOG:filed flight plan", "KVNY:on the ground there now"]);
    expect(JSON.stringify(brief)).not.toMatch(/N7509|pass|1234/);
    const guide = { city: "Maui", intro: "Aloha", sections: [{ title: "Tonight", items: [{ name: "Paia Fish Market", why: "fresh fish" }] }] };
    expect(await dropGuide(ctx(), "1.2.3.4", { icao: "PHOG", guide })).toEqual({ ok: true });
    expect(await dropGuide(ctx(), "1.2.3.4", { icao: "LFMN", guide })).toMatchObject({ status: 409 });
    expect(await dropGuide(ctx(), "1.2.3.4", { icao: "KVNY", guide: { sections: "nope" } })).toMatchObject({ status: 400 });
    expect((await researchBrief(ctx())).guides.map((g) => g.icao)).toContain("PHOG");
  });

  it("takes bets and mail from friends, crew-only writes from the PIN, and sanitizes stealth", async () => {
    const snap = (await api(ctx(), { action: "snapshot" })) as Snapshot;
    const round = snap.rounds.find((r) => r.closesAt === null)!;
    expect(round).toBeTruthy();
    expect(await api(ctx(), { action: "pick", who: "Maya", icao: "KTEB", round: round.id, ip: "a" })).toEqual({ ok: true });
    expect(await api(ctx(), { action: "pick", who: "Maya", icao: "XXXX", round: round.id, ip: "a" })).toMatchObject({ status: 400 });
    expect(await api(ctx(), { action: "mail", who: "Maya", body: "Safe flight!", ip: "a" })).toEqual({ ok: true });
    expect(await api(ctx(), { action: "settings", patch: { stealth: "FUZZY" }, ip: "a" })).toMatchObject({ status: 403 });
    expect(await api(ctx(), { action: "settings", role: "admin", patch: { stealth: "FUZZY" } })).toEqual({ ok: true });
    const fuzzy = (await api(ctx(), { action: "snapshot" })) as Snapshot;
    expect(fuzzy.sam?.fuzzy).toBe(true);
    expect(fuzzy.sam?.airport?.icao).toBe("");
    expect(fuzzy.settings.scheduled).toBeNull();
    expect((await researchBrief(ctx())).targets).toEqual([]); // nothing about where she is leaves while stealthy
    expect(await api(ctx(), { action: "settings", role: "admin", patch: { stealth: "FULL" } })).toEqual({ ok: true });
    const full = (await api(ctx(), { action: "snapshot" })) as Snapshot;
    expect(full.sam?.phase).toBe("CLASSIFIED");
    expect(full.legs).toEqual([]);
    await api(ctx(), { action: "settings", role: "admin", patch: { stealth: "OFF" } });
    expect(await api(ctx(), { action: "request", role: "admin", body: "Make the globe pink" })).toEqual({ ok: true });
    const admin = (await api(ctx(), { action: "snapshot", role: "admin" })) as Snapshot;
    expect(admin.requests?.[0].body).toBe("Make the globe pink");
    expect(admin.mail[0].body).toBeNull(); // sealed until the next landing
  });
});

describe("rotation calendar", () => {
  const ics = readFileSync("seed/sam-schedule.ics", "utf8");
  it("expands a 4-weekly 15-days-on rule into date blocks", () => {
    const blocks = parseIcs(ics, Date.UTC(2026, 9, 19));
    expect(blocks[0]).toEqual({ start: Date.UTC(2026, 0, 8), end: Date.UTC(2026, 0, 23) });
    expect(blocks.length).toBe(13);
    expect(blocks.every((b) => (b.end - b.start) / DAY === 15)).toBe(true);
    const oct = rotationNow(blocks, Date.UTC(2026, 9, 19, 12));
    expect(oct.current).toEqual({ start: Date.UTC(2026, 9, 15), end: Date.UTC(2026, 9, 30) });
    expect(oct.next?.start).toBe(Date.UTC(2026, 10, 12));
  });
  it("is loaded through the API and drives the rotation dates on the next poll", async () => {
    const store = new MemoryStore();
    const now = Date.UTC(2026, 9, 19, 12);
    const ctx: Ctx = { store, env, now, airport: (i) => byIcao.get(i) ?? null, notify: async () => {} };
    expect(await api(ctx, { action: "calendar", role: "admin", ics })).toEqual({ ok: true, blocks: 13 });
    const net = fakeNet([], () => now);
    await poll({ store, env, airports: rows, fetch: net.f, now });
    const s = (await api(ctx, { action: "snapshot", role: "admin" })) as Snapshot & { settings: { rotation?: { current: unknown } } };
    expect(s.settings.rotationStart).toBe(Date.UTC(2026, 9, 15));
    expect(s.settings.rotationEnd).toBe(Date.UTC(2026, 9, 30));
    expect(s.settings.rotation?.current).toBeTruthy();
  });
});
