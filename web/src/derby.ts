import type { AirportRef, Round } from "../../shared/types.ts";
import { leaderboard, scoreRound, KM_PER_NM } from "../../shared/derby.ts";
import { openRound } from "../../shared/legs.ts";
import { distNm } from "../../shared/geo.ts";
import { flag, duration } from "../../shared/text.ts";
import { airport, nearest, searchAirports } from "./data.ts";
import { Globe } from "./globe.ts";
import { h, nf, toast } from "./ui.ts";
import { store, type Backend } from "./backend.ts";
import { type Live, nowOf, scheduledNext } from "./model.ts";
import { BackBetCard } from "./backbet.ts";

const COLORS = ["#ff8a3d", "#7fc4ff", "#43d69a", "#ff5b4f", "#c9a0ff", "#ffd36b", "#5ce1e6", "#ff9ecb"];
const place = (a: AirportRef | null) => (a ? `${a.city || a.name} (${a.iata || a.icao})` : "—");

export class DerbyView {
  readonly el: HTMLElement;
  private globe: Globe;
  private name: HTMLInputElement;
  private q: HTMLInputElement;
  private list = h("ul", { hidden: true, role: "listbox" });
  private chosen: AirportRef | null = null;
  private chosenEl = h("div", { class: "note" });
  private submit: HTMLButtonElement;
  private roundHead = h("div", { class: "stack" });
  private picksEl = h("div");
  private results = h("div", { class: "stack" });
  private formCard: HTMLElement;
  private live: Live | null = null;
  private round: Round | null = null;

  private back: BackBetCard;

  constructor(private backend: Backend) {
    this.back = new BackBetCard(backend);
    this.name = h("input", { class: "input", id: "derby-name", maxlength: 24, placeholder: "Your name", autocomplete: "nickname", value: store.get("sr-me") ?? "" });
    this.q = h("input", { class: "input", id: "derby-airport", placeholder: "City, airport, or code — e.g. Nice, TEB, Aspen", autocomplete: "off", role: "combobox", "aria-expanded": "false" });
    this.q.addEventListener("input", () => this.suggest());
    this.q.addEventListener("keydown", (e) => { if (e.key === "Escape") this.list.hidden = true; });
    this.submit = h("button", { class: "btn", onclick: () => this.place() }, "Lock it in");
    const mapWrap = h("div", { class: "globe-wrap mini-globe" });
    this.globe = new Globe(mapWrap, { zoom: 1.4 });
    this.globe.follow = true;
    this.globe.onTap = (lat, lon) => {
      const n = nearest(lat, lon, 250);
      if (n) this.choose(n.ap); else toast("No jet-friendly airport near there — try closer to land.");
    };
    this.formCard = h("section", { class: "card stack" },
      this.roundHead,
      h("div", { class: "field" }, h("label", { for: "derby-name" }, "Your name"), this.name),
      h("div", { class: "field suggest" }, h("label", { for: "derby-airport" }, "Where does she land next?"), this.q, this.list),
      this.chosenEl,
      h("div", { class: "row" }, this.submit, h("span", { class: "note" }, "Or tap the globe — we'll snap to the nearest jet-capable airport.")),
      mapWrap,
    );
    this.el = h("div", {},
      h("header", { class: "view-head" },
        h("h1", { class: "h1" }, "Destination Derby"),
        h("p", {}, "Guess where Sam lands next. Closest guess wins: 1,000 × e^(−km/800) points, +500 for the exact airport, +250 within 40 km. Bets close 30 minutes after wheels-up."),
      ),
      h("div", { class: "grid2" }, this.formCard, h("div", { class: "stack" }, h("section", { class: "card stack" }, h("div", { class: "label" }, "On the board"), this.picksEl), this.results)),
      h("div", { style: "height:14px" }),
      this.back.el,
    );
  }

  private suggest() {
    const hits = searchAirports(this.q.value);
    this.list.replaceChildren(...hits.map((a) => h("li", {}, h("button", { type: "button", onclick: () => this.choose(a) }, h("b", {}, `${flag(a.cc)} ${a.city || a.name}`), h("span", {}, `${a.name} · ${a.icao}${a.iata ? " / " + a.iata : ""}`)))));
    this.list.hidden = hits.length === 0;
    this.q.setAttribute("aria-expanded", String(!this.list.hidden));
  }

  private choose(a: AirportRef) {
    this.chosen = a;
    this.q.value = `${a.city || a.name} (${a.iata || a.icao})`;
    this.list.hidden = true;
    this.chosenEl.textContent = `Your pick: ${flag(a.cc)} ${a.name} · ${a.icao}`;
    if (this.live) this.update(this.live);
  }

  private async place() {
    const who = this.name.value.trim();
    if (!who) { this.name.focus(); toast("Add your name first."); return; }
    if (!this.chosen) { this.q.focus(); toast("Pick an airport from the list."); return; }
    if (!this.round) { toast("Betting is closed for this leg."); return; }
    store.set("sr-me", who);
    this.submit.disabled = true;
    try {
      await this.backend.send("pick", { round: this.round.id, who, icao: this.chosen.icao, insider: who.toLowerCase() === "sam" });
      toast(`Locked in: ${this.chosen.city || this.chosen.icao}. Good luck!`);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      this.submit.disabled = false;
    }
  }

