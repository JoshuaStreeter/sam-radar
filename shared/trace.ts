import type { Pt } from "./types.ts";

type Raw = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * readsb globe trace (trace_full_*.json / globe_history): { timestamp: sec, trace: [[dtSec, lat, lon, alt|"ground"|null, gs, track, flags, baroRate, details, source, geomAlt, geomRate, ...]] }
 */
export function parseTrace(json: unknown): { pts: Pt[]; type: string | null } {
  const j = json as Raw;
  const base = num(j?.timestamp);
  const rows = Array.isArray(j?.trace) ? (j.trace as unknown[]) : [];
  if (base === null) return { pts: [], type: null };
  const pts: Pt[] = [];
  for (const r of rows) {
    if (!Array.isArray(r)) continue;
    const dt = num(r[0]), lat = num(r[1]), lon = num(r[2]);
    if (dt === null || lat === null || lon === null) continue;
    const gnd = r[3] === "ground";
    pts.push({
      t: Math.round((base + dt) * 1000),
      lat, lon,
      alt: gnd ? 0 : num(r[3]),
      gnd,
      gs: num(r[4]),
      trk: num(r[5]),
      vr: num(r[7]) ?? num(r[11]),
    });
  }
  return { pts, type: typeof j.t === "string" ? j.t : null };
}

/** adsb.lol /v2/hex/{hex} or /v2/reg/{reg} response → freshest position, if any. */
export function parseLive(json: unknown): { pt: Pt | null; type: string | null } {
  const j = json as Raw;
  const ac = Array.isArray(j?.ac) ? (j.ac as Raw[]) : [];
  const now = num(j?.now);
  const a = ac[0];
  if (!a || now === null) return { pt: null, type: null };
  const lat = num(a.lat), lon = num(a.lon);
  const type = typeof a.t === "string" ? a.t : null;
  if (lat === null || lon === null) return { pt: null, type };
  const seenPos = num(a.seen_pos) ?? num(a.seen) ?? 0;
  const gnd = a.alt_baro === "ground";
  return {
    pt: {
      t: Math.round(now - seenPos * 1000),
      lat, lon,
      alt: gnd ? 0 : num(a.alt_baro) ?? num(a.alt_geom),
      gnd,
      gs: num(a.gs),
      trk: num(a.track) ?? num(a.true_heading),
      vr: num(a.baro_rate) ?? num(a.geom_rate),
    },
    type,
  };
}

/**
 * Keep enough points to redraw a flight faithfully: every >= 60 s airborne (>= 5 min on the ground),
 * plus any turn >= 5°, altitude change >= 1,000 ft, or air/ground transition. Drops impossible jumps.
 */
export function thin(pts: Pt[]): Pt[] {
  const s = [...pts].sort((a, b) => a.t - b.t);
  const out: Pt[] = [];
  for (let i = 0; i < s.length; i++) {
    const p = s[i];
    const q = out[out.length - 1];
    if (!q) { out.push(p); continue; }
    if (p.t <= q.t) continue;
    if (isGlitch(q, p)) continue;
    const dt = p.t - q.t;
    const next = s[i + 1];
    const transition = p.gnd !== q.gnd || (next !== undefined && next.gnd !== p.gnd);
    const turn = p.trk !== null && q.trk !== null && Math.abs(((p.trk - q.trk + 540) % 360) - 180) >= 5;
    const climb = p.alt !== null && q.alt !== null && Math.abs(p.alt - q.alt) >= 1000;
    const minDt = p.gnd ? 300_000 : 60_000;
    if (transition || dt >= minDt || (!p.gnd && (turn || climb)) || i === s.length - 1) out.push(p);
  }
  return out;
}

function isGlitch(q: Pt, p: Pt): boolean {
  const dtH = (p.t - q.t) / 3_600_000;
  const dLat = p.lat - q.lat, dLon = ((p.lon - q.lon + 540) % 360) - 180;
  const approxNm = Math.sqrt(dLat * dLat + (dLon * Math.cos((p.lat * Math.PI) / 180)) ** 2) * 60;
  if (approxNm > 30 && approxNm / Math.max(dtH, 1 / 3600) > 1200) return true; // faster than Mach 1.8
  if (p.alt !== null && q.alt !== null && !p.gnd && !q.gnd && dtH < 1 / 60 && Math.abs(p.alt - q.alt) > 20000) return true;
  return false;
}
