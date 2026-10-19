import { geoCircle, geoGraticule10, geoOrthographic, geoPath, geoDistance, type GeoProjection } from "d3-geo";
import type { AirportRef, Leg, PathRow } from "../../shared/types.ts";
import { subsolar } from "../../shared/geo.ts";
import { AIRPORTS, COUNTRIES, LAND } from "./data.ts";

export const JET = new Path2D(
  "M0,-13 C1.6,-12 2,-9 2,-6 L2,-1 L12,5 L12,7 L2,3.5 L1.6,8 L5,11 L5,12.5 L0,11.3 L-5,12.5 L-5,11 L-1.6,8 L-2,3.5 L-12,7 L-12,5 L-2,-1 L-2,-6 C-2,-9 -1.6,-12 0,-13 Z M2.4,3.6 h1.9 v3.8 h-1.9 z M-4.3,3.6 h1.9 v3.8 h-1.9 z",
);

export interface Plane {
  lat: number;
  lon: number;
  trk: number | null;
  ghost?: boolean;
  radiusNm?: number;
  from?: { lat: number; lon: number };
}

export interface GlobeData {
  now: number;
  legs: Leg[];
  plane: Plane | null;
  /** airport Sam is parked at */
  parked: AirportRef | null;
  home: { lat: number; lon: number; name: string } | null;
  pins?: { lat: number; lon: number; label: string; color: string }[];
  /** known upcoming route, drawn dashed */
  planned?: { from: { lat: number; lon: number }; to: AirportRef } | null;
  answer?: AirportRef | null;
}

const LIGHTS = AIRPORTS.filter((r) => r[7] >= 2).map((r) => [r[6], r[5]] as [number, number]);

export function altColor(hundreds: number, a = 1): string {
  const f = Math.max(0, Math.min(1, hundreds / 450));
  // sky blue near the ground → warm amber at cruise
  const r = Math.round(127 + (255 - 127) * f), g = Math.round(196 + (181 - 196) * f), b = Math.round(255 + (71 - 255) * f);
  return `rgba(${r},${g},${b},${a})`;
}

function legCoords(l: Leg): [number, number][] {
  const c: [number, number][] = [];
  if (l.from) c.push([l.from.lon, l.from.lat]);
  for (const p of l.path) c.push([p[1], p[0]]);
  if (l.to && l.status === "landed") c.push([l.to.lon, l.to.lat]);
  return c;
}

export class Globe {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private proj: GeoProjection;
  private rot: [number, number] = [82, -25];
  private target: [number, number] | null = null;
  private zoom = 1;
  private dpr = 1;
  private data: GlobeData | null = null;
  private dirty = true;
  private raf = 0;
  private lastInteract = -1e9;
  private lastDraw = 0;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinch = 0;
  private downAt: { x: number; y: number; t: number } | null = null;
  follow = true;
  onTap: ((lat: number, lon: number) => void) | null = null;
  private ro: ResizeObserver;

