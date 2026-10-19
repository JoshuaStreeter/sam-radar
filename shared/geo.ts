export const R_NM = 3440.065;
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

export function distNm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const dLat = (bLat - aLat) * D2R;
  const dLon = (bLon - aLon) * D2R;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * D2R) * Math.cos(bLat * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearing(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const y = Math.sin((bLon - aLon) * D2R) * Math.cos(bLat * D2R);
  const x = Math.cos(aLat * D2R) * Math.sin(bLat * D2R) - Math.sin(aLat * D2R) * Math.cos(bLat * D2R) * Math.cos((bLon - aLon) * D2R);
  return (Math.atan2(y, x) * R2D + 360) % 360;
}

/** Point reached travelling `nm` along initial course `brg` on a great circle. */
export function destination(lat: number, lon: number, brg: number, nm: number): [number, number] {
  const d = nm / R_NM;
  const b = brg * D2R;
  const p1 = lat * D2R;
  const l1 = lon * D2R;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [p2 * R2D, ((l2 * R2D + 540) % 360) - 180];
}

/** Fraction f (0..1) along the great circle from a to b. */
export function interpolate(aLat: number, aLon: number, bLat: number, bLon: number, f: number): [number, number] {
  const d = distNm(aLat, aLon, bLat, bLon) / R_NM;
  if (d < 1e-9) return [aLat, aLon];
  const A = Math.sin((1 - f) * d) / Math.sin(d);
  const B = Math.sin(f * d) / Math.sin(d);
  const p1 = aLat * D2R, l1 = aLon * D2R, p2 = bLat * D2R, l2 = bLon * D2R;
  const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
  const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
  const z = A * Math.sin(p1) + B * Math.sin(p2);
  return [Math.atan2(z, Math.sqrt(x * x + y * y)) * R2D, Math.atan2(y, x) * R2D];
}

/** Subsolar point [lat, lon] for a UTC time (NOAA approximation, good to ~0.1°). */
export function subsolar(ms: number): [number, number] {
  const jd = ms / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * D2R;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R;
  const eps = (23.439 - 0.0000004 * n) * D2R;
  const decl = Math.asin(Math.sin(eps) * Math.sin(lambda)) * R2D;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda)) * R2D;
  const gmst = (280.46061837 + 360.98564736629 * n) % 360;
  let lon = ra - gmst;
  lon = ((lon % 360) + 540) % 360 - 180;
  return [decl, lon];
}

/** ISA outside air temperature (°C) at a pressure altitude in feet. */
export function isaTempC(altFt: number): number {
  const m = altFt * 0.3048;
  return m < 11000 ? 15 - 0.0065 * m : -56.5;
}

/** Approximate Global 7500 cabin altitude (ft) — Bombardier quotes ~2,900 ft at FL410 and 4,500 ft at FL510. */
export function gl7tCabinAlt(altFt: number): number {
  if (altFt <= 8000) return Math.max(0, altFt * 0.25);
  if (altFt <= 41000) return 2000 + ((altFt - 8000) / 33000) * 900;
  return 2900 + Math.min(1, (altFt - 41000) / 10000) * 1600;
}
