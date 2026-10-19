// Builds data/airports.json from OurAirports CSVs (data/*.csv, downloaded separately).
// Keeps jet-capable airports: large/medium/small with a hard runway >= 4,500 ft and a 4-letter ICAO code.
// Output rows: [icao, iata, name, city, cc, lat, lon, size] where size 3=large 2=medium 1=small.
import { readFileSync, writeFileSync } from "node:fs";

function parseCsv(text) {
  const rows = [];
  let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const HARD = /^(asp|con|pem|bit|tar|mac|pav|hard|bet|cop)/i;
export const MIN_RWY_FT = 4500;

const rw = parseCsv(readFileSync("data/runways.csv", "utf8"));
const rh = rw.shift();
const R = Object.fromEntries(rh.map((h, i) => [h, i]));
const longest = new Map();
for (const r of rw) {
  if (r[R.closed] === "1") continue;
  if (!HARD.test(r[R.surface] || "")) continue;
  const len = Number(r[R.length_ft]);
  if (!(len >= MIN_RWY_FT)) continue;
  const id = r[R.airport_ref];
  longest.set(id, Math.max(longest.get(id) || 0, len));
}

const ap = parseCsv(readFileSync("data/airports.csv", "utf8"));
const ah = ap.shift();
const A = Object.fromEntries(ah.map((h, i) => [h, i]));
const SIZE = { large_airport: 3, medium_airport: 2, small_airport: 1 };
const out = [];
const seen = new Set();
for (const a of ap) {
  const size = SIZE[a[A.type]];
  if (!size || !longest.has(a[A.id])) continue;
  const four = (s) => (/^[A-Z]{4}$/.test(s || "") ? s : "");
  const icao = four(a[A.icao_code]) || four(a[A.gps_code]) || four(a[A.ident]);
  if (!icao || seen.has(icao)) continue;
  seen.add(icao);
  const iata = /^[A-Z]{3}$/.test(a[A.iata_code] || "") ? a[A.iata_code] : "";
  out.push([icao, iata, a[A.name].trim(), (a[A.municipality] || "").split(/[,(]/)[0].trim(), a[A.iso_country], +(+a[A.latitude_deg]).toFixed(4), +(+a[A.longitude_deg]).toFixed(4), size]);
}
out.sort((x, y) => y[7] - x[7] || x[0].localeCompare(y[0]));
writeFileSync("data/airports.json", JSON.stringify(out));

const cc = parseCsv(readFileSync("data/countries.csv", "utf8"));
const ch = cc.shift();
const C = Object.fromEntries(ch.map((h, i) => [h, i]));
const countries = {};
for (const c of cc) if (c[C.code]) countries[c[C.code]] = c[C.name];
writeFileSync("data/countries.json", JSON.stringify(countries));
console.log("airports:", out.length, "bytes:", JSON.stringify(out).length, "countries:", Object.keys(countries).length);
