import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import path from "node:path";
const FAM = { "Big Shoulders Display": ["big-shoulders-display", [700, 800, 900]], Figtree: ["figtree", [400, 500, 600, 700]], "JetBrains Mono": ["jetbrains-mono", [500, 600, 700]] };
let css = "";
for (const [fam, [pkg, ws]] of Object.entries(FAM)) for (const w of ws) css += `@font-face{font-family:"${fam}";font-weight:${w};src:url(https://fonts.local/${pkg}/files/${pkg}-latin-${w}-normal.woff2) format("woff2");}\n`;
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" });
const errs = [];
for (const [w, hgt, tag] of [[390, 844, "phone"], [1366, 768, "chromebook"]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: hgt }, deviceScaleFactor: 2 });
  await ctx.route("https://fonts.googleapis.com/**", (r) => r.fulfill({ contentType: "text/css", body: css }));
  await ctx.route("https://fonts.local/**", (r) => r.fulfill({ contentType: "font/woff2", body: readFileSync(path.join("node_modules/@fontsource", new URL(r.request().url()).pathname.slice(1))) }));
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("file://" + path.resolve("dist/index.html") + "?demo=1");
  await p.waitForTimeout(1500);
  await p.locator("text=Last flight").first().scrollIntoViewIfNeeded();
  await p.screenshot({ path: `docs/screenshots/${tag}-16-lastflight.png` });
  await p.evaluate(() => window.samRadarDemo.jump(35 * 60000)); // climbing out of Geneva
  await p.waitForTimeout(2500);
  await p.locator("text=Flight deck").first().scrollIntoViewIfNeeded();
  await p.screenshot({ path: `docs/screenshots/${tag}-17-deck-climb.png` });
  await p.evaluate(() => window.samRadarDemo.jump(60 * 60000));
  await p.waitForTimeout(2500);
  const box = await p.locator("svg[aria-label^='Altitude']").boundingBox();
  await p.mouse.move(box.x + box.width * 0.5, box.y + 60);
  await p.waitForTimeout(400);
  await p.locator("text=Flight deck").first().scrollIntoViewIfNeeded();
  await p.screenshot({ path: `docs/screenshots/${tag}-18-deck-cruise.png`, fullPage: tag === "phone" });
  await p.evaluate(() => window.samRadarDemo.jump(180 * 60000)); // mid-Atlantic gap
  await p.waitForTimeout(2500);
  await p.locator("text=Flight deck").first().scrollIntoViewIfNeeded();
  await p.screenshot({ path: `docs/screenshots/${tag}-19-deck-lost.png` });
  await ctx.close();
}
console.log("errors", errs);
await b.close();
