import type { Leg } from "../../shared/types.ts";
import { distNm } from "../../shared/geo.ts";

/** One sample of the flight profile. alt in ft, gs in kt (average over the segment before it), t in ms. */
export interface Sample { t: number; alt: number; gs: number | null }

/** Altitude + derived ground speed along a leg, optionally ending at a live fix. */
export function profileOf(leg: Leg, live?: { t: number; alt: number; gs: number | null }): Sample[] {
  const out: Sample[] = [];
  const rows = leg.path;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const t = leg.offAt + r[3] * 60_000;
    let gs: number | null = null;
    if (i > 0) {
      // the stored path is simplified, so long straight stretches are one averaged segment
      const p = rows[i - 1];
      const dtMin = r[3] - p[3];
      if (dtMin > 0) gs = Math.round(distNm(p[0], p[1], r[0], r[1]) / (dtMin / 60));
    }
    out.push({ t, alt: r[2] * 100, gs: gs !== null && gs < 700 ? gs : null });
  }
  if (live && (!out.length || live.t > out[out.length - 1].t)) out.push({ t: live.t, alt: live.alt, gs: live.gs });
  return out;
}

const NS = "http://www.w3.org/2000/svg";
const el = (tag: string, attrs: Record<string, string | number>) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

function niceMax(v: number, step: number): number {
  return Math.max(step, Math.ceil(v / step) * step);
}

/**
 * FlightAware-style profile: altitude and ground speed as two stacked charts (one scale each) sharing
 * a time axis and a crosshair.
 */
export class ProfileChart {
  readonly el: HTMLDivElement;
  private svg: SVGSVGElement;
  private tip: HTMLDivElement;
  private data: Sample[] = [];
  private hoverT: number | null = null;
  private w = 600;

  constructor() {
    this.el = document.createElement("div");
    this.el.style.cssText = "position:relative";
    this.svg = el("svg", { role: "img", "aria-label": "Altitude and ground speed over the flight" }) as SVGSVGElement;
    this.svg.style.cssText = "display:block;width:100%;touch-action:pan-y";
    this.tip = document.createElement("div");
    this.tip.style.cssText = "position:absolute;top:0;pointer-events:none;background:var(--ink);border:1px solid var(--line-2);border-radius:8px;padding:6px 9px;font:600 12px/1.35 var(--mono);color:var(--cream);white-space:nowrap;display:none;z-index:2";
    this.el.append(this.svg, this.tip);
    new ResizeObserver(() => { this.w = this.el.clientWidth || 600; this.render(); }).observe(this.el);
    const move = (e: PointerEvent) => {
      const r = this.svg.getBoundingClientRect();
      const [t0, t1] = this.range();
      const x = e.clientX - r.left;
      this.hoverT = t0 + ((x - this.padL) / (this.w - this.padL - this.padR)) * (t1 - t0);
      this.render();
    };
    this.svg.addEventListener("pointermove", move);
    this.svg.addEventListener("pointerdown", move);
    this.svg.addEventListener("pointerleave", () => { this.hoverT = null; this.render(); });
  }

  private padL = 52;
  private padR = 12;

  set(samples: Sample[]) {
    this.data = samples;
    this.render();
  }

  private range(): [number, number] {
    const d = this.data;
    return d.length ? [d[0].t, Math.max(d[d.length - 1].t, d[0].t + 60_000)] : [0, 1];
  }

