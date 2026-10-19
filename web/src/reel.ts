import { geoOrthographic, geoPath, geoGraticule10, geoInterpolate, geoCircle } from "d3-geo";
import type { Leg, Snapshot } from "../../shared/types.ts";
import { leaderboard } from "../../shared/derby.ts";
import { clock, flag } from "../../shared/text.ts";
import { subsolar } from "../../shared/geo.ts";
import { LAND, COUNTRIES, airport } from "./data.ts";
import { JET, altColor } from "./globe.ts";
import { chimeAt, flapTick } from "./audio.ts";

async function fontsReady() {
  try {
    await Promise.all([
      document.fonts.load('120px "Alfa Slab One"'), document.fonts.load('40px "Caveat"'),
      document.fonts.load('700 30px "JetBrains Mono"'), document.fonts.load('900 60px "Big Shoulders Display"'),
    ]);
  } catch { /* fall back to system fonts */ }
}
import { rotationLegs, stats } from "./model.ts";
import { h, nf, toast, countdown } from "./ui.ts";
import { saveFile } from "./save.ts";

export const RW = 720, RH = 1280;
const FPS = 30;

interface Scene { name: string; start: number; dur: number }
export interface ReelPlan {
  legs: Leg[];
  scenes: Scene[];
  total: number;
  st: ReturnType<typeof stats>;
  champ: { who: string; points: number; wins: number } | null;
  quote: { body: string; who: string } | null;
  range: string;
  outro: string;
}

const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const clamp = (x: number) => Math.max(0, Math.min(1, x));

export function plan(s: Snapshot, now: number): ReelPlan {
  let legs = rotationLegs(s).filter((l) => l.status === "landed" && l.to);
  if (legs.length > 10) legs = legs.slice(-10);
  const per = legs.length > 7 ? 2.1 : 2.6;
  const answered = s.rounds.filter((r) => r.answer);
  const lb = leaderboard(answered, s.picks, airport);
  const quotes = s.mail.filter((m) => m.reelOk && m.body && !m.hidden);
  const q = quotes.length ? quotes[Math.floor((now / 3_600_000) % quotes.length)] : null;
  const scenes: Scene[] = [];
  let t = 0;
  const add = (name: string, dur: number) => { scenes.push({ name, start: t, dur }); t += dur; };
  add("title", 4);
  if (legs.length) add("tour", legs.length * per + 1);
  add("stats", 5);
  if (lb[0]) add("champ", 3);
  if (q) add("quote", 4);
  add("outro", 3.5);
  const first = legs[0]?.offAt ?? s.settings.rotationStart;
  const fmt = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" }).toUpperCase();
  const end = s.settings.rotationEnd;
  return {
    legs, scenes, total: t, st: stats(s), champ: lb[0] ? { who: lb[0].who, points: lb[0].points, wins: lb[0].wins } : null,
    quote: q ? { body: q.body!, who: q.who } : null,
    range: `${fmt(first)} – ${fmt(now)}`,
    outro: end && end > now ? `Home in ${countdown(end - now)}` : "Welcome home, Sam",
  };
}

// deterministic starfield
const STARS: [number, number, number][] = [];
{
  let sd = 7;
  const r = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 220; i++) STARS.push([r() * RW, r() * RH, r()]);
}

function bg(ctx: CanvasRenderingContext2D, t: number) {
  const g = ctx.createLinearGradient(0, 0, 0, RH);
  g.addColorStop(0, "#0d1a38");
  g.addColorStop(1, "#05080f");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, RW, RH);
  for (const [x, y, b] of STARS) {
    ctx.fillStyle = `rgba(244,234,213,${0.15 + 0.5 * b * (0.6 + 0.4 * Math.sin(t * 2 + x))})`;
    ctx.fillRect(x, y, 1.4, 1.4);
  }
}

