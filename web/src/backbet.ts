import type { Leg, Snapshot } from "../../shared/types.ts";
import { DAY_MS, localDay, scoreBack } from "../../shared/derby.ts";
import { flag } from "../../shared/text.ts";
import { airport } from "./data.ts";
import { h, toast } from "./ui.ts";
import { store, type Backend } from "./backend.ts";

const dayLabel = (d: number) => new Date(d * DAY_MS).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const isoDay = (d: number) => new Date(d * DAY_MS).toISOString().slice(0, 10);

/** "Back to Teterboro": guess the day she lands back at base. One guess each, no take-backs. */
export class BackBetCard {
  readonly el = h("section", { class: "card stack" });
  private name: HTMLInputElement;
  private date: HTMLInputElement;
  private hint = h("div", { class: "note" });
  private btn: HTMLButtonElement;
  private body = h("div", { class: "stack" });
  private head = h("div", { class: "stack" });
  private form: HTMLElement;
  private today = 0;
  private round = "";

  constructor(private backend: Backend) {
    this.name = h("input", { class: "input", id: "back-name", maxlength: 24, placeholder: "Your name", value: store.get("sr-me") ?? "" });
    this.date = h("input", { class: "input", id: "back-date", type: "date" });
    this.date.addEventListener("input", () => this.paintHint());
    this.btn = h("button", { class: "btn", onclick: () => this.lock() }, "Lock in my day");
    this.form = h("div", { class: "stack" },
      h("div", { class: "row" },
        h("div", { class: "field", style: "flex:1;min-width:150px" }, h("label", { for: "back-name" }, "Your name"), this.name),
        h("div", { class: "field", style: "flex:1;min-width:150px" }, h("label", { for: "back-date" }, "The day she lands"), this.date)),
      this.hint,
      h("div", { class: "row" }, this.btn, h("span", { class: "note" }, "One guess each — no take-backs.")));
    this.el.append(this.head, this.form, this.body);
  }

  private paintHint() {
    const v = this.date.value;
    if (!v) { this.hint.textContent = ""; return; }
    const d = Math.floor(Date.parse(v + "T00:00:00Z") / DAY_MS) - this.today;
    this.hint.textContent = d <= 0 ? "That's today." : `That's ${d} day${d === 1 ? "" : "s"} from today.`;
  }

  private async lock() {
    const who = this.name.value.trim();
    if (!who) { this.name.focus(); toast("Add your name first."); return; }
    if (!this.date.value) { this.date.focus(); toast("Pick a day."); return; }
    store.set("sr-me", who);
    this.btn.disabled = true;
    try {
      const day = Math.floor(Date.parse(this.date.value + "T00:00:00Z") / DAY_MS);
      await this.backend.send("backPick", { who, day, round: this.round, insider: who.toLowerCase() === "sam" });
      toast(`Locked in: ${dayLabel(day)}.`);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      this.btn.disabled = false;
    }
  }

  update(s: Snapshot, now: number) {
    const bb = s.settings.backBet;
    const ap = bb ? airport(bb.icao) : null;
    this.el.hidden = !bb || !ap;
    if (!bb || !ap) return;
    this.round = `back-${bb.since}`;
    const tz = s.legs.find((l) => l.to?.icao === bb.icao && l.toTz != null)?.toTz ?? Math.round(ap.lon / 15) * 3600;
    this.today = localDay(now, tz);
    this.date.min = isoDay(this.today);
    const place = ap.city || ap.name;
    const landing: Leg | undefined = s.legs
      .filter((l) => l.status === "landed" && l.to?.icao === bb.icao && (l.onAt ?? 0) > bb.since)
      .sort((a, b) => a.onAt! - b.onAt!)[0];
    const picks = s.picks.filter((p) => p.round === this.round);
    this.head.replaceChildren(
      h("div", { class: "label" }, "Homecoming bet"),
      h("h2", { class: "h2" }, `How many days until she's back in ${place}?`),
      h("div", { class: "muted" }, landing ? "Settled — she's back!" : `Pick the day her jet lands at ${ap.iata || ap.icao}. Exact day 1,000 pts, half that for every day off. Ties go to whoever called it first.`));
    this.form.hidden = !!landing || !this.backend.canWrite;

    if (landing) {
      const ans = localDay(landing.onAt!, landing.toTz ?? tz);
      const sc = scoreBack(picks, ans);
      const win = sc.find((x) => !x.pick.insider);
      this.body.replaceChildren(
        h("h2", { class: "h2" }, win ? `${win.pick.who} ${win.off === 0 ? "nailed it — exact day!" : `was closest — ${win.off} day${win.off === 1 ? "" : "s"} off`}` : `Back ${dayLabel(ans)}. Nobody guessed!`),
        h("div", { class: "note" }, `${flag(ap.cc)} Wheels down in ${place} on ${dayLabel(ans)}.`),
        sc.length ? h("table", { class: "table" }, h("thead", {}, h("tr", {}, h("th", {}, "Who"), h("th", {}, "Guess"), h("th", { class: "r" }, "Off by"), h("th", { class: "r" }, "Pts"))),
          h("tbody", {}, sc.map((x) => h("tr", {}, h("td", {}, x.pick.who, x.pick.insider ? h("span", { class: "tag" }, "Insider") : null, x === win ? h("span", { class: "tag gold" }, "Winner") : null),
            h("td", {}, dayLabel(x.pick.guessDay!)), h("td", { class: "r" }, `${x.off} d`), h("td", { class: "r" }, x.pick.insider ? "—" : String(x.points)))))) : h("span"));
      return;
    }
    const sorted = [...picks].sort((a, b) => (a.guessDay ?? 0) - (b.guessDay ?? 0) || a.at - b.at);
    this.body.replaceChildren(sorted.length
      ? h("table", { class: "table" }, h("thead", {}, h("tr", {}, h("th", {}, "Who"), h("th", {}, "Says she's back"), h("th", { class: "r" }, "Days"))),
          h("tbody", {}, sorted.map((p) => {
            const d = (p.guessDay ?? 0) - this.today;
            return h("tr", {}, h("td", {}, p.who, p.insider ? h("span", { class: "tag" }, "Insider") : null), h("td", {}, dayLabel(p.guessDay!)), h("td", { class: "r" }, d <= 0 ? "today" : String(d)));
          })))
      : h("div", { class: "empty" }, "No guesses yet. First one on the board gets the tiebreak."));
  }
}
