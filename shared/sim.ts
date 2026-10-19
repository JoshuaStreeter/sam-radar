import type { AirportRef, Pt } from "./types.ts";
import { bearing, distNm, interpolate } from "./geo.ts";

export interface SimLeg {
  from: string;
  to: string;
  /** cruise flight level */
  fl: number;
  /** hours parked at the destination before the next leg */
  parkH: number;
  /** fraction window of airborne time with no receiver coverage */
  gap?: [number, number];
}

/** A plausible Vista-style rotation used by Demo Mode and the tests. */
export const DEMO_ROUTE: SimLeg[] = [
  { from: "KTEB", to: "EGGW", fl: 450, parkH: 30, gap: [0.35, 0.62] },
  { from: "EGGW", to: "LFMN", fl: 430, parkH: 44 },
  { from: "LFMN", to: "OMDW", fl: 470, parkH: 20 },
  { from: "OMDW", to: "VRMM", fl: 450, parkH: 50 },
  { from: "VRMM", to: "LSGG", fl: 470, parkH: 26 },
  { from: "LSGG", to: "TNCM", fl: 450, parkH: 40, gap: [0.3, 0.72] },
  { from: "TNCM", to: "KFXE", fl: 410, parkH: 18 },
  { from: "KFXE", to: "KASE", fl: 450, parkH: 30 },
  { from: "KASE", to: "KVNY", fl: 430, parkH: 12 },
];

const MIN = 60_000;
const STEP = 30_000;

export interface SimLegTimes {
  from: AirportRef;
  to: AirportRef;
  offAt: number;
  onAt: number;
}

/**
 * Generate transponder-like reports for a route. Leg `anchorIdx` takes off at `anchorOffAt`.
 * Ground taxi reports every minute, airborne every 30 s, minus any coverage gaps.
 */
export function simulate(route: SimLeg[], ap: (icao: string) => AirportRef, anchorIdx: number, anchorOffAt: number): { pts: Pt[]; times: SimLegTimes[] } {
  const plans = route.map((r) => {
    const A = ap(r.from), B = ap(r.to);
    const D = distNm(A.lat, A.lon, B.lat, B.lon);
    const alt = r.fl * 100;
    const climbMin = alt / 2800;
    const descMin = alt / 2300;
    const climbNm = climbMin * (310 / 60);
    const descNm = descMin * (330 / 60);
    const cruiseNm = Math.max(0, D - climbNm - descNm);
    const cruiseMin = (cruiseNm / 485) * 60;
    return { r, A, B, D, alt, climbMin, descMin, cruiseMin, flightMin: climbMin + cruiseMin + descMin, climbNm, cruiseNm };
  });
  // lay out the timeline so leg `anchorIdx` departs at anchorOffAt
  const offs: number[] = [];
  let t = 0;
  plans.forEach((p, i) => {
    offs.push(t);
    t += p.flightMin * MIN + route[i].parkH * 60 * MIN;
  });
  const shift = anchorOffAt - offs[anchorIdx];
  const pts: Pt[] = [];
  const times: SimLegTimes[] = [];
  plans.forEach((p, i) => {
    const off = offs[i] + shift;
    const on = off + Math.round(p.flightMin * MIN);
    times.push({ from: p.A, to: p.B, offAt: off, onAt: on });
    for (let k = 12; k >= 1; k--) pts.push(ground(p.A, off - k * MIN));
    const crs = bearing(p.A.lat, p.A.lon, p.B.lat, p.B.lon);
    for (let s = off + STEP; s < on; s += STEP) {
      const m = (s - off) / MIN;
      const frac = (s - off) / (on - off);
      if (p.r.gap && frac > p.r.gap[0] && frac < p.r.gap[1]) continue;
      let alt: number, gs: number, vr: number, nm: number;
      if (m < p.climbMin) {
        const f = m / p.climbMin;
        alt = p.alt * f; gs = 160 + 300 * f; vr = 2800; nm = p.climbNm * f * f * 0.6 + p.climbNm * f * 0.4;
      } else if (m < p.climbMin + p.cruiseMin) {
        alt = p.alt; gs = 485; vr = 0; nm = p.climbNm + ((m - p.climbMin) / 60) * 485;
      } else {
        const f = (m - p.climbMin - p.cruiseMin) / p.descMin;
        alt = p.alt * (1 - f); gs = 460 - 310 * f; vr = -2300; nm = p.climbNm + p.cruiseNm + (p.D - p.climbNm - p.cruiseNm) * f;
      }
      const [lat, lon] = interpolate(p.A.lat, p.A.lon, p.B.lat, p.B.lon, Math.min(1, nm / p.D));
      const [lat2, lon2] = interpolate(p.A.lat, p.A.lon, p.B.lat, p.B.lon, Math.min(1, (nm + 1) / p.D));
      pts.push({ t: s, lat, lon, alt: Math.round(alt / 25) * 25, gnd: false, gs: Math.round(gs), trk: Math.round(bearing(lat, lon, lat2, lon2) || crs), vr });
    }
    for (let k = 1; k <= 8; k++) pts.push(ground(p.B, on + k * MIN));
  });
  return { pts, times };
}

function ground(a: AirportRef, t: number): Pt {
  return { t, lat: a.lat, lon: a.lon, alt: 0, gnd: true, gs: 8, trk: null, vr: null };
}
