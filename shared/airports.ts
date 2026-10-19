import type { AirportRef } from "./types.ts";
import { distNm } from "./geo.ts";

/** Compact row: [icao, iata, name, city, cc, lat, lon, size(3 large,2 medium,1 small)] */
export type AirportRow = [string, string, string, string, string, number, number, number];

export type Nearest = (lat: number, lon: number, maxNm?: number) => { ap: AirportRef; nm: number } | null;

export function toRef(r: AirportRow): AirportRef {
  return { icao: r[0], iata: r[1], name: r[2], city: r[3], cc: r[4], lat: r[5], lon: r[6] };
}

/** 2°×2° grid index for nearest-airport lookups. Larger airports win near-ties (within 3 nm). */
export function makeNearest(rows: AirportRow[]): Nearest {
  const cell = (lat: number, lon: number) => `${Math.floor(lat / 2)},${Math.floor(lon / 2)}`;
  const grid = new Map<string, AirportRow[]>();
  for (const r of rows) {
    const k = cell(r[5], r[6]);
    const a = grid.get(k);
    if (a) a.push(r); else grid.set(k, [r]);
  }
  return (lat, lon, maxNm = 60) => {
    let best: AirportRow | null = null;
    let bestNm = Infinity;
    const cy = Math.floor(lat / 2), cx = Math.floor(lon / 2);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const x = ((cx + dx + 90) % 180 + 180) % 180 - 90;
        for (const r of grid.get(`${cy + dy},${x}`) ?? []) {
          const nm = distNm(lat, lon, r[5], r[6]) - (r[7] - 1) * 1.5;
          if (nm < bestNm) { bestNm = nm; best = r; }
        }
      }
    }
    if (!best) return null;
    const real = distNm(lat, lon, best[5], best[6]);
    return real <= maxNm ? { ap: toRef(best), nm: real } : null;
  };
}
