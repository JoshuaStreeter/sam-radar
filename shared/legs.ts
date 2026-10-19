import type { AirportRef, Leg, PathRow, Pt, Round, SamState } from "./types.ts";
import type { Nearest } from "./airports.ts";
import { destination, distNm } from "./geo.ts";

export const GAP_MS = 15 * 60_000;
export const LIVE_MS = 5 * 60_000;
export const LAND_INFER_MS = 8 * 60_000;
export const MAX_DARK_MS = 14 * 3_600_000;
export const MAX_DR_MS = 8 * 3_600_000;
export const ROUND_GRACE_MS = 30 * 60_000;

type Cls = "A" | "G" | "U";

export function classify(p: Pt): Cls {
  if (p.gnd) return "G";
  if (p.gs !== null && p.gs < 45) return "G";
  if (p.alt === null) return p.gs !== null && p.gs > 90 ? "A" : "U";
  return "A";
}

interface Open {
  pts: Pt[];
  from: AirportRef | null;
  offAt: number;
  gap: boolean;
}

export interface SegmentResult {
  legs: Leg[];
  state: SamState;
}

const HOUR = 3_600_000;
const legId = (prefix: string, offAt: number) => prefix + Math.round(offAt / 60_000).toString(36);

function arrivalAt(q: Pt, to: AirportRef | null): number {
  if (!to) return q.t + 5 * 60_000;
  const gs = Math.max(q.gs ?? 250, 140);
  return q.t + Math.round((distNm(q.lat, q.lon, to.lat, to.lon) / gs) * HOUR);
}

function climbingLow(p: Pt): boolean {
  return p.alt !== null && p.alt < 12000 && (p.vr === null || p.vr >= -300);
}

function onApproach(q: Pt): boolean {
  if (q.alt === null) return false;
  return q.alt < 5000 ? q.vr === null || q.vr <= 300 : q.alt < 11000 && q.vr !== null && q.vr < -300;
}

/** Airport an approaching aircraft is most likely heading for: project ~3 nm per 1,000 ft along track. */
function approachAirport(q: Pt, nearest: Nearest): AirportRef | null {
  const ahead = ((q.alt ?? 0) / 1000) * 3;
  const [lat, lon] = q.trk === null ? [q.lat, q.lon] : destination(q.lat, q.lon, q.trk, ahead);
  return nearest(lat, lon, 15)?.ap ?? nearest(q.lat, q.lon, 25)?.ap ?? null;
}

type GapVerdict =
  | { kind: "continue" }
  | { kind: "landed"; to: AirportRef | null; onAt: number | null; nextFrom: AirportRef | null };

/** Decide what happened while the transponder was unseen between two airborne reports q → p. */
export function judgeGap(q: Pt, p: Pt, nearest: Nearest): GapVerdict {
  const hrs = (p.t - q.t) / HOUR;
  const d = distNm(q.lat, q.lon, p.lat, p.lon);
  const kt = d / hrs;
  if (onApproach(q)) {
    const to = approachAirport(q, nearest);
    if (to) {
      const pFrom = climbingLow(p) ? nearest(p.lat, p.lon, 25)?.ap ?? null : null;
      return { kind: "landed", to, onAt: Math.min(arrivalAt(q, to), p.t), nextFrom: pFrom ?? (d < 30 ? to : null) };
    }
  }
  const plausibleCruise = kt <= 600 && (hrs <= 0.75 || kt >= 300) && hrs < 12;
  if (!climbingLow(p) && plausibleCruise) return { kind: "continue" };
  if (climbingLow(p)) {
    const x = nearest(p.lat, p.lon, 25)?.ap ?? null;
    if (x) {
      return { kind: "landed", to: x, onAt: Math.min(arrivalAt(q, x), p.t - 20 * 60_000), nextFrom: x };
    }
    if (plausibleCruise) return { kind: "continue" };
  }
  return { kind: "landed", to: null, onAt: null, nextFrom: null };
}

/** Ramer–Douglas–Peucker on lat/lon (degrees, longitude scaled by cos(lat)), capped at `max` points. */
export function simplify(pts: Pt[], max = 150): Pt[] {
  if (pts.length <= 2) return pts;
  let tol = 0.01;
  let out = rdp(pts, tol);
  while (out.length > max) {
    tol *= 1.6;
    out = rdp(pts, tol);
  }
  return out;
}

