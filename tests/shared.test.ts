import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { nNumberToHex } from "../shared/nnumber.ts";
import { destination, distNm, interpolate, subsolar } from "../shared/geo.ts";
import { parseLive, parseTrace, thin } from "../shared/trace.ts";
import { makeNearest, toRef, type AirportRow } from "../shared/airports.ts";
import { deadReckon, deriveRounds, openRound, segment } from "../shared/legs.ts";
import { DEMO_ROUTE, simulate } from "../shared/sim.ts";
import { leaderboard, score, scoreRound } from "../shared/derby.ts";
import { textLight, waterName, flag, clock } from "../shared/text.ts";
import type { Pt, PublicSettings, SamState } from "../shared/types.ts";

const rows = JSON.parse(readFileSync("data/airports.json", "utf8")) as AirportRow[];
const nearest = makeNearest(rows);
const byIcao = new Map(rows.map((r) => [r[0], toRef(r)]));
const ap = (icao: string) => byIcao.get(icao)!;
const H = 3_600_000;

describe("N-number → ICAO hex", () => {
  it("matches FAA allocation endpoints and known tails", () => {
    expect(nNumberToHex("N1")).toBe("a00001");
    expect(nNumberToHex("N99999")).toBe("adf7c7");
    expect(nNumberToHex("N1A")).toBe("a00002");
    expect(nNumberToHex("N1AZ")).toBe("a0001a");
    expect(nNumberToHex("N7509")).toBe("aa1d9c"); // verified against the live adsb.lol trace file
    expect(nNumberToHex("n7508")).toBe("aa1d79"); // 7508 sorts one bucket (35) below 7509
    expect(nNumberToHex("G-ABCD")).toBeNull();
    expect(nNumberToHex("N0")).toBeNull();
  });
});

describe("geo", () => {
  it("computes JFK→LHR great-circle distance", () => {
    expect(distNm(40.6398, -73.7789, 51.4706, -0.4619)).toBeCloseTo(2991, -1);
  });
  it("dead-reckons along a course", () => {
    const [lat, lon] = destination(0, 0, 90, 60);
    expect(lat).toBeCloseTo(0, 5);
    expect(lon).toBeCloseTo(1, 2);
  });
  it("interpolates the midpoint", () => {
    const [lat, lon] = interpolate(0, 0, 0, 90, 0.5);
    expect(lat).toBeCloseTo(0, 6);
    expect(lon).toBeCloseTo(45, 6);
  });
  it("puts the sun near the equator at the March equinox noon UTC", () => {
    const [lat, lon] = subsolar(Date.UTC(2026, 2, 20, 12, 0));
    expect(Math.abs(lat)).toBeLessThan(0.6);
    expect(Math.abs(lon)).toBeLessThan(3);
  });
});

describe("trace parsing", () => {
  it("parses readsb trace rows including ground and null altitudes", () => {
    const { pts, type } = parseTrace({
      t: "GL7T", timestamp: 1790100474.845,
      trace: [
        [0.0, 41.160004, -73.128494, "ground", 8.8, 143.4, 1, null, null, "adsb_icao"],
        [95.86, 41.15972, -73.128433, null, 79.0, null, 0, null, null, "adsb_icao"],
        [113.34, 41.167603, -73.118164, 25, 159.8, 44.0, 4, 3328, null, "adsb_icao", 275, 3328],
      ],
    });
    expect(type).toBe("GL7T");
    expect(pts).toHaveLength(3);
    expect(pts[0]).toMatchObject({ gnd: true, alt: 0, t: 1790100474845 });
    expect(pts[1].alt).toBeNull();
    expect(pts[2]).toMatchObject({ alt: 25, vr: 3328, trk: 44 });
  });
  it("parses the live API and back-dates by seen_pos", () => {
    const { pt } = parseLive({ now: 1_000_000, ac: [{ lat: 1, lon: 2, alt_baro: 45000, gs: 480, track: 90, seen_pos: 3.5, t: "GL7T" }] });
    expect(pt).toMatchObject({ t: 996_500, alt: 45000, gnd: false });
    expect(parseLive({ now: 1, ac: [] }).pt).toBeNull();
  });
  it("thins and rejects teleport glitches", () => {
    const base: Pt = { t: 0, lat: 40, lon: -70, alt: 40000, gnd: false, gs: 480, trk: 90, vr: 0 };
    const pts: Pt[] = [];
    for (let i = 0; i < 120; i++) pts.push({ ...base, t: i * 10_000, lon: -70 + i * 0.02 });
    pts.splice(50, 0, { ...base, t: 495_000, lat: 10 }); // glitch
    const out = thin(pts);
    expect(out.length).toBeLessThan(30);
    expect(out.every((p) => p.lat === 40)).toBe(true);
  });
});

