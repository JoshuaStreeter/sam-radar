// Renders the demo reel headlessly and saves the video for frame inspection.
import { chromium } from "playwright-core";
import path from "node:path";
import { writeFileSync } from "node:fs";
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" });
const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
await p.route("https://fonts.googleapis.com/**", (r) => r.fulfill({ contentType: "text/css", body: "" }));
await p.goto("file://" + path.resolve("dist/index.html") + "?demo=1");
await p.waitForTimeout(1200);
await p.evaluate(() => window.samRadarDemo.jump(10 * 3600000));
await p.waitForTimeout(1200);
await p.getByRole("button", { name: "Reel" }).last().click();
await p.getByRole("button", { name: "Render my reel" }).click();
await p.waitForSelector(".reel-stage video", { timeout: 120000 });
const b64 = await p.evaluate(async () => {
  const v = document.querySelector(".reel-stage video");
  const buf = await fetch(v.src).then((r) => r.arrayBuffer());
  let s = ""; const u = new Uint8Array(buf);
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
});
writeFileSync("dist/reel.mp4", Buffer.from(b64, "base64"));
await browser.close();