function rdp(pts: Pt[], tol: number): Pt[] {
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let idx = -1, dmax = 0;
    const A = pts[a], B = pts[b];
    const k = Math.cos((A.lat * Math.PI) / 180);
    const bx = unwrap(B.lon - A.lon) * k, by = B.lat - A.lat;
    const len2 = bx * bx + by * by;
    for (let i = a + 1; i < b; i++) {
      const px = unwrap(pts[i].lon - A.lon) * k, py = pts[i].lat - A.lat;
      let d: number;
      if (len2 === 0) d = Math.hypot(px, py);
      else {
        const t = Math.max(0, Math.min(1, (px * bx + py * by) / len2));
        d = Math.hypot(px - t * bx, py - t * by);
      }
      if (d > dmax) { dmax = d; idx = i; }
    }
    if (dmax > tol && idx > 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

const unwrap = (d: number) => ((d + 540) % 360) - 180;

function buildLeg(prefix: string, o: Open, to: AirportRef | null, onAt: number | null, status: Leg["status"], gap: boolean): Leg {
  const air = o.pts;
  let dist = 0, maxAlt = 0;
  for (let i = 0; i < air.length; i++) {
    if (i) dist += distNm(air[i - 1].lat, air[i - 1].lon, air[i].lat, air[i].lon);
    maxAlt = Math.max(maxAlt, air[i].alt ?? 0);
  }
  const first = air[0], last = air[air.length - 1];
  if (o.from) dist += distNm(o.from.lat, o.from.lon, first.lat, first.lon);
  if (to && status === "landed") dist += distNm(last.lat, last.lon, to.lat, to.lon);
  const path: PathRow[] = simplify(air).map((p) => [
    +p.lat.toFixed(3), +p.lon.toFixed(3), Math.round((p.alt ?? 0) / 100), Math.round((p.t - o.offAt) / 60_000),
  ]);
  return {
    id: legId(prefix, o.offAt), from: o.from, to, offAt: o.offAt, onAt, status,
    maxAlt: Math.round(maxAlt / 100) * 100, distNm: Math.round(dist), gap, path,
  };
}

/**
 * Turn one aircraft's position history into legs plus its current state.
 * Handles ocean coverage gaps (continue the leg), landings inside gaps, and aircraft that go quiet on approach.
 */
export function segment(ptsIn: Pt[], nearest: Nearest, now: number, prefix = ""): SegmentResult {
  const pts = [...ptsIn].sort((a, b) => a.t - b.t).filter((p) => p.t <= now);
  const legs: Leg[] = [];
  let open: Open | null = null;
  let lastGround: Pt | null = null;
  let lastPt: Pt | null = null;

  const startLeg = (p: Pt, from: AirportRef | null, gap: boolean): Open => {
    let offAt = p.t;
    if (!gap && p.alt !== null && p.alt > 0) offAt = p.t - Math.round((p.alt / Math.max(p.vr ?? 2000, 1500)) * 60_000);
    else if (gap && from) offAt = Math.max(p.t - Math.round((distNm(from.lat, from.lon, p.lat, p.lon) / 420) * HOUR), lastPt?.t ?? 0);
    return { pts: [p], from, offAt, gap };
  };

  for (const p of pts) {
    const c = classify(p);
    if (c === "U") continue;
    if (open) {
      const q = open.pts[open.pts.length - 1];
      const gap = p.t - q.t;
      if (c === "G") {
        const to = nearest(p.lat, p.lon, 10)?.ap ?? nearest(q.lat, q.lon, 30)?.ap ?? null;
        legs.push(buildLeg(prefix, open, to, gap > GAP_MS ? Math.min(arrivalAt(q, to), p.t) : p.t, "landed", open.gap || gap > GAP_MS));
        open = null;
        lastGround = p;
      } else if (gap > GAP_MS) {
        const v = judgeGap(q, p, nearest);
        if (v.kind === "continue") {
          open.pts.push(p);
          open.gap = true;
        } else {
          legs.push(buildLeg(prefix, open, v.to, v.onAt, v.to ? "landed" : "lost", true));
          open = startLeg(p, v.nextFrom, !v.nextFrom || !climbingLow(p));
          if (open.offAt <= (v.onAt ?? 0)) open.offAt = (v.onAt ?? 0) + 60_000;
        }
      } else {
        open.pts.push(p);
      }
    } else if (c === "A") {
      const prevLeg = legs[legs.length - 1];
      if (lastGround && p.t - lastGround.t < 30 * 60_000) {
        const from = nearest(lastGround.lat, lastGround.lon, 10)?.ap ?? nearest(p.lat, p.lon, 20)?.ap ?? null;
        open = startLeg(p, from, false);
        open.offAt = Math.max(open.offAt, lastGround.t);
      } else if (climbingLow(p)) {
        open = startLeg(p, nearest(p.lat, p.lon, 25)?.ap ?? null, false);
      } else {
        const from = prevLeg?.status === "landed" ? prevLeg.to : lastGround ? nearest(lastGround.lat, lastGround.lon, 10)?.ap ?? null : null;
        open = startLeg(p, from, true);
      }
      if (prevLeg?.onAt && open.offAt <= prevLeg.onAt) open.offAt = prevLeg.onAt + 60_000;
    } else {
      lastGround = p;
    }
    lastPt = p;
  }

  let enroute: Leg | null = null;
  if (open) {
    const q = open.pts[open.pts.length - 1];
    const age = now - q.t;
    const to = age >= LAND_INFER_MS && onApproach(q) ? approachAirport(q, nearest) : null;
    if (to) {
      legs.push(buildLeg(prefix, open, to, Math.min(arrivalAt(q, to), now), "landed", open.gap));
    } else if (age < MAX_DARK_MS) {
      enroute = buildLeg(prefix, open, null, null, "enroute", open.gap);
      legs.push(enroute);
    } else {
      legs.push(buildLeg(prefix, open, null, null, "lost", true));
    }
  }

  return { legs, state: stateOf(legs, enroute, open, lastPt, lastGround, nearest, now) };
}

function stateOf(legs: Leg[], enroute: Leg | null, open: Open | null, lastPt: Pt | null, lastGround: Pt | null, nearest: Nearest, now: number): SamState {
  if (!lastPt) return { phase: "UNKNOWN", since: now, lastSeen: 0 };
  const pos = { lat: lastPt.lat, lon: lastPt.lon, alt: lastPt.alt, gs: lastPt.gs, trk: lastPt.trk, vr: lastPt.vr, t: lastPt.t };
  if (enroute && open) {
    const q = open.pts[open.pts.length - 1];
    const age = now - q.t;
    if (age < LIVE_MS) return { phase: "AIR", pos, since: enroute.offAt, legId: enroute.id, lastSeen: q.t };
    return { phase: "DARK", pos, est: deadReckon(q, now), since: enroute.offAt, legId: enroute.id, lastSeen: q.t };
  }
  const lastLeg = legs[legs.length - 1];
  let airport: AirportRef | null = null;
  let since = lastLeg?.onAt ?? lastGround?.t ?? lastPt.t;
  if (lastGround && (!lastLeg?.onAt || lastGround.t >= lastLeg.onAt)) {
    airport = nearest(lastGround.lat, lastGround.lon, 10)?.ap ?? null;
    if (lastLeg?.to && airport?.icao !== lastLeg.to.icao && airport) since = lastGround.t;
  }
  if (!airport && lastLeg?.status === "landed") airport = lastLeg.to;
  if (!airport && !lastLeg) airport = nearest(lastPt.lat, lastPt.lon, 10)?.ap ?? null;
  if (!airport) return { phase: "UNKNOWN", pos, since, lastSeen: lastPt.t, legId: lastLeg?.id ?? null };
  return { phase: "PARKED", pos, airport, since, legId: lastLeg?.id ?? null, lastSeen: lastPt.t };
}

/** Great-circle dead reckoning from the last fix, with an uncertainty radius that grows with distance. */
export function deadReckon(q: Pt, now: number): { lat: number; lon: number; radiusNm: number; t: number } {
  const ms = Math.min(Math.max(0, now - q.t), MAX_DR_MS);
  const gs = q.gs ?? 450;
  const nm = (gs * ms) / HOUR;
  const [lat, lon] = q.trk === null ? [q.lat, q.lon] : destination(q.lat, q.lon, q.trk, nm);
  return { lat, lon, radiusNm: Math.round(10 + nm * 0.08), t: now };
}

/** Destination Derby rounds: one per parked stretch; answered when the next leg lands. */
export function deriveRounds(legs: Leg[], sam: SamState | null): Round[] {
  const rounds: Round[] = [];
  const sorted = [...legs].sort((a, b) => a.offAt - b.offAt);
  sorted.forEach((l, i) => {
    if (l.status !== "landed" || !l.to || l.onAt === null) return;
    const next = sorted[i + 1];
    rounds.push({
      id: "r-" + l.id,
      from: l.to,
      openedAt: l.onAt,
      closesAt: next ? next.offAt + ROUND_GRACE_MS : null,
      answer: next && next.status === "landed" ? next.to : null,
    });
  });
  if (!rounds.length && sam?.phase === "PARKED" && sam.airport && !sorted.some((l) => l.offAt > sam.since)) {
    rounds.push({ id: "r-start", from: sam.airport, openedAt: sam.since, closesAt: null, answer: null });
  }
  return rounds;
}

export function openRound(rounds: Round[], now: number): Round | null {
  const r = rounds[rounds.length - 1];
  if (!r || r.answer) return null;
  return r.closesAt === null || now < r.closesAt ? r : null;
}