function flapWord(ctx: CanvasRenderingContext2D, word: string, cx: number, y: number, cw: number, t: number, delay: number) {
  const chars = [...word];
  const gap = 6, w = chars.length * (cw + gap) - gap;
  const ALPH = "ABCDEFGHIJKLMNOPQRSTUVWXYZ'";
  chars.forEach((ch, i) => {
    const x = cx - w / 2 + i * (cw + gap);
    const settle = delay + i * 0.07 + 0.45;
    const shown = t >= settle ? ch : t < delay ? " " : ALPH[Math.floor((t * 22 + i * 5) % ALPH.length)];
    const hh = cw * 1.4;
    ctx.fillStyle = "#1b1f2b";
    ctx.beginPath(); ctx.roundRect(x, y, cw, hh, 6); ctx.fill();
    ctx.fillStyle = "#0c0f16";
    ctx.fillRect(x, y + hh / 2 - 1.5, cw, 3);
    ctx.fillStyle = t >= settle ? "#ffb547" : "#f5f0e2";
    ctx.font = `700 ${cw * 0.95}px "JetBrains Mono", monospace`;
    ctx.textAlign = "center";
    ctx.fillText(shown, x + cw / 2, y + hh * 0.74);
  });
}

function centered(ctx: CanvasRenderingContext2D, text: string, y: number, font: string, color: string, alpha = 1) {
  ctx.globalAlpha = alpha;
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.fillText(text, RW / 2, y);
  ctx.globalAlpha = 1;
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/)) {
    const t = cur ? cur + " " + w : w;
    if (ctx.measureText(t).width > maxW && cur) { out.push(cur); cur = w; } else cur = t;
  }
  if (cur) out.push(cur);
  return out;
}

function legCoords(l: Leg): [number, number, number][] {
  const c: [number, number, number][] = [];
  if (l.from) c.push([l.from.lon, l.from.lat, 0]);
  for (const p of l.path) c.push([p[1], p[0], p[2]]);
  c.push([l.to!.lon, l.to!.lat, 0]);
  return c;
}

function along(coords: [number, number, number][], f: number): { pt: [number, number]; i: number } {
  const n = coords.length - 1;
  const x = clamp(f) * n;
  const i = Math.min(n - 1, Math.floor(x));
  const p = geoInterpolate([coords[i][0], coords[i][1]], [coords[i + 1][0], coords[i + 1][1]])(x - i);
  return { pt: p as [number, number], i };
}

