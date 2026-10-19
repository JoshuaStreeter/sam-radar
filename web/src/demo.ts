import type { ChangeRequest, Leg, Mail, Pick, PublicSettings, SamState, Snapshot, Weather } from "../../shared/types.ts";
import { DEMO_ROUTE, simulate } from "../../shared/sim.ts";
import { deriveRounds, segment } from "../../shared/legs.ts";
import { subsolar, distNm } from "../../shared/geo.ts";
import { airport, nearest } from "./data.ts";

const MIN = 60_000;

/** Which landed leg delivers a note written at `at` (first landing after it). */
export function deliveryLeg(legs: Leg[], at: number, now: number): Leg | null {
  return legs.filter((l) => l.status === "landed" && l.onAt !== null && l.onAt > at && l.onAt <= now).sort((a, b) => a.onAt! - b.onAt!)[0] ?? null;
}

function fakeWeather(lat: number, lon: number, now: number): Weather {
  const [sLat, sLon] = subsolar(now);
  const day = distNm(lat, lon, sLat, sLon) < 90 * 60;
  const off = Math.round(lon / 15) * 3600;
  const base = new Date(now + off * 1000);
  const mid = Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate()) - off * 1000;
  return {
    tempC: Math.round(30 - Math.abs(lat) * 0.45 + (day ? 3 : -3)), code: day ? 1 : 0, isDay: day,
    sunrise: mid + 6.6 * 3_600_000, sunset: mid + 18.9 * 3_600_000, utcOffsetSec: off, tz: "", at: now,
  };
}

const NAMES = ["Maya", "Tío Ray", "Coach Dee", "Priya", "Big Mike", "Aunt Lou"];

/**
 * A self-running pretend rotation. The Geneva → St. Maarten leg departs ~20 simulated minutes after start,
 * with a mid-Atlantic coverage gap, so every feature gets exercised within a few real minutes.
 */
export class DemoWorld {
  speed = 60;
  private realStart = Date.now();
  private simStart: number;
  private pts;
  private times;
  picks: Pick[] = [];
  requests: ChangeRequest[] = [{ id: 1, body: "Make the globe glow pink on my birthday", at: Date.now() - 86_400_000, status: "done", reply: "Done — it'll be pink all day on the 14th." }];
  mail: Mail[] = [];
  settings: PublicSettings;

  constructor() {
    this.simStart = Math.floor(Date.now() / MIN) * MIN;
    const sim = simulate(DEMO_ROUTE, (i) => airport(i)!, 5, this.simStart + 20 * MIN);
    this.pts = sim.pts;
    this.times = sim.times;
    const t = this.times;
    this.settings = {
      dnd: false, dndMsg: "", status: "Espresso in hand, lipstick on. Caribbean, here we come?",
      rotationStart: t[0].offAt - 3 * 3_600_000, rotationEnd: t[t.length - 1].onAt + 36 * 3_600_000,
      home: { name: "St. Petersburg", lat: 27.7676, lon: -82.6403 },
      ...({ tails: ["N123SR", "N456SR"], samTail: "N123SR", stealth: "OFF" } as object),
      backBet: { icao: "KVNY", since: t[0].offAt },
    };
    this.seed();
  }

  now(): number {
    return this.simStart + (Date.now() - this.realStart) * this.speed;
  }

  /** Skip the simulated clock forward (used by the demo controls and visual QA). */
  jump(ms: number) {
    this.simStart += ms;
  }

  setSpeed(x: number) {
    const n = this.now();
    this.speed = x;
    this.realStart = Date.now();
    this.simStart = n;
  }

  private seed() {
    const t = this.times;
    const legs = segment(this.pts, nearest, t[t.length - 1].onAt + MIN, "demo-").legs;
    const guesses: Record<number, string[]> = {
      1: ["LFMN", "EGLL", "LFPB", "LSGG", "EHAM", "LEBL"],
      2: ["OMDB", "OMDW", "LLBG", "OTHH", "LGAV", "HECA"],
      3: ["VRMM", "FMEE", "VCBI", "OMDW", "VABB", "HKJK"],
      4: ["LSGG", "LSZH", "LFMN", "EGGW", "LIMC", "LFPB"],
      5: ["TFFR", "KTEB", "TNCM", "LFPB", "MYNN", "TJSJ"],
    };
    for (const [idx, list] of Object.entries(guesses)) {
      const l = legs[Number(idx) - 1];
      if (!l) continue;
      const round = "r-" + l.id;
      list.forEach((icao, k) => this.picks.push({ id: `${idx}-${k}`, round, who: NAMES[k], icao, at: l.onAt! + (k + 1) * 17 * MIN, insider: false }));
      if (Number(idx) === 5) this.picks.push({ id: "5-sam", round, who: "Sam", icao: "TNCM", at: l.onAt! + 3 * 3_600_000, insider: true });
    }
    const home = Math.floor((this.times[this.times.length - 1].onAt - 7 * 3_600_000) / 86_400_000);
    [["Maya", -2], ["Tío Ray", 1], ["Coach Dee", 0], ["Priya", 4], ["Big Mike", -1]].forEach(([who, off], i) =>
      this.picks.push({ id: "b" + i, round: `back-${this.settings.backBet!.since}`, who: who as string, icao: "KVNY", at: this.times[0].offAt + (i + 1) * 3_600_000, insider: false, guessDay: home + (off as number) }));
    const notes: [string, string, string, boolean, number][] = [
      ["Maya", "Bring me back one (1) tiny hotel soap and a story I can't repeat at brunch.", "🧼", true, 1],
      ["Tío Ray", "The dog misses you. The dog is lying. He's fine. I miss you.", "🐶", true, 2],
      ["Coach Dee", "Hydrate, stretch those calves, and do NOT let the jet lag win.", "💧", true, 4],
      ["Priya", "Saw your plane over the ocean on the globe and screamed a little.", "🌍", true, 5],
      ["Big Mike", "Publix subs on me when you're home. Chicken tender, obviously.", "🥪", true, 5],
      ["Aunt Lou", "Wear sunscreen in St. Maarten. I mean it, Samantha.", "☀️", false, 5],
    ];
    notes.forEach(([who, body, stamp, reelOk, legIdx], i) => {
      const l = this.times[legIdx];
      this.mail.push({ id: "m" + i, who, body, stamp, reelOk, at: l.offAt - (3 + i) * 3_600_000 + 20 * MIN, deliveredAt: null, deliveredTo: null, deliveredTz: null });
    });
  }

  snapshot(): Snapshot {
    const now = this.now();
    const seg = segment(this.pts, nearest, now, "demo-");
    const legs = seg.legs.map((l) => ({ ...l, toTz: l.to ? Math.round(l.to.lon / 15) * 3600 : null }));
    const sam: SamState = { ...seg.state, type: "GL7T" };
    const at = sam.airport ?? (sam.est ? { lat: sam.est.lat, lon: sam.est.lon } : sam.pos);
    if (at) sam.weather = fakeWeather(at.lat, at.lon, now);
    const mail = this.mail.map((m) => {
      const d = deliveryLeg(legs, m.at, now);
      return { ...m, body: d ? m.body : null, deliveredAt: d?.onAt ?? null, deliveredTo: d?.to ?? null, deliveredTz: d?.toTz ?? null };
    }).filter((m) => m.at <= now);
    return {
      v: now, now, stealth: "OFF", sam, legs, settings: this.settings,
      picks: this.picks.filter((p) => p.at <= now), mail, rounds: deriveRounds(legs, sam), admin: true, demo: true, requests: this.requests,
    };
  }
}