describe("leg segmentation on a simulated rotation", () => {
  const anchor = Date.UTC(2026, 8, 20, 12, 0);
  const { pts, times } = simulate(DEMO_ROUTE, ap, 5, anchor);
  const end = times[times.length - 1].onAt + 3 * H;

  it("recovers every leg with exact airports and accurate times, bridging ocean gaps", () => {
    const { legs, state } = segment(pts, nearest, end);
    expect(legs.map((l) => `${l.from?.icao}-${l.to?.icao}`)).toEqual(DEMO_ROUTE.map((r) => `${r.from}-${r.to}`));
    legs.forEach((l, i) => {
      expect(l.status).toBe("landed");
      expect(Math.abs(l.offAt - times[i].offAt)).toBeLessThan(6 * 60_000);
      expect(Math.abs(l.onAt! - times[i].onAt)).toBeLessThan(6 * 60_000);
      expect(l.path.length).toBeLessThanOrEqual(150);
    });
    expect(legs[0].gap).toBe(true);
    expect(legs[1].gap).toBe(false);
    expect(state.phase).toBe("PARKED");
    expect(state.airport?.icao).toBe("KVNY");
  });

  it("reports AIR mid-flight, DARK inside an ocean gap, then PARKED", () => {
    const t = times[5];
    const mid = t.offAt + 0.2 * (t.onAt - t.offAt);
    expect(segment(pts, nearest, mid).state.phase).toBe("AIR");
    const inGap = t.offAt + 0.5 * (t.onAt - t.offAt);
    const dark = segment(pts, nearest, inGap).state;
    expect(dark.phase).toBe("DARK");
    expect(dark.est!.radiusNm).toBeGreaterThan(10);
    const after = segment(pts, nearest, t.onAt + 2 * H).state;
    expect(after).toMatchObject({ phase: "PARKED" });
    expect(after.airport?.icao).toBe("TNCM");
  });

  it("infers a landing when the transponder goes quiet on approach", () => {
    const t = times[2];
    const cut = pts.filter((p) => p.t < t.onAt - 3 * 60_000);
    const { legs, state } = segment(cut, nearest, t.onAt + 20 * 60_000);
    expect(legs[legs.length - 1]).toMatchObject({ status: "landed" });
    expect(legs[legs.length - 1].to?.icao).toBe("OMDW");
    expect(state.phase).toBe("PARKED");
  });

  it("splits legs when the aircraft lands and departs inside a coverage gap", () => {
    // drop everything from mid-cruise of leg 1 until leg 2 is climbing out
    const a = times[1], b = times[2];
    const cut = pts.filter((p) => !(p.t > a.offAt + 0.5 * (a.onAt - a.offAt) && p.t < b.offAt + 4 * 60_000));
    const { legs } = segment(cut, nearest, end);
    const l1 = legs.find((l) => l.from?.icao === "EGGW")!;
    expect(l1.to?.icao).toBe("LFMN");
    expect(l1.gap).toBe(true);
    const l2 = legs.find((l) => l.offAt > l1.offAt)!;
    expect(l2.from?.icao).toBe("LFMN");
    expect(l2.to?.icao).toBe("OMDW");
  });

  it("opens a derby round while parked and answers it after the next landing", () => {
    const t = times[5];
    const before = segment(pts, nearest, t.offAt - H);
    const rounds = deriveRounds(before.legs, before.state);
    const open = openRound(rounds, t.offAt - H)!;
    expect(open.from?.icao).toBe("LSGG");
    const later = segment(pts, nearest, t.onAt + H);
    const r2 = deriveRounds(later.legs, later.state).find((r) => r.id === open.id)!;
    expect(r2.answer?.icao).toBe("TNCM");
    const inFlight = segment(pts, nearest, t.offAt + 31 * 60_000);
    expect(openRound(deriveRounds(inFlight.legs, inFlight.state), t.offAt + 31 * 60_000)).toBeNull();
  });
});

describe("dead reckoning", () => {
  it("caps extrapolation at 8 hours and grows the error circle", () => {
    const q: Pt = { t: 0, lat: 50, lon: -30, alt: 45000, gnd: false, gs: 480, trk: 270, vr: 0 };
    const a = deadReckon(q, H);
    const b = deadReckon(q, 20 * H);
    expect(distNm(50, -30, a.lat, a.lon)).toBeCloseTo(480, -1);
    expect(b.radiusNm).toBe(Math.round(10 + 480 * 8 * 0.08));
  });
});

describe("derby", () => {
  it("scores distance with exact and near bonuses", () => {
    expect(score(0, true)).toBe(1500);
    expect(score(30, false)).toBe(Math.round(1000 * Math.exp(-30 / 800)) + 250);
    expect(score(800, false)).toBe(368);
  });
  it("ranks a round and excludes insider picks from the season table", () => {
    const round = { id: "r-x", from: ap("LSGG"), openedAt: 0, closesAt: 1, answer: ap("TNCM") };
    const picks = [
      { id: "1", round: "r-x", who: "Maya", icao: "TNCM", at: 1, insider: false },
      { id: "2", round: "r-x", who: "Ray", icao: "TFFR", at: 2, insider: false },
      { id: "3", round: "r-x", who: "Sam", icao: "TNCM", at: 3, insider: true },
    ];
    const s = scoreRound(round, picks, (i) => byIcao.get(i) ?? null);
    expect(s[0].pick.who).toBe("Maya");
    expect(s[0].exact).toBe(true);
    const lb = leaderboard([round], picks, (i) => byIcao.get(i) ?? null);
    expect(lb.map((r) => r.who)).toEqual(["Maya", "Ray"]);
  });
});

