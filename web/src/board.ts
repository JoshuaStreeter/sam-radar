
const CHARS = " ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:.-/'+&°?";

export type Tone = "" | "hl" | "go" | "stop";

/** One row of Solari-style flaps that ripple into new text. */
export class FlapRow {
  readonly el: HTMLDivElement;
  private cells: HTMLSpanElement[] = [];
  private target = "";
  private timers: number[] = [];

  constructor(private width: number) {
    this.el = document.createElement("div");
    this.el.className = "flaps";
    this.el.setAttribute("aria-live", "polite");
    this.build();
  }

  private build() {
    this.el.replaceChildren();
    this.cells = [];
    for (let i = 0; i < this.width; i++) {
      const s = document.createElement("span");
      s.className = "flap";
      s.textContent = " ";
      this.el.append(s);
      this.cells.push(s);
    }
  }

  resize(width: number) {
    if (width === this.width) return;
    this.width = width;
    this.build();
    const t = this.target;
    this.target = "";
    this.set(t, "", true);
  }

  set(text: string, tone: Tone = "", instant = false) {
    const t = fit(text, this.width);
    this.el.setAttribute("aria-label", text);
    this.cells.forEach((c) => (c.className = "flap" + (tone ? " " + tone : "")));
    if (t === this.target) return;
    this.target = t;
    this.timers.forEach(clearTimeout);
    this.timers = [];
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    [...t].forEach((ch, i) => {
      const cell = this.cells[i];
      if (!cell || cell.textContent === ch) return;
      if (instant || reduced) { cell.textContent = ch; return; }
      const from = Math.max(0, CHARS.indexOf(cell.textContent ?? " "));
      const to = Math.max(0, CHARS.indexOf(ch));
      const steps = Math.min(8, ((to - from + CHARS.length) % CHARS.length) || CHARS.length);
      for (let k = 1; k <= steps; k++) {
        this.timers.push(window.setTimeout(() => {
          cell.textContent = k === steps ? ch : CHARS[(from + k) % CHARS.length];
          cell.classList.remove("flip");
          void cell.offsetWidth;
          cell.classList.add("flip");
        }, i * 28 + k * 55));
      }
    });
  }
}

export function fit(text: string, width: number): string {
  const up = text.toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Z0-9 :.\-/'+&°?]/g, " ");
  const s = up.length > width ? up.slice(0, width - 1).trimEnd() + "." : up;
  return s.padEnd(width, " ");
}