  private render() {
    const svg = this.svg, d = this.data, w = this.w;
    svg.replaceChildren();
    if (d.length < 2) { this.tip.style.display = "none"; return; }
    const chartH = 108, gapY = 34, top = 18;
    const H = top + chartH * 2 + gapY + 26;
    svg.setAttribute("viewBox", `0 0 ${w} ${H}`);
    svg.style.height = `${H}px`;
    const [t0, t1] = this.range();
    const x = (t: number) => this.padL + ((t - t0) / (t1 - t0)) * (w - this.padL - this.padR);
    const defs = el("defs", {});
    const grad = el("linearGradient", { id: "altfill", x1: 0, y1: 0, x2: 0, y2: 1 });
    grad.append(el("stop", { offset: "0%", "stop-color": "#ffb547", "stop-opacity": 0.45 }), el("stop", { offset: "100%", "stop-color": "#ffb547", "stop-opacity": 0.03 }));
    defs.append(grad);
    svg.append(defs);

    const panels = [
      { key: "alt" as const, y0: top, max: niceMax(Math.max(...d.map((s) => s.alt)), 10000), step: 10000, fmt: (v: number) => (v ? `${v / 1000}k` : "0"), title: "Altitude (ft)", color: "#ffb547", area: true },
      { key: "gs" as const, y0: top + chartH + gapY, max: niceMax(Math.max(100, ...d.map((s) => s.gs ?? 0)), 100), step: 100, fmt: (v: number) => String(v), title: "Ground speed (kt)", color: "#7fc4ff", area: false },
    ];

    for (const p of panels) {
      const y = (v: number) => p.y0 + chartH - (v / p.max) * chartH;
      const title = el("text", { x: this.padL, y: p.y0 - 6, fill: "var(--mute)", "font-size": 11, "font-family": "var(--mono)", "font-weight": 600, "letter-spacing": "0.08em" });
      title.textContent = p.title.toUpperCase();
      svg.append(title);
      const stepPx = (p.step / p.max) * chartH;
      const every = stepPx < 22 ? Math.ceil(22 / stepPx) : 1;
      for (let v = 0, k = 0; v <= p.max; v += p.step, k++) {
        if (k % every) continue;
        svg.append(el("line", { x1: this.padL, x2: w - this.padR, y1: y(v), y2: y(v), stroke: "#243354", "stroke-width": 1 }));
        const lbl = el("text", { x: this.padL - 8, y: y(v) + 4, "text-anchor": "end", fill: "var(--mute)", "font-size": 11, "font-family": "var(--mono)" });
        lbl.textContent = p.fmt(v);
        svg.append(lbl);
      }
      let seg: string[] = [];
      const segs: string[][] = [];
      d.forEach((s, i) => {
        const v = p.key === "alt" ? s.alt : s.gs;
        if (v === null) { if (seg.length) segs.push(seg); seg = []; }
        if (v !== null) seg.push(`${x(s.t).toFixed(1)},${y(v).toFixed(1)}`);
        if (i === d.length - 1 && seg.length) segs.push(seg);
      });
      for (const sg of segs) {
        if (p.area && sg.length > 1) {
          const first = sg[0].split(",")[0], last = sg[sg.length - 1].split(",")[0];
          svg.append(el("path", { d: `M${first},${y(0)} L${sg.join(" L")} L${last},${y(0)} Z`, fill: "url(#altfill)" }));
        }
        svg.append(el("path", { d: `M${sg.join(" L")}`, fill: "none", stroke: p.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
      }
      // live endpoint
      const lastS = d[d.length - 1];
      const lv = p.key === "alt" ? lastS.alt : lastS.gs;
      if (lv !== null) svg.append(el("circle", { cx: x(lastS.t), cy: y(lv), r: 4, fill: p.color, stroke: "var(--deck)", "stroke-width": 2 }));
    }
    // time axis: hour marks on the viewer's clock
    const axisY = top + chartH * 2 + gapY + 16;
    const hourMs = 3_600_000;
    const spanH = (t1 - t0) / hourMs;
    const plotW = w - this.padL - this.padR;
    const stepH = [0.5, 1, 2, 3, 4, 6].find((k) => (plotW / spanH) * k >= 56) ?? 6;
    for (let t = Math.ceil(t0 / (stepH * hourMs)) * stepH * hourMs; t <= t1; t += stepH * hourMs) {
      const lbl = el("text", { x: x(t), y: axisY, "text-anchor": "middle", fill: "var(--mute)", "font-size": 11, "font-family": "var(--mono)" });
      lbl.textContent = new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(":00", "").replace(" ", "").toLowerCase();
      svg.append(lbl);
    }

    // crosshair
    if (this.hoverT === null || this.hoverT < t0 || this.hoverT > t1) { this.tip.style.display = "none"; return; }
    let best = d[0];
    for (const s of d) if (Math.abs(s.t - this.hoverT) < Math.abs(best.t - this.hoverT)) best = s;
    const hx = x(best.t);
    svg.append(el("line", { x1: hx, x2: hx, y1: top, y2: top + chartH * 2 + gapY, stroke: "var(--cream)", "stroke-width": 1, "stroke-dasharray": "3 3", opacity: 0.6 }));
    for (const p of panels) {
      const v = p.key === "alt" ? best.alt : best.gs;
      if (v !== null) svg.append(el("circle", { cx: hx, cy: p.y0 + chartH - (v / p.max) * chartH, r: 5, fill: p.color, stroke: "var(--deck)", "stroke-width": 2 }));
    }
    const time = new Date(best.t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    this.tip.textContent = `${time} · ${best.alt ? `FL${Math.round(best.alt / 100)}` : "ground"} · ${best.gs !== null ? `${best.gs} kt` : "— kt"}`;
    this.tip.style.display = "block";
    const tw = this.tip.offsetWidth;
    this.tip.style.left = `${Math.max(0, Math.min(w - tw, hx - tw / 2))}px`;
    this.tip.style.top = `${top + chartH + 4}px`;
  }
}
