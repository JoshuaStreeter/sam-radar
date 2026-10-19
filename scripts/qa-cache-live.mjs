// Guest view on the claude.ai page with the real cache/snapshot + cache/live docs (pass the two JSON files).
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync } from "node:fs";
const body = (f) => { const d = JSON.parse(readFileSync(f, "utf8")); return d.data ?? d; };
const snapDoc = body(process.argv[2]), liveDoc = body(process.argv[3]);
const mock = `const docs = { "cache/snapshot": ${JSON.stringify(snapDoc)}, "cache/live": ${JSON.stringify(liveDoc)} };
const db = { doc: (p) => ({ onSnapshot(n) { setTimeout(() => n({ exists: !!docs[p], data: () => docs[p] }), 10); return () => {}; } }),
  collection: () => { const q = { orderBy: () => q, limit: () => q, onSnapshot(n) { setTimeout(() => n({ docs: [] }), 10); return () => {}; } }; return q; } };
window.claude = { use: async (n) => n === "db" ? db : n === "user" ? { isOwner: async () => false } : null };`;
writeFileSync("/tmp/claude-0/cache-live.html", `<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1"><script>${mock}</script></head><body>${readFileSync("dist/sam-radar-artifact.html", "utf8")}</body></html>`);
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" });
const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
await p.goto("file:///tmp/claude-0/cache-live.html");
await p.waitForTimeout(3000);
console.log("pill:", await p.locator(".pill").textContent(), "| deck:", await p.locator("text=Flight deck").count(), "| errors:", JSON.stringify(errs));
await p.locator("text=Flight deck").first().scrollIntoViewIfNeeded().catch(() => {});
await p.screenshot({ path: "/tmp/claude-0/cache-live.png" });
await b.close();
