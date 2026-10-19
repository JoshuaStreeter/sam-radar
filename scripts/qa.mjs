// Visual QA: drives Demo Mode through every state at phone and Chromebook sizes and saves screenshots.
import { chromium } from "playwright-core";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const FAM = {
  "Big Shoulders Display": ["big-shoulders-display", [700, 800, 900]],
  "Figtree": ["figtree", [400, 500, 600, 700]],
  "JetBrains Mono": ["jetbrains-mono", [500, 600, 700]],
  "Alfa Slab One": ["alfa-slab-one", [400]],
  "Caveat": ["caveat", [400, 600]],
};
let css = "";
for (const [fam, [pkg, ws]] of Object.entries(FAM)) for (const w of ws) css += `@font-face{font-family:"${fam}";font-weight:${w};src:url(https://fonts.local/${pkg}/files/${pkg}-latin-${w}-normal.woff2) format("woff2");}\n`;

const out = process.argv[2] ?? "docs/screenshots";
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
const errors = [];
async function page(w, hgt) {
  const ctx = await browser.newContext({ viewport: { width: w, height: hgt }, deviceScaleFactor: 2 });
  await ctx.route("https://fonts.googleapis.com/**", (r) => r.fulfill({ contentType: "text/css", body: css }));
  await ctx.route("https://fonts.gstatic.com/**", (r) => r.abort());
  await ctx.route("https://fonts.local/**", (r) => {
    const rel = new URL(r.request().url()).pathname.slice(1);
    r.fulfill({ contentType: "font/woff2", body: readFileSync(path.join("node_modules/@fontsource", rel)) });
  });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(`${w}: ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error") errors.push(`${w} console: ${m.text()}`); });
  await p.goto("file://" + path.resolve("dist/index.html") + "?demo=1");
  await p.waitForTimeout(1500);
  return p;
}
const shot = async (p, name, full = false) => { await p.waitForTimeout(700); await p.screenshot({ path: `${out}/${name}.png`, fullPage: full }); };
const tab = (p, label) => p.getByRole("button", { name: label, exact: false }).last().click();
const jump = (p, min) => p.evaluate((m) => window.samRadarDemo.jump(m * 60000), min);

for (const [w, hgt, tag] of [[390, 844, "phone"], [1366, 768, "chromebook"]]) {
  const p = await page(w, hgt);
  await shot(p, `${tag}-01-parked`, true);
  await jump(p, 20 + 60); // an hour after takeoff from Geneva
  await p.waitForTimeout(2500);
  await shot(p, `${tag}-02-airborne`, true);
  await jump(p, 240); // inside the mid-Atlantic coverage gap
  await p.waitForTimeout(2500);
  await shot(p, `${tag}-03-dark`);
  await jump(p, 300); // landed in St. Maarten
  await p.waitForTimeout(2500);
  await shot(p, `${tag}-04-landed`, true);
  await tab(p, "Derby");
  await shot(p, `${tag}-05-derby`, true);
  await tab(p, "Mail");
  await shot(p, `${tag}-06-mail`, true);
  await tab(p, "Reel");
  await p.waitForTimeout(3000);
  await shot(p, `${tag}-09-reel`);
  await p.getByRole("button", { name: "Crew Mode" }).click();
  await shot(p, `${tag}-10-crew`, true);
  if (tag === "phone") {
    // a 5-second reel render
    const vid = await p.evaluate(async () => {
      const m = await import("data:text/javascript,export default 1").catch(() => null);
      void m;
      return typeof MediaRecorder !== "undefined";
    });
    console.log("MediaRecorder", vid);
    await tab(p, "Reel");
    await p.getByRole("button", { name: "Render my reel" }).click();
    await p.waitForSelector(".reel-stage video", { timeout: 90000 });
    const info = await p.evaluate(async () => {
      const v = document.querySelector(".reel-stage video");
      const b = await fetch(v.src).then((r) => r.blob());
      return { size: b.size, type: b.type };
    });
    console.log("reel", info);
    await shot(p, `${tag}-11-reel-done`);
  }
  await p.context().close();
}
await browser.close();
writeFileSync(`${out}/errors.txt`, errors.join("\n"));
console.log("errors:", errors.length ? errors : "none");