export function drawFrame(ctx: CanvasRenderingContext2D, p: ReelPlan, t: number) {
  bg(ctx, t);
  const sc = p.scenes.find((s) => t >= s.start && t < s.start + s.dur) ?? p.scenes[p.scenes.length - 1];
  const u = (t - sc.start) / sc.dur;
  const fadeIn = clamp((t - sc.start) / 0.35), fadeOut = clamp((sc.start + sc.dur - t) / 0.35);
  const a = Math.min(fadeIn, fadeOut);

  if (sc.name === "title") {
    flapWord(ctx, "SAM'S", RW / 2, 440, 78, t, 0.2);
    flapWord(ctx, "ROTATION", RW / 2, 580, 70, t, 0.6);
    centered(ctx, p.range, 790, '600 30px "JetBrains Mono", monospace', "#8d9bb7", clamp((t - 1.6) / 0.6) * fadeOut);
    centered(ctx, "A SAM RADAR PRODUCTION", 1180, '700 20px "JetBrains Mono", monospace', "rgba(244,234,213,0.5)", clamp((t - 2) / 0.6) * fadeOut);
    return;
  }

  if (sc.name === "tour") {
    const per = (sc.dur - 1) / p.legs.length;
    const li = Math.min(p.legs.length - 1, Math.floor((t - sc.start) / per));
    const lu = clamp(((t - sc.start) - li * per) / (per * 0.82));
    const leg = p.legs[li];
    const coords = legCoords(leg);
    const head = along(coords, ease(lu));
    const mid = along(coords, 0.5).pt;
    const k = Math.max(1, Math.min(3.4, 2600 / Math.max(250, leg.distNm)));
    const center: [number, number] = [(head.pt[0] * 0.55 + mid[0] * 0.45), (head.pt[1] * 0.55 + mid[1] * 0.45)];
    const R = 300 * k;
    const proj = geoOrthographic().translate([RW / 2, RH * 0.47]).scale(R).clipAngle(90).rotate([-center[0], -center[1]]);
    const path = geoPath(proj, ctx);
    ctx.globalAlpha = a;
    const sea = ctx.createRadialGradient(RW / 2 - R * 0.3, RH * 0.47 - R * 0.35, R * 0.1, RW / 2, RH * 0.47, R);
    sea.addColorStop(0, "#1b3264");
    sea.addColorStop(1, "#0b1631");
    ctx.fillStyle = sea;
    ctx.beginPath(); path({ type: "Sphere" }); ctx.fill();
    ctx.strokeStyle = "rgba(127,196,255,0.08)"; ctx.lineWidth = 1;
    ctx.beginPath(); path(geoGraticule10()); ctx.stroke();
    ctx.fillStyle = "#26395f";
    ctx.beginPath(); path(LAND); ctx.fill();
    ctx.strokeStyle = "rgba(10,17,34,0.6)";
    ctx.beginPath(); path(COUNTRIES); ctx.stroke();
    const [sLat, sLon] = subsolar(leg.onAt ?? leg.offAt);
    ctx.fillStyle = "rgba(2,5,14,0.35)";
    ctx.beginPath(); path(geoCircle().center([sLon + 180, -sLat]).radius(90)()); ctx.fill();
    for (let j = 0; j < li; j++) {
      ctx.strokeStyle = "rgba(244,234,213,0.45)"; ctx.lineWidth = 2.5;
      ctx.beginPath(); path({ type: "LineString", coordinates: legCoords(p.legs[j]).map((c) => [c[0], c[1]]) }); ctx.stroke();
    }
    ctx.lineCap = "round";
    for (const [wid, al] of [[16, 0.25], [5, 1]] as [number, number][]) {
      for (let j = 1; j <= head.i; j++) {
        ctx.strokeStyle = altColor(coords[j][2], al); ctx.lineWidth = wid;
        ctx.beginPath(); path({ type: "LineString", coordinates: [[coords[j - 1][0], coords[j - 1][1]], [coords[j][0], coords[j][1]]] }); ctx.stroke();
      }
      ctx.strokeStyle = altColor(coords[head.i + 1][2], al); ctx.lineWidth = wid;
      ctx.beginPath(); path({ type: "LineString", coordinates: [[coords[head.i][0], coords[head.i][1]], head.pt] }); ctx.stroke();
    }
    const hp = proj(head.pt), ahead = proj(along(coords, Math.min(1, ease(lu) + 0.01)).pt);
    if (hp && ahead && lu < 0.98) {
      ctx.save(); ctx.translate(hp[0], hp[1]); ctx.rotate(Math.atan2(ahead[0] - hp[0], -(ahead[1] - hp[1])));
      ctx.scale(2.4, 2.4); ctx.shadowColor = "rgba(255,181,71,0.95)"; ctx.shadowBlur = 16; ctx.fillStyle = "#ffe2ad"; ctx.fill(JET); ctx.restore();
    }
    const dp = proj([leg.to!.lon, leg.to!.lat]);
    if (dp && lu > 0.9) {
      const pop = clamp((lu - 0.9) / 0.1);
      ctx.strokeStyle = `rgba(255,181,71,${pop})`; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(dp[0], dp[1], 10 + 18 * (1 - pop), 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = "#ffb547"; ctx.beginPath(); ctx.arc(dp[0], dp[1], 8, 0, Math.PI * 2); ctx.fill();
    }
    // captions
    centered(ctx, `LEG ${li + 1} OF ${p.legs.length}`, 150, '700 24px "JetBrains Mono", monospace', "#8d9bb7", a);
    centered(ctx, `${leg.from?.iata || leg.from?.icao || "???"}  ✈  ${leg.to!.iata || leg.to!.icao}`, 200, '700 34px "JetBrains Mono", monospace', "#f4ead5", a);
    const cityA = clamp((lu - 0.72) / 0.2);
    const city = (leg.to!.city || leg.to!.name).toUpperCase();
    ctx.font = '900 96px "Big Shoulders Display", Impact, sans-serif';
    let px = 96;
    while (ctx.measureText(city).width > RW - 80 && px > 50) { px -= 6; ctx.font = `900 ${px}px "Big Shoulders Display", Impact, sans-serif`; }
    centered(ctx, city, 1080 + (1 - cityA) * 30, ctx.font, "#f4ead5", cityA * a);
    const tz = leg.toTz ?? Math.round(leg.to!.lon / 15) * 3600;
    centered(ctx, `${flag(leg.to!.cc)}  LANDED ${clock(leg.onAt!, tz).toUpperCase()} LOCAL`, 1140, '600 26px "JetBrains Mono", monospace', "#ffb547", cityA * a);
    ctx.globalAlpha = 1;
    return;
  }

  if (sc.name === "stats") {
    const st = p.st;
    const cu = ease(clamp(u / 0.6));
    const rows: [string, string][] = [
      [nf(st.miles * cu), "MILES FLOWN"],
      [nf(st.hours * cu, 1), "HOURS ALOFT"],
      [String(Math.round(st.tzCrossed * cu)), "TIME ZONES CROSSED"],
      [String(Math.round(st.airports.length * cu)), "AIRPORTS"],
    ];
    centered(ctx, "THE NUMBERS", 190, '700 26px "JetBrains Mono", monospace', "#8d9bb7", a);
    rows.forEach(([v, l], i) => {
      const y = 330 + i * 190;
      const ra = clamp((u - i * 0.08) / 0.2) * a;
      centered(ctx, v, y, '900 120px "Big Shoulders Display", Impact, sans-serif', "#ffb547", ra);
      centered(ctx, l, y + 44, '700 24px "JetBrains Mono", monospace', "#f4ead5", ra);
    });
    centered(ctx, st.countries.map(flag).join(" "), 1140, "54px serif", "#fff", clamp((u - 0.4) / 0.2) * a);
    return;
  }

  if (sc.name === "champ" && p.champ) {
    centered(ctx, "DESTINATION DERBY", 420, '700 28px "JetBrains Mono", monospace', "#8d9bb7", a);
    centered(ctx, "🏆", 600, "150px serif", "#fff", a);
    centered(ctx, p.champ.who.toUpperCase(), 760, '900 110px "Big Shoulders Display", Impact, sans-serif', "#f4ead5", a);
    centered(ctx, `${nf(p.champ.points)} PTS · ${p.champ.wins} WIN${p.champ.wins === 1 ? "" : "S"}`, 830, '700 30px "JetBrains Mono", monospace', "#ffb547", a);
    centered(ctx, "knows Sam's schedule better than Sam", 900, '400 44px "Caveat", cursive', "#8d9bb7", a);
    return;
  }

  if (sc.name === "quote" && p.quote) {
    ctx.globalAlpha = a;
    ctx.fillStyle = "#f3e8cf";
    ctx.save(); ctx.translate(RW / 2, 640); ctx.rotate(-0.03);
    ctx.beginPath(); ctx.roundRect(-300, -250, 600, 500, 10); ctx.fill();
    ctx.fillStyle = "#2a2118";
    ctx.font = '400 56px "Caveat", cursive';
    const shown = p.quote.body.slice(0, Math.ceil(p.quote.body.length * clamp(u / 0.6)));
    const lines = wrapLines(ctx, `“${shown}`, 520).slice(0, 6);
    ctx.textAlign = "left";
    lines.forEach((ln, i) => ctx.fillText(ln, -260, -170 + i * 62));
    ctx.font = '700 22px "JetBrains Mono", monospace';
    ctx.fillText(`— ${p.quote.who.toUpperCase()}`, -260, 210);
    ctx.restore();
    centered(ctx, "LANDING MAIL", 300, '700 26px "JetBrains Mono", monospace', "#8d9bb7", a);
    ctx.globalAlpha = 1;
    return;
  }

  // outro
  const x = -80 + (RW + 160) * ease(clamp(u / 0.8));
  ctx.save(); ctx.translate(x, 470); ctx.rotate(Math.PI / 2); ctx.scale(3.4, 3.4);
  ctx.shadowColor = "rgba(255,181,71,0.9)"; ctx.shadowBlur = 20; ctx.fillStyle = "#ffe2ad"; ctx.fill(JET); ctx.restore();
  ctx.strokeStyle = "rgba(255,181,71,0.5)"; ctx.lineWidth = 3; ctx.setLineDash([12, 12]);
  ctx.beginPath(); ctx.moveTo(-80, 470); ctx.lineTo(x - 50, 470); ctx.stroke(); ctx.setLineDash([]);
  let op = 128;
  do { ctx.font = `900 ${op}px "Big Shoulders Display", Impact, sans-serif`; op -= 6; } while (ctx.measureText("SAM RADAR").width > RW - 80 && op > 50);
  centered(ctx, "SAM RADAR", 680, ctx.font, "#f4ead5", a);
  centered(ctx, p.outro.toUpperCase(), 760, '700 34px "JetBrains Mono", monospace', "#ffb547", a);
  centered(ctx, `${nf(p.st.miles)} miles · ${p.legs.length} legs · ${p.st.countries.length} countries`, 830, '500 24px "JetBrains Mono", monospace', "#8d9bb7", a);
}

/** Schedule the soundtrack into an audio graph (ambient chords, flap ticks, a chime per landing). */
function score(c: AudioContext, dest: AudioNode, p: ReelPlan, t0: number) {
  const master = c.createGain();
  master.gain.value = 0.9;
  master.connect(dest);
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 1800;
  lp.connect(master);
  const chords = [[261.6, 329.6, 392.0, 493.9], [220.0, 261.6, 329.6, 392.0], [174.6, 220.0, 261.6, 329.6], [196.0, 246.9, 293.7, 392.0]];
  const bar = 4;
  for (let s = 0, k = 0; s < p.total; s += bar, k++) {
    for (const f of chords[k % chords.length]) {
      for (const det of [-3, 3]) {
        const o = c.createOscillator();
        o.type = "triangle";
        o.frequency.value = f / 2;
        o.detune.value = det;
        const g = c.createGain();
        const st = t0 + s;
        g.gain.setValueAtTime(0, st);
        g.gain.linearRampToValueAtTime(0.028, st + 1.2);
        g.gain.linearRampToValueAtTime(0.02, st + bar - 0.4);
        g.gain.linearRampToValueAtTime(0, st + bar + 0.6);
        o.connect(g).connect(lp);
        o.start(st);
        o.stop(st + bar + 0.7);
      }
    }
  }
  for (let i = 0; i < 40; i++) flapTick(c, master, t0 + 0.25 + i * 0.045 + Math.random() * 0.02, 0.07);
  chimeAt(c, master, t0 + 0.2, 0.16);
  const tour = p.scenes.find((s) => s.name === "tour");
  if (tour) {
    const per = (tour.dur - 1) / p.legs.length;
    p.legs.forEach((_, i) => chimeAt(c, master, t0 + tour.start + i * per + per * 0.82, 0.07));
  }
  const out = p.scenes.find((s) => s.name === "outro");
  if (out) chimeAt(c, master, t0 + out.start + 0.3, 0.2);
}

function pickMime(): string {
  const opts = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
  return opts.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ?? "";
}

/** Record the reel in real time. Resolves with the finished video. */
export async function record(p: ReelPlan, canvas: HTMLCanvasElement, onProgress: (f: number) => void, maxSeconds = Infinity): Promise<Blob> {
  await fontsReady();
  const ctx = canvas.getContext("2d")!;
  const dur = Math.min(p.total, maxSeconds);
  const vstream = canvas.captureStream(FPS);
  const ac = new AudioContext();
  const dest = ac.createMediaStreamDestination();
  score(ac, dest, p, ac.currentTime + 0.05);
  const stream = new MediaStream([...vstream.getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const mime = pickMime();
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 6_000_000 } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise<Blob>((res) => (rec.onstop = () => res(new Blob(chunks, { type: rec.mimeType || "video/webm" }))));
  drawFrame(ctx, p, 0);
  rec.start(250);
  const start = performance.now();
  await new Promise<void>((res) => {
    const step = () => {
      const t = (performance.now() - start) / 1000;
      drawFrame(ctx, p, Math.min(t, dur - 0.001));
      onProgress(Math.min(1, t / dur));
      if (t >= dur) return res();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  rec.stop();
  const blob = await done;
  await ac.close();
  return blob;
}

export class ReelView {
  readonly el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private stage = h("div", { class: "reel-stage" });
  private bar = h("i");
  private btn: HTMLButtonElement;
  private info = h("p", { class: "muted", style: "text-align:center;max-width:46ch;margin:0" });
  private snap: Snapshot | null = null;
  private previewT = 0;
  private busy = false;

  constructor() {
    this.canvas = h("canvas", { width: RW, height: RH, "aria-label": "Rotation Reel preview" });
    this.btn = h("button", { class: "btn", onclick: () => this.render() }, "Render my reel");
    this.stage.append(this.canvas, h("div", { class: "progress", "aria-hidden": "true" }, this.bar), this.btn, this.info);
    this.el = h("div", {},
      h("header", { class: "view-head" },
        h("h1", { class: "h1" }, "Rotation Reel"),
        h("p", {}, "One tap turns the whole rotation into a vertical video: split-flap titles, a globe tour with glowing contrails, the stats, the Derby champ and a line of Landing Mail — with an original soundtrack. Made right here in your browser."),
      ),
      this.stage,
    );
    const loop = () => {
      if (!this.busy && this.snap && this.el.isConnected) {
        const p = plan(this.snap, this.snap.now);
        this.previewT = (this.previewT + 1 / 60) % p.total;
        drawFrame(this.canvas.getContext("2d")!, p, this.previewT);
      }
      requestAnimationFrame(loop);
    };
    void fontsReady().then(() => requestAnimationFrame(loop));
  }

  update(s: Snapshot) {
    this.snap = s;
    const p = plan(s, s.now);
    this.info.textContent = `${Math.round(p.total)} seconds · ${p.legs.length} leg${p.legs.length === 1 ? "" : "s"} · ${nf(p.st.miles)} miles. Rendering takes as long as the video — keep this tab open.`;
  }

  private async render() {
    if (!this.snap || this.busy) return;
    if (typeof MediaRecorder === "undefined" || !this.canvas.captureStream) { toast("This browser can't record video. Try Chrome."); return; }
    this.busy = true;
    this.btn.disabled = true;
    this.btn.textContent = "Rendering…";
    try {
      const p = plan(this.snap, this.snap.now);
      const blob = await record(p, this.canvas, (f) => (this.bar.style.width = `${Math.round(f * 100)}%`));
      const url = URL.createObjectURL(blob);
      const ext = blob.type.includes("mp4") ? "mp4" : "webm";
      const video = h("video", { src: url, controls: true, playsinline: true, autoplay: true });
      const save = h("button", { class: "btn", onclick: () => saveFile(blob, `sams-rotation.${ext}`, "Sam's rotation, as seen from the ground ✈️") }, "Save / share video");
      const again = h("button", { class: "btn ghost", onclick: () => { video.remove(); save.remove(); again.remove(); this.canvas.hidden = false; URL.revokeObjectURL(url); } }, "Back to preview");
      this.canvas.hidden = true;
      this.stage.prepend(video);
      this.btn.after(save, again);
    } catch (e) {
      toast(`Couldn't render: ${(e as Error).message}`);
    } finally {
      this.busy = false;
      this.btn.disabled = false;
      this.btn.textContent = "Render again";
      this.bar.style.width = "0";
    }
  }
}
