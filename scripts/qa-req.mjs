// Crew Mode change-request box in demo mode: send one, screenshot.
import { chromium } from "playwright-core";
import path from "path";
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" });
const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const errs = [];
p.on("pageerror", (e) => errs.push(e.message));
await p.goto("file://" + path.resolve("dist/index.html") + "?demo=1");
await p.waitForTimeout(2500);
await p.getByRole("button", { name: "Crew Mode" }).click();
await p.fill("#crew-req", "Add a countdown to my next day off");
await p.getByRole("button", { name: "Send request" }).click();
await p.waitForTimeout(1500);
await p.locator("#crew-req").scrollIntoViewIfNeeded();
await p.screenshot({ path: "docs/screenshots/phone-20-requests.png", fullPage: false });
console.log("items:", await p.locator(".req").count(), "errors:", errs);
await b.close();
