import { feature } from "topojson-client";
import { geoContains } from "d3-geo";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import type { Topology, GeometryCollection } from "topojson-specification";
import airportsJson from "../../data/airports.json";
import countriesJson from "../../data/countries.json";
import world from "world-atlas/countries-110m.json";
import us from "us-atlas/states-10m.json";
import { makeNearest, toRef, type AirportRow } from "../../shared/airports.ts";
import { waterName } from "../../shared/text.ts";
import type { AirportRef } from "../../shared/types.ts";

export const AIRPORTS = airportsJson as unknown as AirportRow[];
export const COUNTRY_NAMES = countriesJson as Record<string, string>;
export const nearest = makeNearest(AIRPORTS);

const byIcao = new Map<string, AirportRow>(AIRPORTS.map((r) => [r[0], r]));
export function airport(icao: string): AirportRef | null {
  const r = byIcao.get(icao);
  return r ? toRef(r) : null;
}

const w = world as unknown as Topology<{ countries: GeometryCollection; land: GeometryCollection }>;
export const COUNTRIES = feature(w, w.objects.countries) as unknown as FeatureCollection<Geometry, { name: string }>;
export const LAND = feature(w, w.objects.land) as unknown as FeatureCollection;
const u = us as unknown as Topology<{ states: GeometryCollection }>;
export const STATES = feature(u, u.objects.states) as unknown as FeatureCollection<Geometry, { name: string }>;

const NAME_FIX: Record<string, string> = {
  "United States of America": "the United States", "Dem. Rep. Congo": "DR Congo", "Central African Rep.": "Central African Republic",
  "Dominican Rep.": "the Dominican Republic", "Bosnia and Herz.": "Bosnia", "S. Sudan": "South Sudan", "Eq. Guinea": "Equatorial Guinea",
  "Solomon Is.": "the Solomon Islands", "Falkland Is.": "the Falklands", "Fr. S. Antarctic Lands": "the French Southern Lands",
  "N. Cyprus": "Northern Cyprus", "W. Sahara": "Western Sahara", "Czechia": "Czechia", "Netherlands": "the Netherlands", "Bahamas": "the Bahamas",
  "United Kingdom": "the United Kingdom", "United Arab Emirates": "the UAE", "Philippines": "the Philippines",
};

function hit(fc: FeatureCollection<Geometry, { name: string }>, lon: number, lat: number): Feature<Geometry, { name: string }> | null {
  for (const f of fc.features) if (geoContains(f, [lon, lat])) return f;
  return null;
}

/** "Greenland", "Kansas", "the North Atlantic" — what's under a point. */
export function under(lat: number, lon: number): { name: string; water: boolean } {
  const c = hit(COUNTRIES, lon, lat);
  if (c) {
    if (c.properties.name === "United States of America") {
      const s = hit(STATES, lon, lat);
      if (s) return { name: s.properties.name, water: false };
    }
    return { name: NAME_FIX[c.properties.name] ?? c.properties.name, water: false };
  }
  return { name: waterName(lat, lon), water: true };
}

export function countryName(cc: string): string {
  const n = COUNTRY_NAMES[cc] ?? cc;
  return n.replace(/^United States$/, "the United States").replace(/^United Kingdom$/, "the UK");
}

/** Typeahead over the embedded airport list: IATA/ICAO exact first, then city/name prefix, then contains. */
export function searchAirports(q: string, limit = 8): AirportRef[] {
  const s = q.trim().toLowerCase();
  if (s.length < 2) return [];
  const scored: [number, AirportRow][] = [];
  for (const r of AIRPORTS) {
    const icao = r[0].toLowerCase(), iata = r[1].toLowerCase(), name = r[2].toLowerCase(), city = r[3].toLowerCase();
    let sc = 0;
    if (iata === s || icao === s) sc = 100;
    else if (city.startsWith(s)) sc = 60;
    else if (name.startsWith(s)) sc = 50;
    else if (city.includes(s) || name.includes(s)) sc = 30;
    else if (COUNTRY_NAMES[r[4]]?.toLowerCase().startsWith(s)) sc = 12;
    if (sc) scored.push([sc + r[7] * 4, r]);
  }
  return scored.sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, r]) => toRef(r));
}
