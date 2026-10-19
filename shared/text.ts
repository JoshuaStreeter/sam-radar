import type { AirportRef, Leg, PublicSettings, SamState, Stealth } from "./types.ts";

export type Light = "RED" | "AMBER" | "GREEN";

/** Best-known UTC offset (seconds) for where Sam is; `approx` when guessed from longitude. */
export function localOffset(sam: SamState | null, legs: Leg[]): { sec: number; approx: boolean } {
  if (sam?.weather) return { sec: sam.weather.utcOffsetSec, approx: false };
  const leg = legs.find((l) => l.id === sam?.legId);
  if (sam?.phase === "PARKED" && leg?.toTz != null) return { sec: leg.toTz, approx: false };
  const lon = sam?.est?.lon ?? sam?.pos?.lon ?? sam?.airport?.lon ?? 0;
  return { sec: Math.round(lon / 15) * 3600, approx: true };
}

export function clock(ms: number, offsetSec: number, withAmPm = true): string {
  const d = new Date(ms + offsetSec * 1000);
  let h = d.getUTCHours();
  const m = d.getUTCMinutes().toString().padStart(2, "0");
  if (!withAmPm) return `${h.toString().padStart(2, "0")}:${m}`;
  const ap = h >= 12 ? "pm" : "am";
  h = h % 12 || 12;
  return `${h}:${m} ${ap}`;
}

export function localHour(ms: number, offsetSec: number): number {
  return new Date(ms + offsetSec * 1000).getUTCHours();
}

export function placeName(ap: AirportRef | null | undefined): string {
  if (!ap) return "somewhere";
  return ap.city || ap.name;
}

export function duration(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${String(m % 60).padStart(2, "0")}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** The "Can I text Sam?" light. `where` is a human place string for airborne phases. */
export function textLight(
  sam: SamState | null, settings: PublicSettings, stealth: Stealth, now: number, offsetSec: number, where: string,
): { light: Light; headline: string; detail: string } {
  if (settings.dnd) return { light: "RED", headline: "Do not disturb", detail: settings.dndMsg || "Sam flipped the switch. She'll surface soon." };
  if (!sam || stealth === "FULL" || sam.phase === "CLASSIFIED") {
    return { light: "AMBER", headline: "Off the grid", detail: "Secret mission mode. Text anyway — she'll see it when she sees it." };
  }
  if (sam.phase === "AIR" || sam.phase === "DARK") {
    const fl = sam.pos?.alt ? `FL${Math.round(sam.pos.alt / 100).toString().padStart(3, "0")}` : "altitude";
    const w = where ? where[0].toLowerCase() + where.slice(1) : "";
    const detail = sam.phase === "AIR" ? `She's working at ${fl}${w ? `, ${w}` : ""}.` : `She's working — ${w || "out of radar range"}.`;
    return { light: "RED", headline: "Not now — she's flying", detail };
  }
  if (sam.phase === "PARKED") {
    const city = placeName(sam.airport);
    const since = now - sam.since;
    const hr = localHour(now, offsetSec);
    const t = clock(now, offsetSec);
    if (since < 60 * 60_000) return { light: "AMBER", headline: "Give her a minute", detail: `Wheels down ${duration(since)} ago in ${city}. Let her get to the hotel.` };
    if (hr >= 23 || hr < 8) return { light: "AMBER", headline: "She's probably asleep", detail: `It's ${t} in ${city}. Maybe a morning text?` };
    return { light: "GREEN", headline: "Go for it", detail: `${t} in ${city} and she's on the ground.` };
  }
  return { light: "AMBER", headline: "Radar's quiet", detail: "No fresh position. Text away — no promises on reply time." };
}

export function flag(cc: string | undefined | null): string {
  if (!cc || !/^[A-Z]{2}$/.test(cc)) return "🌐";
  return String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

export const SILLY_SPEEDS: [string, number][] = [
  ["manatees", 5],
  ["cheetahs", 70],
  ["Usain Bolts", 27.8],
  ["golf carts", 15],
  ["diving pelicans", 40],
  ["I-275 at rush hour", 12],
  ["Publix carts", 3],
  ["hurricane gusts", 157],
  ["Zambonis", 9],
];

export function sillySpeed(mph: number, idx: number): string {
  const [name, u] = SILLY_SPEEDS[idx % SILLY_SPEEDS.length];
  const n = mph / u;
  return `${n >= 10 ? Math.round(n).toLocaleString("en-US") : n.toFixed(1)} ${name}`;
}

interface Box { name: string; lat: [number, number]; lon: [number, number] }
const SEAS: Box[] = [
  { name: "the Gulf of Mexico", lat: [18, 31], lon: [-98, -81] },
  { name: "the Caribbean", lat: [9, 22], lon: [-88, -59] },
  { name: "the Mediterranean", lat: [30, 46], lon: [-6, 36.5] },
  { name: "the Black Sea", lat: [40.5, 47], lon: [27, 42] },
  { name: "the Red Sea", lat: [12, 30], lon: [32, 44] },
  { name: "the Persian Gulf", lat: [23, 30.5], lon: [47.5, 57] },
  { name: "the Arabian Sea", lat: [5, 25], lon: [51, 75] },
  { name: "the Bay of Bengal", lat: [5, 23], lon: [80, 95] },
  { name: "the South China Sea", lat: [0, 23], lon: [99, 121] },
  { name: "the North Sea", lat: [51, 61], lon: [-4, 9] },
  { name: "the Baltic", lat: [53, 66], lon: [9, 30] },
  { name: "Hudson Bay", lat: [51, 64], lon: [-95, -77] },
  { name: "the Bering Sea", lat: [51, 66], lon: [162, 180] },
  { name: "the Bering Sea", lat: [51, 66], lon: [-180, -157] },
  { name: "the Tasman Sea", lat: [-45, -28], lon: [148, 172] },
  { name: "the Sea of Japan", lat: [34, 52], lon: [128, 142] },
];

/** Name the water under a point that is known not to be over land. */
export function waterName(lat: number, lon: number): string {
  for (const s of SEAS) if (lat >= s.lat[0] && lat <= s.lat[1] && lon >= s.lon[0] && lon <= s.lon[1]) return s.name;
  if (lat > 72) return "the Arctic Ocean";
  if (lat < -60) return "the Southern Ocean";
  const ns = lat >= 0 ? "North" : "South";
  if (lon >= -80 && lon <= 20 && !(lat < 10 && lon < -70)) return `the ${ns} Atlantic`;
  if (lon > 20 && lon < 120 && lat < 30) return "the Indian Ocean";
  return `the ${ns} Pacific`;
}