  constructor(private host: HTMLElement, opts: { zoom?: number } = {}) {
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("role", "img");
    this.canvas.setAttribute("aria-label", "Globe showing where Sam's plane is");
    host.append(this.canvas);
    this.ctx = this.canvas.getContext("2d")!;
    this.proj = geoOrthographic().clipAngle(90).precision(0.4);
    this.zoom = opts.zoom ?? 1;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.bind();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.tick();
    };
    this.raf = requestAnimationFrame(loop);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.canvas.remove();
  }

  set(data: GlobeData) {
    this.data = data;
    this.dirty = true;
  }

  /** Ease the view toward a point (and zoom). */
  lookAt(lat: number, lon: number, zoom?: number) {
    this.target = [-lon, -Math.max(-70, Math.min(70, lat))];
    if (zoom) this.zoomTarget = zoom;
    this.dirty = true;
  }
  private zoomTarget: number | null = null;

  private resize() {
    const r = this.host.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round((r.height || r.width) * this.dpr);
    this.dirty = true;
  }

  private bind() {
    const c = this.canvas;
    c.addEventListener("pointerdown", (e) => {
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
      this.lastInteract = performance.now();
      this.target = null;
    });
    c.addEventListener("pointermove", (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const d0 = Math.hypot(a.x - b.x, a.y - b.y);
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const [a2, b2] = [...this.pointers.values()];
        const d1 = Math.hypot(a2.x - b2.x, a2.y - b2.y);
        if (this.pinch && d0) this.zoom = Math.max(0.9, Math.min(9, this.zoom * (d1 / d0)));
        this.pinch = d1;
      } else {
        const k = 0.35 / this.zoom;
        this.rot = [this.rot[0] + (e.clientX - p.x) * k, Math.max(-85, Math.min(85, this.rot[1] - (e.clientY - p.y) * k))];
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      this.lastInteract = performance.now();
      this.dirty = true;
    });
    const up = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinch = 0;
      const d = this.downAt;
      if (d && this.onTap && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6 && performance.now() - d.t < 400) {
        const r = c.getBoundingClientRect();
        const ll = this.proj.invert?.([e.clientX - r.left, e.clientY - r.top]);
        if (ll && Number.isFinite(ll[0])) this.onTap(ll[1], ll[0]);
      }
      this.downAt = null;
    };
    c.addEventListener("pointerup", up);
    c.addEventListener("pointercancel", up);
    c.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.zoom = Math.max(0.9, Math.min(9, this.zoom * Math.exp(-e.deltaY * 0.0015)));
      this.lastInteract = performance.now();
      this.zoomTarget = null;
      this.dirty = true;
    }, { passive: false });
  }

  private tick() {
    const now = performance.now();
    const idle = now - this.lastInteract > 6000 && this.pointers.size === 0;
    if (idle && this.follow && this.target) {
      const dl = ((this.target[0] - this.rot[0] + 540) % 360) - 180;
      const dp = this.target[1] - this.rot[1];
      if (Math.abs(dl) > 0.05 || Math.abs(dp) > 0.05) {
        this.rot = [this.rot[0] + dl * 0.06, this.rot[1] + dp * 0.06];
        this.dirty = true;
      }
    }
    if (idle && this.zoomTarget && Math.abs(this.zoomTarget - this.zoom) > 0.005) {
      this.zoom += (this.zoomTarget - this.zoom) * 0.06;
      this.dirty = true;
    }
    // redraw on change, and ~16 fps while the parked-airport ring pulses
    if (this.dirty || (this.data?.parked && now - this.lastDraw > 60)) {
      this.dirty = false;
      this.lastDraw = now;
      this.draw();
    }
  }

  /** Force a redraw (e.g. the plane moved). */
  poke() {
    this.dirty = true;
  }

  private draw() {
    const { ctx, dpr } = this;
    const W = this.canvas.width / dpr, H = this.canvas.height / dpr;
    const R = (Math.min(W, H) / 2) * 0.86 * this.zoom;
    this.proj.translate([W / 2, H / 2]).scale(R).rotate([this.rot[0], this.rot[1], 0]);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const path = geoPath(this.proj, ctx);
    const d = this.data;
    const now = d?.now ?? Date.now();

    // atmosphere glow + ocean
    const cx = W / 2, cy = H / 2;
    const glow = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 1.12);
    glow.addColorStop(0, "rgba(127,196,255,0.18)");
    glow.addColorStop(1, "rgba(127,196,255,0)");
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(cx, cy, R * 1.12, 0, Math.PI * 2); ctx.fill();
    const sea = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.1, cx, cy, R);
    sea.addColorStop(0, "#1b3264");
    sea.addColorStop(1, "#0b1631");
    ctx.fillStyle = sea;
    ctx.beginPath(); path({ type: "Sphere" }); ctx.fill();

    ctx.strokeStyle = "rgba(127,196,255,0.07)";
    ctx.lineWidth = 0.6;
    ctx.beginPath(); path(geoGraticule10()); ctx.stroke();

    ctx.fillStyle = "#24365d";
    ctx.beginPath(); path(LAND); ctx.fill();
    ctx.strokeStyle = "rgba(10,17,34,0.55)";
    ctx.lineWidth = 0.6;
    ctx.beginPath(); path(COUNTRIES); ctx.stroke();

    // night side with a soft terminator
    const [sLat, sLon] = subsolar(now);
    const anti: [number, number] = [sLon + 180, -sLat];
    for (const [rad, a] of [[96, 0.12], [92, 0.14], [88, 0.16], [84, 0.12]] as [number, number][]) {
      ctx.fillStyle = `rgba(2,5,14,${a})`;
      ctx.beginPath(); path(geoCircle().center(anti).radius(rad)()); ctx.fill();
    }
    // city lights on the night side
    ctx.fillStyle = "rgba(255,200,110,0.55)";
    const center: [number, number] = [-this.rot[0], -this.rot[1]];
    for (const ll of LIGHTS) {
      if (geoDistance(ll, center) > 1.55) continue;
      if (geoDistance(ll, [sLon, sLat]) < 1.66) continue;
      const p = this.proj(ll);
      if (p) ctx.fillRect(p[0] - 0.6, p[1] - 0.6, 1.2, 1.2);
    }

    ctx.strokeStyle = "rgba(127,196,255,0.25)";
    ctx.lineWidth = 1;
    ctx.beginPath(); path({ type: "Sphere" }); ctx.stroke();

    if (!d) return;

    // flown legs
    const visited = new Map<string, AirportRef>();
    for (const l of d.legs) {
      if (l.from) visited.set(l.from.icao, l.from);
      if (l.to && l.status === "landed") visited.set(l.to.icao, l.to);
      const coords = legCoords(l);
      if (coords.length < 2) continue;
      const live = l.status === "enroute";
      if (!live) {
        ctx.strokeStyle = "rgba(244,234,213,0.42)";
        ctx.lineWidth = 1.3;
        ctx.beginPath(); path({ type: "LineString", coordinates: coords }); ctx.stroke();
      } else {
        this.drawAltTrail(path, l.path, l.from);
      }
    }
    ctx.setLineDash([]);

    // derby pins + answer
    for (const pin of d.pins ?? []) this.marker(pin.lon, pin.lat, pin.color, 4, pin.label);
    if (d.answer) this.ring(d.answer.lon, d.answer.lat, "#43d69a", 9, 2);
    if (d.planned) {
      const { from, to } = d.planned;
      ctx.strokeStyle = "rgba(67,214,154,0.85)";
      ctx.lineWidth = 1.8;
      ctx.setLineDash([6, 6]);
      ctx.beginPath(); path({ type: "LineString", coordinates: [[from.lon, from.lat], [to.lon, to.lat]] }); ctx.stroke();
      ctx.setLineDash([]);
      this.ring(to.lon, to.lat, "#43d69a", 6, 2);
      this.marker(to.lon, to.lat, "#43d69a", 2.5, to.city || to.icao);
    }

    for (const a of visited.values()) this.marker(a.lon, a.lat, "#f4ead5", 2.6, this.zoom > 2.2 ? (a.city || a.icao) : "");
    if (d.home) this.home(d.home.lon, d.home.lat);
    if (d.parked) {
      const pulse = 7 + 3 * Math.sin(performance.now() / 380);
      this.ring(d.parked.lon, d.parked.lat, "rgba(255,181,71,0.9)", pulse, 2);
      this.marker(d.parked.lon, d.parked.lat, "#ffb547", 4, "");
    }

    const pl = d.plane;
    if (pl) {
      if (pl.ghost && pl.radiusNm) {
        ctx.fillStyle = "rgba(255,181,71,0.10)";
        ctx.strokeStyle = "rgba(255,181,71,0.6)";
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); path(geoCircle().center([pl.lon, pl.lat]).radius(pl.radiusNm / 60)()); ctx.fill(); ctx.stroke();
        if (pl.from) {
          ctx.beginPath(); path({ type: "LineString", coordinates: [[pl.from.lon, pl.from.lat], [pl.lon, pl.lat]] }); ctx.stroke();
        }
        ctx.setLineDash([]);
      }
      this.plane(pl);
    }
  }

  private drawAltTrail(path: ReturnType<typeof geoPath>, rows: PathRow[], from: AirportRef | null) {
    const ctx = this.ctx;
    const pts: [number, number, number][] = [];
    if (from) pts.push([from.lon, from.lat, 0]);
    for (const r of rows) pts.push([r[1], r[0], r[2]]);
    ctx.lineCap = "round";
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        ctx.strokeStyle = altColor(b[2], pass ? 1 : 0.22);
        ctx.lineWidth = pass ? 2.4 : 8;
        ctx.beginPath(); path({ type: "LineString", coordinates: [[a[0], a[1]], [b[0], b[1]]] }); ctx.stroke();
      }
    }
  }

  private visible(lon: number, lat: number): [number, number] | null {
    if (geoDistance([lon, lat], [-this.rot[0], -this.rot[1]]) > Math.PI / 2) return null;
    return this.proj([lon, lat]) as [number, number] | null;
  }

  private marker(lon: number, lat: number, color: string, r: number, label: string) {
    const p = this.visible(lon, lat);
    if (!p) return;
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); ctx.fill();
    if (label) {
      ctx.font = "600 10px 'JetBrains Mono', monospace";
      ctx.fillStyle = "rgba(244,234,213,0.85)";
      ctx.fillText(label.toUpperCase(), p[0] + r + 4, p[1] + 3);
    }
  }

  private ring(lon: number, lat: number, color: string, r: number, w: number) {
    const p = this.visible(lon, lat);
    if (!p) return;
    const ctx = this.ctx;
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); ctx.stroke();
  }

  private home(lon: number, lat: number) {
    const p = this.visible(lon, lat);
    if (!p) return;
    const ctx = this.ctx;
    ctx.fillStyle = "#43d69a";
    ctx.beginPath();
    ctx.moveTo(p[0], p[1] - 6); ctx.lineTo(p[0] + 5, p[1] - 1); ctx.lineTo(p[0] + 3.5, p[1] - 1); ctx.lineTo(p[0] + 3.5, p[1] + 4);
    ctx.lineTo(p[0] - 3.5, p[1] + 4); ctx.lineTo(p[0] - 3.5, p[1] - 1); ctx.lineTo(p[0] - 5, p[1] - 1); ctx.closePath(); ctx.fill();
    ctx.font = "700 9.5px 'JetBrains Mono', monospace";
    ctx.fillText("HOME", p[0] + 8, p[1] + 3);
  }

  private plane(pl: Plane) {
    const p = this.visible(pl.lon, pl.lat);
    if (!p) return;
    const ctx = this.ctx;
    let ang = 0;
    if (pl.trk !== null) {
      const t = (pl.trk * Math.PI) / 180;
      const ahead = this.proj([pl.lon + Math.sin(t) * 0.5 / Math.max(0.2, Math.cos((pl.lat * Math.PI) / 180)), pl.lat + Math.cos(t) * 0.5]);
      if (ahead) ang = Math.atan2(ahead[0] - p[0], -(ahead[1] - p[1]));
    }
    ctx.save();
    ctx.translate(p[0], p[1]);
    ctx.rotate(ang);
    const s = 1.25 + Math.min(1, (this.zoom - 1) * 0.15);
    ctx.scale(s, s);
    ctx.shadowColor = pl.ghost ? "rgba(255,181,71,0.5)" : "rgba(255,181,71,0.95)";
    ctx.shadowBlur = 14;
    ctx.fillStyle = pl.ghost ? "rgba(255,181,71,0.55)" : "#ffe2ad";
    ctx.fill(JET);
    ctx.shadowBlur = 0;
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = "rgba(10,17,34,0.8)";
    ctx.stroke(JET);
    ctx.restore();
  }
}