  update(live: Live) {
    this.live = live;
    const s = live.snap;
    const now = nowOf(live);
    const round = openRound(s.rounds, now);
    this.round = round;
    const closed = !round;
    const writable = this.backend.canWrite && !!round;
    [this.name, this.q, this.submit].forEach((el) => ((el as HTMLInputElement).disabled = !writable));

    const sam = s.sam;
    let headline = "Bets are closed", sub = "She's in the air. Results the moment she lands.";
    if (sam?.phase === "CLASSIFIED" || s.stealth === "FULL") { headline = "Derby paused"; sub = "Sam's on a secret mission. Betting resumes when she's back on radar."; }
    else if (round && sam?.phase === "PARKED") { headline = "Betting is open"; sub = `Sam is parked in ${round.from ? round.from.city || round.from.name : "a secret location"}. Where to next?`; }
    const sched = scheduledNext(s);
    if (round && sched) sub += ` Word is she's scheduled for ${sched.ap.city || sched.ap.name} — bet on it, or bet on plans changing.`;
    else if (round && round.closesAt) { headline = "Last call!"; sub = `She's airborne — bets close in ${duration(round.closesAt - now)}.`; }
    else if (!round && !s.rounds.length) { headline = "No round yet"; sub = "A round opens as soon as Sam lands somewhere."; }
    if (!this.backend.canWrite) sub += " Picks are placed from the web version of Sam Radar.";
    this.roundHead.replaceChildren(h("div", { class: "label" }, closed ? "Round closed" : "Current round"), h("h2", { class: "h2" }, headline), h("div", { class: "muted" }, sub));

    const cur = round ?? s.rounds[s.rounds.length - 1] ?? null;
    const picks = cur ? s.picks.filter((p) => p.round === cur.id) : [];
    const pins = picks.map((p, i) => {
      const a = airport(p.icao);
      return a ? { lat: a.lat, lon: a.lon, label: p.who.split(" ")[0], color: p.insider ? "#ffffff" : COLORS[i % COLORS.length] } : null;
    }).filter((x): x is NonNullable<typeof x> => !!x);
    if (this.chosen) pins.push({ lat: this.chosen.lat, lon: this.chosen.lon, label: "you", color: "#ffb547" });
    const from = cur?.from ?? null;
    this.globe.set({ now, legs: [], plane: null, parked: from, home: null, pins, answer: cur?.answer ?? null });
    if (from) this.globe.lookAt(from.lat, from.lon);

    this.picksEl.replaceChildren(
      picks.length
        ? h("table", { class: "table" }, h("thead", {}, h("tr", {}, h("th", {}, "Who"), h("th", {}, "Pick"), h("th", { class: "r" }, "From her"))),
            h("tbody", {}, picks.map((p) => {
              const a = airport(p.icao);
              const km = a && from ? distNm(from.lat, from.lon, a.lat, a.lon) * KM_PER_NM : null;
              return h("tr", {}, h("td", {}, p.who, p.insider ? h("span", { class: "tag" }, "Insider trading") : null), h("td", {}, a ? `${flag(a.cc)} ${place(a)}` : p.icao), h("td", { class: "r" }, km !== null ? `${nf(km)} km` : "—"));
            })))
        : h("div", { class: "empty" }, round ? "No bets yet. Be the first — bragging rights await." : "No bets on this round."),
    );

    const lookup = (i: string) => airport(i);
    const answered = s.rounds.filter((r) => r.answer);
    const last = answered[answered.length - 1];
    const blocks: HTMLElement[] = [];
    if (last) {
      const sc = scoreRound(last, s.picks, lookup);
      const ranked = sc.filter((x) => !x.pick.insider);
      const win = ranked[0];
      blocks.push(h("section", { class: "card stack" },
        h("div", { class: "label" }, `Last round · ${last.from?.city ?? "?"} → ${last.answer?.city ?? "?"}`),
        h("h2", { class: "h2" }, win ? `${win.pick.who} called it${win.exact ? " — exact airport!" : ` — ${nf(win.km)} km off`}` : `She went to ${place(last.answer)}. Nobody bet!`),
        sc.length ? h("table", { class: "table" }, h("thead", {}, h("tr", {}, h("th", {}, "Who"), h("th", {}, "Pick"), h("th", { class: "r" }, "Off by"), h("th", { class: "r" }, "Pts"))),
          h("tbody", {}, sc.map((x) => h("tr", {}, h("td", {}, x.pick.who, x.pick.insider ? h("span", { class: "tag" }, "Insider") : null, x === win ? h("span", { class: "tag gold" }, "Winner") : null), h("td", {}, place(lookup(x.pick.icao))), h("td", { class: "r" }, `${nf(x.km)} km`), h("td", { class: "r" }, x.pick.insider ? "—" : nf(x.points)))))) : null,
      ));
    }
    const table = leaderboard(answered, s.picks, lookup);
    blocks.push(h("section", { class: "card stack" }, h("div", { class: "label" }, "Season leaderboard"),
      table.length
        ? h("table", { class: "table" }, h("thead", {}, h("tr", {}, h("th", {}, "#"), h("th", {}, "Player"), h("th", { class: "r" }, "Wins"), h("th", { class: "r" }, "Points"))),
            h("tbody", {}, table.map((r, i) => h("tr", {}, h("td", {}, i === 0 ? "🏆" : String(i + 1)), h("td", {}, r.who), h("td", { class: "r" }, String(r.wins)), h("td", { class: "r" }, nf(r.points))))))
        : h("div", { class: "empty" }, "Standings appear after the first round resolves.")));
    this.results.replaceChildren(...blocks);
    this.back.update(s, now);
  }
}
