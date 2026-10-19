import type { AirportRef, Leg, SamState, Snapshot } from "../../shared/types.ts";
import { destination, distNm } from "../../shared/geo.ts";
import { deadReckon } from "../../shared/legs.ts";
import { localOffset } from "../../shared/text.ts";
import { under, countryName, airport } from "./data.ts";
import type { Plane } from "./globe.ts";

export const MI_PER_NM = 1.15078;
export const EVEREST_FT = 29032;

/** Snapshot plus the moment it arrived, so the UI can extrapolate between polls. */
export interface Live {
  snap: Snapshot;
  receivedAt: number;
}

export function nowOf(l: Live): number {
  return l.snap.demo ? l.snap.now : l.snap.now + (Date.now() - l.receivedAt);
}

export function rotationLegs(s: Snapshot): Leg[] {
  return s.legs.filter((l) => l.offAt >= s.settings.rotationStart - 3_600_000);
}

export function currentLeg(s: Snapshot): Leg | null {
  return s.legs.find((l) => l.id === s.sam?.legId) ?? null;
}

/** Where to draw the jet right now: extrapolate a live fix for up to 3 minutes, dead-reckon while dark. */
export function planeNow(sam: SamState | null, now: number): Plane | null {
  if (!sam) return null;
  if (sam.phase === "AIR" && sam.pos) {
    const p = sam.pos;
    const dt = Math.min(Math.max(0, now - p.t), 180_000);
    const [lat, lon] = p.trk !== null && p.gs ? destination(p.lat, p.lon, p.trk, (p.gs * dt) / 3_600_000) : [p.lat, p.lon];
    return { lat, lon, trk: p.trk };
  }
  if (sam.phase === "DARK" && sam.pos) {
    const p = sam.pos;
    const e = deadReckon({ ...p, gnd: false }, now);
    return { lat: e.lat, lon: e.lon, trk: p.trk, ghost: true, radiusNm: e.radiusNm, from: { lat: p.lat, lon: p.lon } };
  }
  return null;
}

export type FlightPhase = "CLIMB" | "CRUISE" | "DESCENT" | "APPROACH" | "TAXI" | "PARKED" | "DARK" | "UNKNOWN" | "CLASSIFIED";

export function flightPhase(sam: SamState | null): FlightPhase {
  if (!sam) return "UNKNOWN";
  if (sam.phase === "CLASSIFIED") return "CLASSIFIED";
  if (sam.phase === "PARKED") return "PARKED";
  if (sam.phase === "DARK") return "DARK";
  if (sam.phase !== "AIR" || !sam.pos) return "UNKNOWN";
  const { alt, vr } = sam.pos;
  if ((alt ?? 0) < 300) return "TAXI";
  if ((vr ?? 0) > 500) return "CLIMB";
  if ((vr ?? 0) < -500) return (alt ?? 0) < 10000 ? "APPROACH" : "DESCENT";
  return "CRUISE";
}

export const fl = (alt: number | null) => (alt === null ? "---" : `FL${Math.round(alt / 100).toString().padStart(3, "0")}`);

/** Human place for the board and HUD. */
export function whereLabel(s: Snapshot, plane: Plane | null): { big: string; small: string; water: boolean } {
  const sam = s.sam;
  if (!sam || sam.phase === "CLASSIFIED") return { big: "Classified", small: "Secret mission mode", water: false };
  if (sam.phase === "PARKED" && sam.airport) {
    if (sam.fuzzy) return { big: `Somewhere in ${countryName(sam.airport.cc)}`, small: "Fuzzy mode — details delayed", water: false };
    const a = sam.airport;
    return { big: a.city || a.name, small: `${a.name} · ${a.icao}${a.iata ? " / " + a.iata : ""}`, water: false };
  }
  const at = plane ?? (sam.pos ? { lat: sam.pos.lat, lon: sam.pos.lon } : null);
  if (!at) return { big: "Off radar", small: "No recent position", water: false };
  const u = under(at.lat, at.lon);
  const big = `${sam.phase === "DARK" ? "Probably over " : "Over "}${u.name}`;
  const small = sam.fuzzy ? "Fuzzy mode — approximate" : sam.phase === "DARK" ? "Estimated — out of receiver range" : liveSmall(sam);
  return { big, small, water: u.water };
}

