// Bundles the web app into two single-file pages:
//   dist/sam-radar-artifact.html — body fragment for a claude.ai artifact (the platform adds the document skeleton)
//   dist/index.html              — complete standalone page for any static host
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

// Where the page talks to: your Supabase edge function and project ref (see HANDOFF.md).
const { apiUrl: API, supabaseProject: PROJECT } = JSON.parse(readFileSync("config.json", "utf8"));

const r = await build({
  entryPoints: ["web/src/main.ts"],
  bundle: true, minify: true, format: "iife", target: "es2022", write: false, outdir: "dist/tmp",
  define: { __API__: JSON.stringify(API), __PROJECT__: JSON.stringify(PROJECT) },
  loader: { ".json": "json" }, legalComments: "none",
});
const js = r.outputFiles.find((f) => f.path.endsWith(".js")).text.replace(/<\/script/gi, "<\\/script");
const css = r.outputFiles.find((f) => f.path.endsWith(".css")).text;
const fonts = "https://fonts.googleapis.com/css2?family=Alfa+Slab+One&family=Big+Shoulders+Display:wght@700;800;900&family=Caveat:wght@400;600&family=Figtree:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600;700&display=swap";
const head = `<title>Sam Radar</title>
<meta name="robots" content="noindex, nofollow">
<meta name="description" content="Where in the world is Sam? Live flight radar, Destination Derby and Landing Mail.">
<meta name="theme-color" content="#0a1122">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${fonts}">
<style>${css}</style>`;
const body = `<div id="app"><div class="gate"><div class="card"><div class="brand"><b>SAM <i>RADAR</i></b></div><p class="muted">Warming up the radar…</p></div></div></div>
<script>${js}</script>`;
mkdirSync("dist", { recursive: true });
writeFileSync("dist/sam-radar-artifact.html", `${head}\n${body}\n`);
const icon = "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0a1122"/><circle cx="32" cy="32" r="21" fill="none" stroke="#ffb547" stroke-width="3"/><circle cx="32" cy="32" r="11" fill="none" stroke="#ffb547" stroke-width="2" opacity=".6"/><path d="M32 32 47 17" stroke="#ffb547" stroke-width="3" stroke-linecap="round"/></svg>`);
writeFileSync("dist/index.html", `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<link rel="icon" href="${icon}">
${head}
</head><body>
${body}
</body></html>
`);
writeFileSync("dist/robots.txt", "User-agent: *\nDisallow: /\n");
console.log("js", (js.length / 1024).toFixed(0) + "KB", "css", (css.length / 1024).toFixed(0) + "KB");
