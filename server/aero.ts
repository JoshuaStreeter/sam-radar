/**
 * FlightAware AeroAPI (optional): a flight plan the crew has filed shows up here before departure,
 * so friends get a real "next stop" instead of a guess. Personal-tier key; checked hourly while parked.
 */
import type { AirportRef } from "../shared/types.ts";
import type { Fetch } from "./poll.ts";

interface AeroFlight {
  status?: string;
  cancelled?: boolean;
  actual_off?: string | null;
  scheduled_out?: string | null;
  estimated_out?: string | null;
  origin?: { code_icao?: string | null } | null;
  destination?: { code_icao?: string | null } | null;
}

export async function filedPlan(f: Fetch, key: string, tail: string, now: number, lookup: (icao: string) => AirportRef | null): Promise<{ icao: string; at: number | null } | null> {
  const start = new Date(now - 6 * 3_600_000).toISOString().slice(0, 19) + "Z";
  const end = new Date(now + 2 * 86_400_000).toISOString().slice(0, 19) + "Z";
  const url = `https://aeroapi.flightaware.com/aeroapi/flights/${encodeURIComponent(tail)}?ident_type=registration&start=${start}&end=${end}&max_pages=1`;
  let j: { flights?: AeroFlight[] } | null = null;
  try {
    const r = await f(url, { headers: { "x-apikey": key, Accept: "application/json" }, signal: AbortSignal.timeout(12_000) });
    if (!r.ok) return null;
    j = (await r.json()) as { flights?: AeroFlight[] };
  } catch {
    return null;
  }
  const upcoming = (j?.flights ?? [])
    .filter((x) => !x.cancelled && !x.actual_off && x.destination?.code_icao && lookup(x.destination.code_icao))
    .map((x) => ({ icao: x.destination!.code_icao!, at: x.scheduled_out || x.estimated_out ? Date.parse(x.scheduled_out ?? x.estimated_out!) : null }))
    .filter((x) => x.at === null || x.at > now - 3_600_000)
    .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  return upcoming[0] ?? null;
}