function liveSmall(sam: SamState): string {
  const p = sam.pos!;
  const bits = [fl(p.alt), p.gs ? `${Math.round(p.gs)} kt` : ""].filter(Boolean);
  return bits.join(" · ");
}

export interface Stats {
  legs: number;
  miles: number;
  hours: number;
  countries: string[];
  airports: AirportRef[];
  tzCrossed: number;
  maxAlt: number;
  longest: Leg | null;
  aboveEverestH: number;
}

export function stats(s: Snapshot): Stats {
  const legs = rotationLegs(s).filter((l) => l.status === "landed" || l.status === "enroute");
  let nm = 0, ms = 0, tz = 0, maxAlt = 0, above = 0;
  let longest: Leg | null = null;
  const cc = new Set<string>();
  const aps = new Map<string, AirportRef>();
  let prevTz: number | null = null;
  for (const l of legs) {
    nm += l.distNm;
    ms += (l.onAt ?? s.now) - l.offAt;
    maxAlt = Math.max(maxAlt, l.maxAlt);
    if (!longest || l.distNm > longest.distNm) longest = l;
    for (const a of [l.from, l.to]) if (a) { cc.add(a.cc); aps.set(a.icao, a); }
    const fromTz = prevTz ?? (l.from ? Math.round(l.from.lon / 15) * 3600 : null);
    const toTz = l.toTz ?? (l.to ? Math.round(l.to.lon / 15) * 3600 : null);
    if (fromTz !== null && toTz !== null) tz += Math.abs(toTz - fromTz) / 3600;
    prevTz = toTz;
    for (let i = 1; i < l.path.length; i++) if (l.path[i][2] >= 290 && l.path[i - 1][2] >= 290) above += (l.path[i][3] - l.path[i - 1][3]) / 60;
  }
  return {
    legs: legs.length, miles: nm * MI_PER_NM, hours: ms / 3_600_000, countries: [...cc].filter(Boolean), airports: [...aps.values()],
    tzCrossed: Math.round(tz), maxAlt, longest, aboveEverestH: above,
  };
}

/** Estimated duty day: legs chained with < 8 h on the ground, plus an hour of report time. */
export function dutyStart(s: Snapshot): number | null {
  const legs = [...s.legs].sort((a, b) => a.offAt - b.offAt);
  const i = legs.findIndex((l) => l.id === s.sam?.legId);
  if (i < 0) return null;
  let start = legs[i].offAt;
  for (let k = i - 1; k >= 0; k--) {
    const gap = start - (legs[k].onAt ?? legs[k].offAt);
    if (gap > 8 * 3_600_000) break;
    start = legs[k].offAt;
  }
  return start - 3_600_000;
}

export function offsetNow(s: Snapshot) {
  return localOffset(s.sam, s.legs);
}

/** The known next destination, until she lands there. */
export function scheduledNext(s: Snapshot): { ap: AirportRef; at: number | null } | null {
  const sc = s.settings.scheduled;
  const ap = sc ? airport(sc.icao) : null;
  if (!sc || !ap) return null;
  if (s.legs.some((l) => l.status === "landed" && l.to?.icao === sc.icao && (l.onAt ?? 0) > sc.setAt)) return null;
  return { ap, at: sc.at };
}

/** Rough block time for a jet at 480 kt plus 20 minutes for climb and descent. */
export function flightTimeMs(fromLat: number, fromLon: number, to: AirportRef, gsKt = 480): number {
  return (distNm(fromLat, fromLon, to.lat, to.lon) / Math.max(gsKt, 250)) * 3_600_000 + 20 * 60_000;
}

export function viewerOffsetSec(): number {
  return -new Date().getTimezoneOffset() * 60;
}

export function distanceFromHome(s: Snapshot, lat: number, lon: number): number {
  return distNm(s.settings.home.lat, s.settings.home.lon, lat, lon) * MI_PER_NM;
}
