import { isaTempC } from "../../shared/geo.ts";

/** What the instruments show. Everything comes from ADS-B except pitch and bank, which are reconstructed. */
export interface PfdInput {
  gs: number;
  alt: number;
  vr: number;
  trk: number;
  /** degrees, positive = right wing down */
  bank: number;
  /** transponder not heard: freeze and flag the instruments */
  lost: boolean;
  /** magenta bug: bearing to the scheduled destination, if known */
  bug: number | null;
}

const MAGENTA = "#ff4fd8", GREEN = "#3fe08a", WHITE = "#f2f2ee", AMBER = "#ffb547", RED = "#ff4a3d";
const SKY_T = "#1b5fd6", SKY_B = "#4f97f2", GND_T = "#8a5a2b", GND_B = "#5a3715";

/** Pitch attitude implied by the flight path angle, plus a typical ~2.5° cruise deck angle. */
export function pitchFrom(vrFpm: number, gsKt: number): number {
  const fpa = (Math.atan2(vrFpm, Math.max(gsKt, 60) * 101.27) * 180) / Math.PI;
  return Math.max(-15, Math.min(20, fpa + 2.5));
}

/** Coordinated-turn bank angle for a turn rate (deg/s) at a ground speed (kt). */
export function bankFrom(turnDegPerSec: number, gsKt: number): number {
  const v = gsKt * 0.5144;
  const w = (turnDegPerSec * Math.PI) / 180;
  return Math.max(-30, Math.min(30, (Math.atan((v * w) / 9.81) * 180) / Math.PI));
}

const ease = (cur: number, target: number, k: number) => cur + (target - cur) * k;
const angEase = (cur: number, target: number, k: number) => cur + ((((target - cur) % 360) + 540) % 360 - 180) * k;

/**
 * Glass-cockpit primary flight display in the spirit of the Global 7500's flight deck:
 * attitude indicator, speed and altitude tapes, vertical speed, heading arc.
 */
