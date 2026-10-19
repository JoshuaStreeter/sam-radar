// Layover Guide pages on the web build, with /api mocked: PIN unlocked, prefs saved, two guides.
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import path from "node:path";
const now = Date.now();
const snap = { v: now - 120000, now, stealth: "OFF", admin: true, requests: [], sam: { phase: "PARKED", airport: { icao: "PHOG", iata: "OGG", name: "Kahului Airport", city: "Kahului", cc: "US", lat: 20.9, lon: -156.43 }, since: now - 3600e3, lastSeen: now }, legs: [], settings: { dnd: false, dndMsg: "", status: "", rotationStart: now - 4 * 864e5, rotationEnd: now + 10 * 864e5, home: { name: "St. Petersburg", lat: 27.7, lon: -82.6 }, scheduled: null, tails: ["N123SR"], tailHistory: [{ tail: "N123SR", from: now - 864e5 }], stealth: "OFF", samTail: "N123SR", rotation: { blocks: 13, updatedAt: now, current: { start: now - 4 * 864e5, end: now + 10 * 864e5 }, next: null } }, picks: [], mail: [], rounds: [] };
const guides = {
  PHOG: { icao: "PHOG", city: "Maui", region: "Hawaii", emoji: "🌺", tagline: "The Valley Isle", createdAt: now - 3600e3, source: "research",
    intro: "Aloha, Sam. Kahului is small and everything near the airport is close, so you can be on a beach twenty minutes after the brakes are set.",
    knownFor: { dish: "Poke bowls and plate lunch", drink: "POG juice (passion-orange-guava)", nickname: "The Valley Isle", bird: "Nēnē (Hawaiian goose)", flower: "Yellow hibiscus", motto: "Ua mau ke ea o ka ʻāina i ka pono", fact: "Haleakalā's summit is the clearest spot in the islands to watch sunrise above the clouds." },
    gems: [{ name: "Ho'okipa lookout at golden hour", why: "Locals park on the bluff to watch sea turtles haul out on the sand below.", where: "Paia, 15 min", time: "30 min", gem: true, tip: "Turtles come up after 4 pm." }],
    sections: [
      { title: "Tonight, close by", items: [
        { name: "Paia Fish Market", why: "Counter-service fresh catch at communal tables, zero fuss after a long duty day.", where: "Paia, 15 min from OGG", time: "1 hr", price: "$$", url: "https://paiafishmarket.com" },
        { name: "Kanaha Beach Park", why: "Wide, quiet sand right by the airport with a dog-friendly stretch at the west end.", where: "Kahului, 5 min", time: "45 min", dog: true } ] },
      { title: "If you have a full day", items: [
        { name: "Road to Hana (first half)", why: "Waterfalls and bamboo without committing to the whole winding drive.", where: "Starts in Paia", time: "Half day", price: "$" },
        { name: "Maui Humane Society Beach Buddies", why: "Borrow a shelter dog for a beach day — the most Sam thing on this island.", where: "Puunene, 10 min", time: "3 hrs", dog: true, gem: true } ] },
      { title: "Unwind", items: [ { name: "Spa at Grand Wailea", why: "Hydrotherapy circuit with a view, worth the drive on a treat-yourself day.", where: "Wailea, 35 min", time: "2–3 hrs", price: "$$$" } ] },
    ] },
  KSJC: { icao: "KSJC", city: "San Jose", region: "California", emoji: "🌉", tagline: "Capital of Silicon Valley", createdAt: now - 2 * 864e5, source: "research", intro: "Short hop to downtown.", knownFor: { dish: "Vietnamese pho on Story Road", bird: "California quail", flower: "California poppy" },
    sections: [{ title: "Eat & drink", items: [{ name: "San Pedro Square Market", why: "Food hall with twenty vendors and live music.", where: "Downtown, 10 min", time: "1–2 hrs", price: "$$" }] }] },
};
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" });
for (const [w, hgt, tag] of [[390, 844, "phone"], [1366, 768, "chromebook"]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: hgt }, deviceScaleFactor: 2 });
  await ctx.route("**/api**", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname.endsWith("/api/db")) {
      const doc = u.searchParams.get("doc"), coll = u.searchParams.get("collection");
      if (doc === "prefs/sam") return route.fulfill({ json: { exists: true, data: { loves: ["Hidden local gems", "Dog-friendly spots"], food: "sushi", getAround: ["Uber / taxi"], budget: "Treat myself", avoid: "", more: "", updatedAt: now } } });
      if (coll === "guides") return route.fulfill({ json: { docs: Object.entries(guides).map(([id, data]) => ({ id, data })) } });
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: snap });
  });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.addInitScript(() => { localStorage.setItem("sr-pass", "x"); localStorage.setItem("sr-pin", "1234"); });
  await p.goto("file://" + path.resolve("dist/index.html"));
  await p.waitForTimeout(1800);
  await p.getByRole("button", { name: "Layover Guide" }).click();
  await p.waitForTimeout(800);
  await p.screenshot({ path: `docs/screenshots/${tag}-24-guide-page.png`, fullPage: true });
  console.log(tag, "guides:", await p.locator("details.guide").count(), "open:", await p.locator("details.guide[open] .hero-city").textContent(), "tiles:", await p.locator(".known-tile").count(), "errors:", JSON.stringify(errs));
  await ctx.close();
}
await b.close();
