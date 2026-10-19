import { h, toast } from "./ui.ts";
import { airport } from "./data.ts";
import { flag } from "../../shared/text.ts";
import type { Snapshot } from "../../shared/types.ts";

/** Sam's answers, stored at prefs/sam. */
export interface Prefs { loves: string[]; food: string; getAround: string[]; budget: string; avoid: string; more: string; updatedAt: number }

export interface GuideItem {
  name: string; why: string; where?: string; time?: string; tip?: string; url?: string;
  /** 🐾 dogs welcome / 💎 locals' secret */
  dog?: boolean; gem?: boolean;
  price?: "$" | "$$" | "$$$";
}

/** A layover guide for one airport, written by the research task at guides/{ICAO}. */
export interface Guide {
  icao: string; city: string; createdAt: number; source: "research" | "quick";
  /** e.g. "The Valley Isle" */
  tagline?: string;
  /** one emoji that says the place */
  emoji?: string;
  /** state / province / country, as a person would say it */
  region?: string;
  intro: string;
  knownFor?: { dish?: string; drink?: string; bird?: string; flower?: string; motto?: string; nickname?: string; fact?: string };
  /** the locals-only list */
  gems?: GuideItem[];
  sections: { title: string; items: GuideItem[] }[];
}

const LOVES = ["Hidden local gems", "Dog-friendly spots", "Beach & pool", "Spa & massage", "Hiking & outdoors", "Great restaurants", "Coffee shops", "Brunch", "Shopping", "Museums & art", "Cocktail bars", "Live music", "Workouts & yoga", "Scenic drives", "Wine & breweries", "Local markets", "Sightseeing", "Just resting"];
const GET_AROUND = ["Walking", "Uber / taxi", "Rental car", "Hotel shuttle only"];
const BUDGET = ["Keep it cheap", "Somewhere in the middle", "Treat myself"];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