export class Pfd {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private target: PfdInput | null = null;
  private cur: PfdInput & { pitch: number } = { gs: 0, alt: 0, vr: 0, trk: 0, bank: 0, lost: false, bug: null, pitch: 2.5 };

  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("role", "img");
    this.canvas.style.cssText = "width:100%;aspect-ratio:16/11;display:block;border-radius:12px;background:#05070c";
    this.el = document.createElement("div");
    this.el.append(this.canvas);
    this.ctx = this.canvas.getContext("2d")!;
    const loop = () => {
      requestAnimationFrame(loop);
      if (!this.target || !this.el.isConnected) return;
      this.step();
      this.draw();
    };
    requestAnimationFrame(loop);
  }

  set(input: PfdInput) {
    const first = !this.target;
    this.target = input;
    if (first) this.cur = { ...input, pitch: pitchFrom(input.vr, input.gs) };
    this.canvas.setAttribute("aria-label", `Instrument panel: ${Math.round(input.gs)} knots ground speed, ${Math.round(input.alt)} feet, vertical speed ${Math.round(input.vr)} feet per minute, track ${Math.round(input.trk)} degrees`);
  }

  private step() {
    const t = this.target!;
    const c = this.cur;
    c.gs = ease(c.gs, t.gs, 0.06);
    c.alt = ease(c.alt, t.alt, 0.06);
    c.vr = ease(c.vr, t.vr, 0.06);
    c.trk = (angEase(c.trk, t.trk, 0.06) + 360) % 360;
    c.bank = ease(c.bank, t.bank, 0.05);
    c.pitch = ease(c.pitch, pitchFrom(t.vr, t.gs), 0.05);
    c.lost = t.lost;
    c.bug = t.bug;
  }

  private draw() {
    const cv = this.canvas;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return;
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#05070c";
    ctx.fillRect(0, 0, W, H);
    const s = this.cur;
    const u = Math.min(W / 560, H / 385); // scale unit
    const font = (px: number, w = 700) => `${w} ${Math.round(px * u)}px "JetBrains Mono", ui-monospace, monospace`;

    // layout
    const tapeW = 78 * u, gap = 10 * u;
    const top = 30 * u, bottom = H - 88 * u;
    const aiX = tapeW + gap * 2, aiW = W - 2 * (tapeW + gap * 2) - 26 * u, aiY = top, aiH = bottom - top;
    const cx = aiX + aiW / 2, cy = aiY + aiH / 2;

    // --- attitude indicator
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(aiX, aiY, aiW, aiH, 10 * u);
    ctx.clip();
    const ppd = aiH / 50; // pixels per degree of pitch
    ctx.translate(cx, cy);
    ctx.rotate((-s.bank * Math.PI) / 180);
    ctx.translate(0, s.pitch * ppd);
    const big = Math.max(W, H) * 2;
    let g = ctx.createLinearGradient(0, -aiH, 0, 0);
    g.addColorStop(0, SKY_T); g.addColorStop(1, SKY_B);
    ctx.fillStyle = g; ctx.fillRect(-big, -big, big * 2, big);
    g = ctx.createLinearGradient(0, 0, 0, aiH);
    g.addColorStop(0, GND_T); g.addColorStop(1, GND_B);
    ctx.fillStyle = g; ctx.fillRect(-big, 0, big * 2, big);
    ctx.strokeStyle = WHITE; ctx.lineWidth = 2 * u;
    ctx.beginPath(); ctx.moveTo(-big, 0); ctx.lineTo(big, 0); ctx.stroke();
    ctx.fillStyle = WHITE; ctx.font = font(11); ctx.textAlign = "right"; ctx.textBaseline = "middle";
    for (let d = -30; d <= 30; d += 2.5) {
      if (d === 0) continue;
      const y = -d * ppd, major = d % 10 === 0, mid = d % 5 === 0;
      const hw = (major ? 46 : mid ? 26 : 12) * u;
      ctx.lineWidth = (major ? 1.6 : 1.1) * u;
      ctx.beginPath(); ctx.moveTo(-hw, y); ctx.lineTo(hw, y); ctx.stroke();
      if (major) { ctx.fillText(String(Math.abs(d)), -hw - 5 * u, y); ctx.textAlign = "left"; ctx.fillText(String(Math.abs(d)), hw + 5 * u, y); ctx.textAlign = "right"; }
    }
    ctx.restore();

    // bank scale (fixed) + pointer (rotates)
    const r = Math.min(aiW, aiH) * 0.42;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = WHITE; ctx.lineWidth = 1.6 * u;
    ctx.beginPath(); ctx.arc(0, 0, r, (-150 * Math.PI) / 180, (-30 * Math.PI) / 180); ctx.stroke();
    for (const a of [-60, -45, -30, -20, -10, 10, 20, 30, 45, 60]) {
      const len = (Math.abs(a) === 30 || Math.abs(a) === 60 ? 12 : 7) * u;
      const t = ((a - 90) * Math.PI) / 180;
      ctx.beginPath(); ctx.moveTo(Math.cos(t) * r, Math.sin(t) * r); ctx.lineTo(Math.cos(t) * (r + len), Math.sin(t) * (r + len)); ctx.stroke();
    }
    ctx.fillStyle = WHITE;
    ctx.beginPath(); ctx.moveTo(0, -r - 1); ctx.lineTo(-6 * u, -r - 11 * u); ctx.lineTo(6 * u, -r - 11 * u); ctx.closePath(); ctx.fill();
    ctx.rotate((-s.bank * Math.PI) / 180);
    ctx.fillStyle = "#ffe066";
    ctx.beginPath(); ctx.moveTo(0, -r + 1); ctx.lineTo(-7 * u, -r + 12 * u); ctx.lineTo(7 * u, -r + 12 * u); ctx.closePath(); ctx.fill();
    ctx.restore();

    // aircraft symbol
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = "#111"; ctx.strokeStyle = "#ffe066"; ctx.lineWidth = 3 * u;
    for (const sgn of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(sgn * 70 * u, 0); ctx.lineTo(sgn * 26 * u, 0); ctx.lineTo(sgn * 26 * u, 10 * u); ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(-18 * u, 12 * u); ctx.lineTo(0, 0); ctx.lineTo(18 * u, 12 * u); ctx.stroke();
    ctx.fillStyle = "#ffe066"; ctx.fillRect(-3 * u, -3 * u, 6 * u, 6 * u);
    ctx.restore();

    // --- speed tape (left) and altitude tape (right)
    this.tape(ctx, gap, top, tapeW, aiH, s.gs, 10, 1.6, (v) => String(Math.round(v)), "GS KT", u, font, false);
    this.tape(ctx, W - tapeW - gap - 26 * u, top, tapeW, aiH, s.alt, 100, 0.13, (v) => String(Math.round(v / 100) * 100), "ALT FT", u, font, true);

    // --- vertical speed (far right)
    const vx = W - 22 * u, vy0 = top + 10 * u, vh = aiH - 20 * u, vmid = vy0 + vh / 2;
    ctx.strokeStyle = "#8a8f9c"; ctx.lineWidth = 1 * u; ctx.fillStyle = "#8a8f9c"; ctx.font = font(8, 600); ctx.textAlign = "center";
    for (const k of [-6, -4, -2, -1, 0, 1, 2, 4, 6]) {
      const y = vmid - (Math.sign(k) * Math.sqrt(Math.abs(k) / 6) * vh) / 2;
      ctx.beginPath(); ctx.moveTo(vx - 6 * u, y); ctx.lineTo(vx + 2 * u, y); ctx.stroke();
      if (k && Math.abs(k) !== 1) ctx.fillText(String(Math.abs(k)), vx + 10 * u, y + 3 * u);
    }
    const vk = Math.max(-6, Math.min(6, s.vr / 1000));
    const vyN = vmid - (Math.sign(vk) * Math.sqrt(Math.abs(vk) / 6) * vh) / 2;
    ctx.strokeStyle = GREEN; ctx.lineWidth = 2.5 * u;
    ctx.beginPath(); ctx.moveTo(vx - 16 * u, vmid); ctx.lineTo(vx, vyN); ctx.stroke();
    ctx.fillStyle = GREEN; ctx.font = font(10);
    if (Math.abs(s.vr) >= 200) ctx.fillText(String(Math.round(s.vr / 50) * 50), vx - 4 * u, s.vr > 0 ? vy0 - 4 * u : vy0 + vh + 12 * u);

    // --- heading arc (bottom)
    const hx = W / 2, hr = 150 * u, hy = H - 10 * u + hr - 64 * u;
    ctx.save();
    ctx.beginPath(); ctx.rect(0, bottom + 6 * u, W, H - bottom); ctx.clip();
    ctx.fillStyle = "#0b0f18"; ctx.beginPath(); ctx.arc(hx, hy, hr, 0, Math.PI * 2); ctx.fill();
    ctx.translate(hx, hy);
    ctx.strokeStyle = WHITE; ctx.fillStyle = WHITE; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (let d = 0; d < 360; d += 5) {
      const a = ((d - s.trk - 90) * Math.PI) / 180;
      const long = d % 10 === 0;
      ctx.lineWidth = (long ? 1.6 : 1) * u;
      const r1 = hr - (long ? 12 : 7) * u;
      ctx.beginPath(); ctx.moveTo(Math.cos(a) * hr, Math.sin(a) * hr); ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1); ctx.stroke();
      if (d % 30 === 0) {
        const lbl = d === 0 ? "N" : d === 90 ? "E" : d === 180 ? "S" : d === 270 ? "W" : String(d / 10);
        ctx.save(); ctx.translate(Math.cos(a) * (hr - 24 * u), Math.sin(a) * (hr - 24 * u)); ctx.rotate(a + Math.PI / 2);
        ctx.font = font(lbl.length === 1 && /[NESW]/.test(lbl) ? 13 : 11); ctx.fillText(lbl, 0, 0); ctx.restore();
      }
    }
    if (s.bug !== null) {
      const a = ((s.bug - s.trk - 90) * Math.PI) / 180;
      ctx.fillStyle = MAGENTA;
      ctx.save(); ctx.rotate(a + Math.PI / 2); ctx.fillRect(-6 * u, -hr - 2 * u, 12 * u, 8 * u); ctx.restore();
    }
    ctx.restore();
    // lubber line + readout
    ctx.fillStyle = "#05070c"; ctx.strokeStyle = WHITE; ctx.lineWidth = 1.5 * u;
    const bw = 58 * u, bh = 22 * u, by = hy - hr - bh - 4 * u;
    ctx.beginPath(); ctx.roundRect(hx - bw / 2, by, bw, bh, 4 * u); ctx.fill(); ctx.stroke();
    ctx.fillStyle = GREEN; ctx.font = font(14); ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(String(Math.round(s.trk) % 360).padStart(3, "0") + "°", hx, by + bh / 2 + 1);
    ctx.fillStyle = "#8a8f9c"; ctx.font = font(9, 600);
    ctx.fillText("TRK", hx - bw / 2 - 16 * u, by + bh / 2);

    // --- top annunciator strip
    ctx.font = font(11); ctx.textBaseline = "middle"; ctx.textAlign = "left";
    const items: [string, string][] = [
      ["FL", String(Math.round(s.alt / 100)).padStart(3, "0")],
      ["M≈", (s.gs / (661.5 * Math.sqrt(Math.max(0.75, (isaTempC(s.alt) + 273.15) / 288.15)))).toFixed(2).replace(/^0/, "")],
      ["OAT", `${Math.round(isaTempC(s.alt))}°C`],
      ["V/S", `${s.vr > 0 ? "+" : ""}${Math.round(s.vr / 50) * 50}`],
    ];
    let x = gap;
    for (const [k, v] of items) {
      ctx.fillStyle = "#8a8f9c"; ctx.fillText(k, x, 14 * u); x += ctx.measureText(k).width + 5 * u;
      ctx.fillStyle = GREEN; ctx.fillText(v, x, 14 * u); x += ctx.measureText(v).width + 16 * u;
    }

    // --- failure flags when the transponder isn't heard
    if (s.lost) {
      ctx.fillStyle = "rgba(5,7,12,0.45)"; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = RED; ctx.lineWidth = 3 * u;
      for (const [x0, w0] of [[gap, tapeW], [W - tapeW - gap - 26 * u, tapeW]]) {
        ctx.beginPath(); ctx.moveTo(x0, top); ctx.lineTo(x0 + w0, bottom); ctx.moveTo(x0 + w0, top); ctx.lineTo(x0, bottom); ctx.stroke();
      }
      ctx.fillStyle = "#05070c"; ctx.strokeStyle = AMBER; ctx.lineWidth = 2 * u;
      const fw = 190 * u, fh = 30 * u;
      ctx.beginPath(); ctx.roundRect(cx - fw / 2, cy - fh / 2, fw, fh, 4 * u); ctx.fill(); ctx.stroke();
      ctx.fillStyle = AMBER; ctx.font = font(12); ctx.textAlign = "center";
      ctx.fillText("ADS-B LOST · LAST KNOWN", cx, cy + 1);
    }
  }

  /** Scrolling tape with a boxed current-value readout. */
  private tape(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, v: number, step: number, pxPer: number,
    fmt: (v: number) => string, label: string, u: number, font: (px: number, w?: number) => string, right: boolean) {
    ctx.save();
    ctx.fillStyle = "#1a1e29";
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 6 * u); ctx.fill();
    ctx.clip();
    const mid = y + h / 2;
    const ppu = pxPer * u; // pixels per unit
    const span = h / 2 / ppu;
    ctx.strokeStyle = WHITE; ctx.fillStyle = WHITE; ctx.lineWidth = 1.3 * u; ctx.font = font(11, 600); ctx.textBaseline = "middle";
    const start = Math.floor((v - span) / step) * step;
    for (let t = start; t <= v + span; t += step) {
      if (t < 0) continue;
      const yy = mid - (t - v) * ppu;
      const major = Math.round(t / step) % (right ? 5 : 2) === 0;
      const edge = right ? x : x + w;
      const dir = right ? 1 : -1;
      ctx.beginPath(); ctx.moveTo(edge, yy); ctx.lineTo(edge + dir * (major ? 10 : 5) * u, yy); ctx.stroke();
      if (major) { ctx.textAlign = right ? "left" : "right"; ctx.fillText(fmt(t), edge + dir * 14 * u, yy); }
    }
    ctx.restore();
    // readout box
    const bh = 30 * u, bw = w + 6 * u, bx = right ? x - 3 * u : x - 3 * u;
    ctx.fillStyle = "#05070c"; ctx.strokeStyle = WHITE; ctx.lineWidth = 1.6 * u;
    ctx.beginPath(); ctx.roundRect(bx, mid - bh / 2, bw, bh, 4 * u); ctx.fill(); ctx.stroke();
    ctx.fillStyle = GREEN; ctx.font = font(16); ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(right ? Math.round(v / 10) * 10 + "" : Math.round(v) + "", bx + bw / 2, mid + 1);
    ctx.fillStyle = "#8a8f9c"; ctx.font = font(9, 600);
    ctx.fillText(label, x + w / 2, y + h + 12 * u);
  }
}
