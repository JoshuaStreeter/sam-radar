import { chromium } from "playwright-core";
import { readFileSync, writeFileSync } from "node:fs";
const mock = `setTimeout(() => { const db = { doc: (p) => ({ onSnapshot(n) { setTimeout(() => n(p === "cache/snapshot" ? { exists: true, data: () => ({ snap: window.__snap }) } : { exists: false }), 10); return () => {}; } }), collection: () => { const q = { orderBy: () => q, limit: () => q, onSnapshot(n) { setTimeout(() => n({ docs: [] }), 10); return () => {}; } }; return q; } };
window.claude = { use: async (n) => n === "db" ? db : n === "user" ? { isOwner: async () => false } : null }; }, 1200);`;
const snap = { v: Date.now(), now: Date.now(), stealth: "OFF", sam: null, legs: [], settings: { dnd: false, dndMsg: "", status: "", rotationStart: Date.now() - 864e5, rotationEnd: null, home: { name: "St. Petersburg", lat: 27.7, lon: -82.6 } }, picks: [], mail: [], rounds: [] };
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" });
for (const late of [true, false]) {
  writeFileSync("/tmp/claude-0/late.html", `<!doctype html><html><head><meta charset=utf8><script>${late ? mock : ""}</script></head><body>${readFileSync("dist/sam-radar-artifact.html", "utf8")}</body></html>`);
  const p = await b.newPage();
  await p.addInitScript((s) => { window.__snap = s; }, snap);
  await p.goto("file:///tmp/claude-0/late.html");
  await p.waitForTimeout(5500);
  console.log(late ? "runtime arrives late:" : "no runtime at all:", (await p.locator("#gate-pass").count()) ? "passcode screen" : "app (" + (await p.locator(".pill").textContent()) + ")");
  await p.close();
}
await b.close();
