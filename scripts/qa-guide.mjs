// Layover Guide on the claude.ai page, with a mocked claude.use() (db + sample): questions → saved → guide list.
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
const mock = `
const store = { "requests/_access": { ok: true } };
const subs = [];
const notify = () => subs.forEach((f) => f());
const docRef = (p) => ({
  onSnapshot(next) { const f = () => next(p === "cache/snapshot" ? { exists: !!window.__snap, data: () => ({ snap: window.__snap }) } : { exists: !!store[p], id: p.split("/").pop(), data: () => store[p] }); subs.push(f); setTimeout(f, 10); return () => {}; },
  async set(d) { store[p] = d; notify(); },
});
const coll = (c) => { const q = { orderBy: () => q, limit: () => q,
  onSnapshot(next) { const f = () => next({ docs: Object.keys(store).filter((k) => k.startsWith(c + "/")).map((k) => ({ id: k.split("/")[1], data: () => store[k] })) }); subs.push(f); setTimeout(f, 10); return () => {}; },
  async add(d) { store[c + "/" + Math.random().toString(36).slice(2)] = d; notify(); } }; return q; };
const db = { doc: docRef, collection: coll };
const sample = async () => ({ text: "" });
sample.json = async (prompt) => { window.__prompt = prompt; await new Promise((r) => setTimeout(r, 300)); return { intro: "Aloha! A soft landing on the Valley Isle.", sections: [
  { title: "Tonight, close by", items: [{ name: "Kahului Harbor sunset walk", why: "Easy stroll after a long duty day.", where: "Kahului, 10 min from OGG", time: "45 min" }, { name: "Da Kitchen", why: "Big plates of local food.", where: "Kahului", time: "1 hr", tip: "Get the loco moco." }] },
  { title: "If you have a full day", items: [{ name: "Road to Hana (first half)", why: "Waterfalls and views without the full drive.", where: "Starts in Paia, 15 min", time: "Half day" }] } ] }; };
window.claude = { use: async (n) => n === "db" ? db : n === "user" ? { isOwner: async () => false } : n === "sample" ? sample : null };`;
const snap = { v: Date.now() - 120000, now: Date.now(), stealth: "OFF", sam: { phase: "PARKED", airport: { icao: "KSJC", iata: "SJC", name: "San Jose", city: "San Jose", cc: "US", lat: 37.36, lon: -121.93 }, since: Date.now() - 3600e3, lastSeen: Date.now() }, legs: [], settings: { dnd: false, dndMsg: "", status: "", rotationStart: Date.now() - 86400000, rotationEnd: null, home: { name: "St. Petersburg", lat: 27.7, lon: -82.6 } }, picks: [], mail: [], rounds: [] };
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" });
const f = "/tmp/claude-0/guide-mock.html";
writeFileSync(f, `<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1"><script>${mock}</script></head><body>${readFileSync("dist/sam-radar-artifact.html", "utf8")}</body></html>`);
const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
await p.addInitScript((s) => { window.__snap = s; }, snap);
await p.goto("file://" + f);
await p.waitForTimeout(2000);
await p.getByRole("button", { name: "Layover Guide" }).click();
await p.waitForTimeout(500);
await p.screenshot({ path: "docs/screenshots/phone-22-guide-questions.png", fullPage: true });
for (const c of ["Beach & pool", "Spa & massage", "Brunch"]) await p.getByRole("button", { name: c, exact: true }).click();
await p.fill("#pref-food", "sushi, poke, anything with a view");
await p.getByRole("button", { name: "Uber / taxi", exact: true }).click();
await p.getByRole("button", { name: "Treat myself", exact: true }).click();
await p.fill("#pref-more", "I love a good spa day after a long leg. Not into big crowds.");
await p.getByRole("button", { name: "Save my preferences" }).click();
await p.waitForTimeout(600);
console.log("after save — questions gone:", (await p.locator("#pref-more").count()) === 0, "update btn:", await p.getByRole("button", { name: "Update my preferences" }).count());
await p.fill("#guide-city", "OGG");
await p.waitForTimeout(300);
await p.locator(".suggest li button").first().click();
await p.getByRole("button", { name: "Make a quick guide" }).click();
await p.waitForTimeout(1200);
console.log("guides:", await p.locator("details.guide").count(), "prompt has prefs:", await p.evaluate(() => /spa day/.test(window.__prompt) && /Treat myself/.test(window.__prompt)));
await p.screenshot({ path: "docs/screenshots/phone-23-guide.png", fullPage: true });
await p.getByRole("button", { name: "Update my preferences" }).click();
await p.waitForTimeout(300);
console.log("edit prefilled:", await p.inputValue("#pref-food"), "| errors:", JSON.stringify(errs));
await b.close();