const mapsLink = (q: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
/** A stable hue per city so each guide's hero has its own color without shipping any images. */
const hueOf = (s: string) => { let x = 7; for (const c of s) x = (x * 31 + c.charCodeAt(0)) % 360; return x; };

export class GuideView {
  readonly el: HTMLElement;
  private body = h("div", { class: "stack" });
  private prefs: Prefs | null | undefined = undefined; // undefined = still loading
  private guides: Guide[] = [];
  private editing = false;
  private openIcao: string | null = null;
  private last: Snapshot | null = null;

  constructor(private db: Db) {
    this.el = h("div", {},
      h("header", { class: "view-head" },
        h("h1", { class: "h1" }, "Layover Guide"),
        h("p", {}, "Things to do wherever the jet lands next, picked for you. Only you can see this page."),
      ),
      this.body,
    );
    // the store is re-read every 20–30 s; redraw only on a real change, or a half-filled form gets wiped
    let seenPrefs = "", seenGuides = "";
    db.doc("prefs/sam").onSnapshot(
      (d: { exists: boolean; data(): Prefs }) => {
        const p = d.exists ? d.data() : null, k = JSON.stringify(p);
        if (k === seenPrefs && this.prefs !== undefined) return;
        seenPrefs = k; this.prefs = p; this.render();
      },
      () => { if (this.prefs === undefined) { this.prefs = null; this.render(); } },
    );
    db.collection("guides").orderBy("createdAt", "desc").limit(20).onSnapshot(
      (snap: { docs: { data(): Guide }[] }) => {
        const g = snap.docs.map((d) => d.data()).filter((g) => g && Array.isArray(g.sections)), k = JSON.stringify(g);
        if (k === seenGuides) return;
        seenGuides = k; this.guides = g;
        if (this.prefs && !this.editing) this.render(); // never redraw over the questions
      },
      () => {},
    );
  }

  update(s: Snapshot) {
    const first = !this.last;
    this.last = s;
    if (first) this.render();
  }

  private render() {
    if (this.prefs === undefined) { this.body.replaceChildren(h("div", { class: "empty" }, "Loading…")); return; }
    if (!this.prefs || this.editing) { this.body.replaceChildren(this.questions(this.prefs)); return; }
    // the newest guide starts open; the next stop, if it has a guide, wins
    const next = this.last?.settings.scheduled?.icao;
    const open = this.openIcao ?? (next && this.guides.some((g) => g.icao === next) ? next : this.guides[0]?.icao) ?? null;
    this.body.replaceChildren(
      h("div", { class: "row" },
        h("button", { class: "btn ghost small", onclick: () => { this.editing = true; this.render(); window.scrollTo({ top: 0 }); } }, "Update my preferences"),
      ),
      ...(this.guides.length ? this.guides.map((g) => this.guideCard(g, g.icao === open)) : [h("div", { class: "empty" }, "Your first guide is on its way. Claude researches each new stop on its own and puts it here.")]),
    );
  }

  /** The questions, then a big blank space. Shown until she saves once, and again from "Update my preferences". */
  private questions(p: Prefs | null): HTMLElement {
    const chips = (opts: string[], picked: string[], multi: boolean) => {
      const row = h("div", { class: "row" }, opts.map((o) => h("button", {
        type: "button", class: "chip", "aria-pressed": String(picked.includes(o)),
        onclick: (e: Event) => {
          const b = e.currentTarget as HTMLElement;
          const on = b.getAttribute("aria-pressed") !== "true";
          if (!multi) row.querySelectorAll(".chip").forEach((c) => c.setAttribute("aria-pressed", "false"));
          b.setAttribute("aria-pressed", String(on));
        },
      }, o)));
      return row;
    };
    const picked = (row: HTMLElement) => [...row.querySelectorAll(".chip[aria-pressed=true]")].map((c) => c.textContent ?? "");
    const loves = chips(LOVES, p?.loves ?? [], true);
    const around = chips(GET_AROUND, p?.getAround ?? [], true);
    const budget = chips(BUDGET, p?.budget ? [p.budget] : [], false);
    const food = h("input", { class: "input", id: "pref-food", maxlength: 200, placeholder: "e.g. sushi, tacos, anything with a view", value: p?.food ?? "" });
    const avoid = h("input", { class: "input", id: "pref-avoid", maxlength: 200, placeholder: "e.g. crowds, long hikes, seafood", value: p?.avoid ?? "" });
    const more = h("textarea", { class: "input big", id: "pref-more", maxlength: 4000, rows: 10, placeholder: "Anything else about you — the more you tell Claude, the better the picks." });
    more.value = p?.more ?? "";
    const q = (n: number, text: string, ...kids: (HTMLElement | null)[]) => h("div", { class: "stack", style: "gap:8px" }, h("div", { class: "label" }, `${n}. ${text}`), ...kids);
    return h("section", { class: "card stack" },
      h("h2", { class: "h2" }, p ? "Update your preferences" : "First, tell Claude what you like"),
      q(1, "What do you love doing on a layover?", loves),
      q(2, "Food you're always up for", food),
      q(3, "How do you like to get around?", around),
      q(4, "Budget vibe", budget),
      q(5, "Anything you'd rather skip?", avoid),
      h("div", { class: "stack", style: "gap:8px" }, h("label", { class: "label", for: "pref-more" }, "Tell Claude about you"), more),
      h("div", { class: "row" },
        h("button", { class: "btn", onclick: async () => {
          const next: Prefs = { loves: picked(loves), food: food.value.trim(), getAround: picked(around), budget: picked(budget)[0] ?? "", avoid: avoid.value.trim(), more: more.value.trim(), updatedAt: Date.now() };
          if (!next.loves.length && !next.more) { toast("Pick a few things you love, or tell Claude about you."); return; }
          try { await this.db.doc("prefs/sam").set(next); this.editing = false; toast("Saved. Your guides will follow these."); this.render(); window.scrollTo({ top: 0 }); }
          catch { toast("Couldn't save — try again in a minute."); }
        } }, p ? "Save changes" : "Save my preferences"),
        p ? h("button", { class: "btn ghost", onclick: () => { this.editing = false; this.render(); } }, "Cancel") : null,
      ),
    );
  }

  /** One city, laid out like its own little visitors' page: hero, "known for", hidden gems, then the sections. */
  private guideCard(g: Guide, open: boolean): HTMLElement {
    const a = airport(g.icao);
    const date = new Date(g.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const region = g.region || (a ? a.cc : "");
    const d = h("details", { class: "guide", open, style: `--hue:${hueOf(g.city)}` });
    d.addEventListener("toggle", () => { if (d.open) this.openIcao = g.icao; });
    const item = (it: GuideItem) => h("article", { class: "gi" },
      h("div", { class: "gi-head" },
        h("a", { class: "gi-name", href: it.url && /^https:\/\//.test(it.url) ? it.url : mapsLink(`${it.name} ${g.city}`), target: "_blank", rel: "noopener" }, it.name),
        it.price ? h("span", { class: "gi-price" }, it.price) : null,
      ),
      h("p", { class: "gi-why" }, it.why),
      h("div", { class: "gi-tags" },
        it.where ? h("span", { class: "tagx" }, "📍 ", it.where) : null,
        it.time ? h("span", { class: "tagx" }, "⏱ ", it.time) : null,
        it.dog ? h("span", { class: "tagx dog" }, "🐾 dogs welcome") : null,
        it.gem ? h("span", { class: "tagx gem" }, "💎 local secret") : null,
      ),
      it.tip ? h("p", { class: "gi-tip" }, "💡 ", it.tip) : null,
    );
    const kf = g.knownFor ?? {};
    const facts: [string, string | undefined][] = [["Signature dish", kf.dish], ["Local drink", kf.drink], ["Nickname", kf.nickname], ["State bird", kf.bird], ["State flower", kf.flower], ["Motto", kf.motto], ["Did you know", kf.fact]];
    const known = facts.filter(([, v]) => v);
    const gems = (g.gems ?? []).concat(g.sections.flatMap((s) => s.items.filter((i) => i.gem && !(g.gems ?? []).includes(i))));
    const seen = new Set(gems.map((i) => i.name));
    d.append(
      h("summary", { class: "guide-sum" },
        h("span", { class: "guide-emoji" }, g.emoji || flag(a?.cc)),
        h("span", { class: "guide-title" }, h("span", { class: "guide-city" }, g.city), h("span", { class: "guide-sub" }, [g.tagline, region].filter(Boolean).join(" · "))),
        h("span", { class: "note guide-date" }, date),
      ),
      h("div", { class: "guide-page" },
        h("div", { class: "hero" },
          h("div", { class: "hero-kicker" }, `${flag(a?.cc)} ${region}`.trim()),
          h("div", { class: "hero-city" }, g.city),
          g.tagline ? h("div", { class: "hero-tag" }, g.tagline) : null,
          g.intro ? h("p", { class: "hero-intro" }, g.intro) : null,
        ),
        known.length ? h("div", { class: "known" }, known.map(([k, v]) => h("div", { class: k === "Did you know" ? "known-tile wide" : "known-tile" }, h("div", { class: "known-k" }, k), h("div", { class: "known-v" }, v!)))) : null,
        gems.length ? h("section", { class: "gsec gems" }, h("h3", { class: "gsec-h" }, "💎 Hidden gems"), h("div", { class: "gi-grid" }, gems.map(item))) : null,
        ...g.sections.map((s) => {
          const items = s.items.filter((i) => !seen.has(i.name));
          return items.length ? h("section", { class: "gsec" }, h("h3", { class: "gsec-h" }, s.title), h("div", { class: "gi-grid" }, items.map(item))) : null;
        }),
        h("p", { class: "note guide-foot" }, `Researched ${date} from current sources. Hours change — tap a name to check before you go.`),
      ),
    );
    return d;
  }
}
