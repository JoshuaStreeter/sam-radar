// Artifact guest view with a mocked claude.use(): a Contributor (can read requests/_access) sees only the request box.
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
const snap = JSON.parse(process.argv[2] ? readFileSync(process.argv[2], "utf8") : "null");
const mock = (access) => `
window.__docs = { "requests/_access": ${access ? "{ok:true}" : "null"} };
window.__reqs = [];
const listeners = [];
const fire = () => listeners.forEach((f) => f());
const db = {
  doc(p) { return { onSnapshot(next) {
    if (p === "cache/snapshot") setTimeout(() => next({ exists: !!window.__snap, data: () => ({ snap: window.__snap }) }), 10);
    else setTimeout(() => next({ exists: !!window.__docs[p], id: p.split("/").pop(), data: () => window.__docs[p] }), 10);
    return () => {}; } }; },
  collection() { const q = { orderBy: () => q, limit: () => q,
    onSnapshot(next) { const f = () => next({ docs: window.__reqs.map((r, i) => ({ id: "r" + i, data: () => r })) }); listeners.push(f); setTimeout(f, 10); return () => {}; },
    async add(d) { window.__reqs.unshift(d); fire(); return {}; } }; return q; },
};
window.claude = { use: async (n) => n === "db" ? db : n === "user" ? { isOwner: async () => false } : null };`;
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" });
const html = readFileSync("dist/sam-radar-artifact.html", "utf8");
for (const access of [true, false]) {
  const f = path.resolve(`/tmp/claude-0/art-${access}.html`);
  writeFileSync(f, `<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1"><script>${mock(access)}</script></head><body>${html}</body></html>`);
  const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.addInitScript((s) => { window.__snap = s; }, snap);
  await p.goto("file://" + f);
  await p.waitForTimeout(2500);
  const crew = p.getByRole("button", { name: "Crew Mode" });
  const visible = await crew.isVisible();
  console.log(`access=${access} crew button visible=${visible} errors=${JSON.stringify(errs)}`);
  if (visible) {
    await crew.click();
    await p.fill("#crew-req", "Add a countdown to my next day off");
    await p.getByRole("button", { name: "Send request" }).click();
    await p.waitForTimeout(800);
    console.log("items:", await p.locator(".req").count(), "stealth controls present:", await p.locator("text=Stealth").count());
    await p.screenshot({ path: "docs/screenshots/phone-21-requests-artifact.png" });
  }
  await p.close();
}
await b.close();