describe("can I text Sam?", () => {
  const settings: PublicSettings = { dnd: false, dndMsg: "", status: "", rotationStart: 0, rotationEnd: null, home: { name: "St. Petersburg", lat: 27.77, lon: -82.64 } };
  const now = Date.UTC(2026, 8, 23, 14, 0);
  const parked = (sinceMin: number): SamState => ({ phase: "PARKED", airport: ap("LFMN"), since: now - sinceMin * 60_000, lastSeen: now });
  it("is RED while flying", () => {
    const s: SamState = { phase: "AIR", pos: { lat: 50, lon: -30, alt: 45000, gs: 480, trk: 270, vr: 0, t: now }, since: now - H, lastSeen: now };
    expect(textLight(s, settings, "OFF", now, 0, "Over the North Atlantic")).toMatchObject({ light: "RED", detail: "She's working at FL450, over the North Atlantic." });
  });
  it("is AMBER right after landing and at night, GREEN otherwise", () => {
    expect(textLight(parked(20), settings, "OFF", now, 7200, "").light).toBe("AMBER");
    expect(textLight(parked(300), settings, "OFF", now, 10 * 3600, "").light).toBe("AMBER"); // midnight local
    const g = textLight(parked(300), settings, "OFF", now, 7200, "");
    expect(g).toMatchObject({ light: "GREEN", detail: "4:00 pm in Nice and she's on the ground." });
  });
  it("respects Do Not Disturb", () => {
    expect(textLight(parked(300), { ...settings, dnd: true, dndMsg: "Spa day" }, "OFF", now, 7200, "")).toMatchObject({ light: "RED", detail: "Spa day" });
  });
});

describe("words", () => {
  it("names oceans and seas", () => {
    expect(waterName(50, -30)).toBe("the North Atlantic");
    expect(waterName(25, -90)).toBe("the Gulf of Mexico");
    expect(waterName(35, 18)).toBe("the Mediterranean");
    expect(waterName(-10, 80)).toBe("the Indian Ocean");
    expect(waterName(30, -150)).toBe("the North Pacific");
  });
  it("makes flags and clocks", () => {
    expect(flag("FR")).toBe("🇫🇷");
    expect(clock(Date.UTC(2026, 0, 1, 13, 5), 3600)).toBe("2:05 pm");
  });
});

describe("homecoming bet", () => {
  it("scores by days off and breaks ties by who called it first", async () => {
    const { scoreBack, localDay } = await import("../shared/derby.ts");
    const land = Date.UTC(2026, 9, 1, 1, 30); // 9:30 pm Sep 30 in New York
    const day = localDay(land, -4 * 3600);
    expect(new Date(day * 86_400_000).toISOString().slice(0, 10)).toBe("2026-09-30");
    const mk = (who: string, d: number, at: number) => ({ id: who, round: "back-1", who, icao: "KTEB", at, insider: false, guessDay: d });
    const r = scoreBack([mk("late", day, 5), mk("early", day, 1), mk("off2", day + 2, 0)], day);
    expect(r.map((x) => [x.pick.who, x.off, x.points])).toEqual([["early", 0, 1000], ["late", 0, 1000], ["off2", 2, 250]]);
  });
});

describe("flight deck math", () => {
  it("reconstructs pitch and bank from ADS-B", async () => {
    const { pitchFrom, bankFrom } = await import("../web/src/pfd.ts");
    expect(pitchFrom(0, 480)).toBeCloseTo(2.5, 5); // level cruise deck angle
    expect(pitchFrom(3000, 300)).toBeGreaterThan(7); // climbing
    expect(pitchFrom(-2500, 400)).toBeLessThan(0);
    expect(bankFrom(3, 450)).toBeCloseTo(30, 0); // standard-rate turn at 450 kt caps at 30°
    expect(bankFrom(0.5, 450)).toBeCloseTo(Math.atan((450 * 0.5144 * 0.5 * Math.PI / 180) / 9.81) * 180 / Math.PI, 3);
  });
  it("derives ground speed per segment of the simplified path and appends the live fix", async () => {
    const { profileOf } = await import("../web/src/profile.ts");
    const leg = { id: "x", from: null, to: null, offAt: 0, onAt: null, status: "enroute" as const, maxAlt: 45000, distNm: 0, gap: true,
      path: [[40, -70, 0, 0], [40, -69, 350, 8], [40, -60, 450, 120], [40, -59, 450, 128]] as [number, number, number, number][] };
    const s = profileOf(leg, { t: 130 * 60_000, alt: 45000, gs: 480 });
    expect(s[1].gs).toBeGreaterThan(300);
    expect(s[2].gs).toBeGreaterThan(200); // long simplified cruise segment is an average, not a gap
    expect(s[s.length - 1]).toMatchObject({ alt: 45000, gs: 480 });
  });
});
