import type { ChangeRequest, Snapshot, Stealth } from "../../shared/types.ts";
import { nNumberToHex } from "../../shared/nnumber.ts";
import { h, toast } from "./ui.ts";
import { airport, searchAirports } from "./data.ts";
import { flag } from "../../shared/text.ts";
import { store, type Backend } from "./backend.ts";

const toLocalInput = (ms: number | null) => {
  if (!ms) return "";
  const d = new Date(ms - new Date().getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
};
const fromLocalInput = (v: string) => (v ? new Date(v).getTime() : null);

export class CrewView {
  readonly el: HTMLElement;
  private body = h("div", { class: "stack" });
  private built = false;
  private reqList = h("div", { class: "stack" });
  private reqKey = "";
  /** artifact: may this viewer use the request box (Sam as a Contributor, or Josh) */
  boxOk = false;
  private dbReqs: ChangeRequest[] = [];
  private last: Snapshot | null = null;
  private boxOnly = false;
  private intro = h("p", {}, "Sam's controls. Go stealthy, set Do Not Disturb, post a status, switch planes, and set her rotation dates.");

  constructor(private backend: Backend, private go: (tab: string) => void, private onPin: () => void, onBox: () => void = () => {}) {
    this.el = h("div", {},
      h("header", { class: "view-head" },
        h("h1", { class: "h1" }, "Crew Mode"),
        this.intro,
      ),
      this.body,
    );
    backend.requests?.watch(
      (ok) => { this.boxOk = ok; onBox(); if (this.last) this.update(this.last); },
      (list) => { this.dbReqs = list; this.renderRequests(list); },
    );
  }

  update(s: Snapshot) {
    this.last = s;
    if (this.backend.mode === "cache") {
      // Sam on the claude.ai page: only the request box (settings need Josh's live view)
      if (!this.boxOk) { this.boxOnly = false; this.body.replaceChildren(h("div", { class: "empty" }, "Crew Mode is for Sam and Josh.")); return; }
      if (!this.boxOnly) { this.boxOnly = true; this.intro.textContent = "Hi Sam. Tell Claude what you'd like changed."; this.body.replaceChildren(this.requestCard()); }
      this.renderRequests(this.dbReqs);
      return;
    }
    if (!this.backend.isAdmin() || !s.admin) {
      this.built = false;
      if (this.backend.mode !== "api") {
        this.body.replaceChildren(h("div", { class: "empty" }, "Crew Mode is for Sam and Josh."));
        return;
      }
      const pin = h("input", { class: "input", id: "crew-pin", type: "password", inputmode: "numeric", maxlength: 12, placeholder: "Crew PIN" });
      this.body.replaceChildren(h("section", { class: "card stack", style: "max-width:420px" },
        h("div", { class: "field" }, h("label", { for: "crew-pin" }, "Crew PIN"), pin),
        h("button", { class: "btn", onclick: () => { store.set("sr-pin", pin.value.trim()); this.onPin(); toast("Checking…"); } }, "Unlock"),
        store.get("sr-pin") && !s.admin ? h("div", { class: "note" }, "That PIN didn't work.") : null,
      ));
      return;
    }
    this.renderRequests(this.backend.requests ? this.dbReqs : s.requests ?? []);
    if (this.built) return;
    this.built = true;
    this.build(s);
  }

  private renderRequests(reqs: ChangeRequest[]) {
    const key = JSON.stringify(reqs);
    if (key === this.reqKey) return;
    this.reqKey = key;
    const tag = { new: "Waiting for Claude", working: "Claude is on it", done: "Done ✓", declined: "Not this time" } as const;
    this.reqList.replaceChildren(...reqs.map((r) => h("div", { class: "req" },
      h("div", { class: "row", style: "justify-content:space-between" },
        h("span", { class: `req-tag ${r.status}` }, tag[r.status]),
        h("span", { class: "note" }, new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }))),
      h("p", {}, r.body),
      r.reply ? h("p", { class: "note" }, "Claude: ", r.reply) : null,
    )));
  }

  /** Sam types what she wants changed; Claude picks it up from the database, builds it and replies here. */
  private requestCard(): HTMLElement {
    const box = h("textarea", { class: "input", id: "crew-req", rows: 3, maxlength: 2000, placeholder: "e.g. Add a countdown to my next day off. Make Derby points double on long legs." });
    return h("section", { class: "card stack" },
      h("div", { class: "label" }, "Ask Claude for a change"),
      h("p", { class: "note" }, "Only you can see this. Describe anything you'd like changed or added to Sam Radar — in plain words. Claude builds it and replies here."),
      box,
      h("button", { class: "btn small", onclick: async () => {
        const body = box.value.trim();
        if (body.length < 3) { toast("Tell Claude what you'd like."); return; }
        if (this.backend.requests) {
          try { await this.backend.requests.add(body); toast("Sent to Claude."); box.value = ""; }
          catch { toast("Couldn't send that — try again in a minute."); }
          return;
        }
        await this.send("request", { body }, "Sent to Claude.");
        box.value = "";
      } }, "Send request"),
      this.reqList,
    );
  }

  private async send(action: string, body: Record<string, unknown>, ok: string) {
    try {
      await this.backend.send(action, body);
      toast(ok);
    } catch (e) {
      toast((e as Error).message);
    }
  }

  /** Pick a known upcoming destination (e.g. Maui) — the board, globe and Derby show it until she lands there. */
  private schedulePicker(s: Snapshot): HTMLElement {
    const cur = s.settings.scheduled ? airport(s.settings.scheduled.icao) : null;
    let chosen = cur;
    const q = h("input", { class: "input", id: "crew-sched", placeholder: "City or code — e.g. Maui, OGG", autocomplete: "off", value: cur ? `${cur.city || cur.name} (${cur.iata || cur.icao})` : "" });
    const at = h("input", { class: "input", id: "crew-sched-at", type: "datetime-local", value: toLocalInput(s.settings.scheduled?.at ?? null) });
    const list = h("ul", { hidden: true });
    q.addEventListener("input", () => {
      const hits = searchAirports(q.value, 6);
      list.replaceChildren(...hits.map((a) => h("li", {}, h("button", { type: "button", onclick: () => { chosen = a; q.value = `${a.city || a.name} (${a.iata || a.icao})`; list.hidden = true; } },
        h("b", {}, `${flag(a.cc)} ${a.city || a.name}`), h("span", {}, `${a.name} · ${a.icao}`)))));
      list.hidden = !hits.length;
    });
    return h("div", { class: "stack" },
      h("div", { class: "field suggest" }, h("label", { for: "crew-sched" }, "Where's she headed?"), q, list),
      h("div", { class: "field" }, h("label", { for: "crew-sched-at" }, "Departs (your time, optional)"), at),
      h("div", { class: "row" },
        h("button", { class: "btn small", onclick: () => {
          if (!chosen) { toast("Pick an airport from the list."); return; }
          void this.send("settings", { patch: { scheduled: { icao: chosen.icao, at: fromLocalInput(at.value), setAt: Date.now() } } }, `Scheduled: ${chosen.city || chosen.icao}.`);
        } }, "Set scheduled stop"),
        cur ? h("button", { class: "btn ghost small", onclick: () => { void this.send("settings", { patch: { scheduled: null } }, "Scheduled stop cleared.").then(() => (this.built = false)); } }, "Clear") : null,
      ),
      h("p", { class: "note" }, "Shows on the board and globe until she lands there. Hidden from friends in Fuzzy or Classified mode."),
    );
  }

  /** Her year of 15-on/13-off blocks, as a calendar file. The tracker takes rotation dates from it after that. */
  private calendarCard(s: Snapshot): HTMLElement {
    const rot = (s.settings as Snapshot["settings"] & { rotation?: { blocks: number; updatedAt: number; current: { start: number; end: number } | null; next: { start: number; end: number } | null } }).rotation;
    const fmt = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const file = h("input", { type: "file", id: "crew-ics", accept: ".ics,text/calendar", style: "display:none" });
    file.addEventListener("change", async () => {
      const f = file.files?.[0];
      if (!f) return;
      const ics = await f.text();
      await this.send("calendar", { ics }, "Schedule loaded. Rotation dates now follow it.");
      this.built = false;
      file.value = "";
    });
    return h("div", { class: "stack", style: "gap:8px" },
      h("div", { class: "label" }, "Rotation calendar"),
      rot
        ? h("p", { class: "note" }, `${rot.blocks} rotations loaded. `, rot.current ? `On rotation ${fmt(rot.current.start)} – ${fmt(rot.current.end)}.` : rot.next ? `Next rotation starts ${fmt(rot.next.start)}.` : "")
        : h("p", { class: "note" }, "No calendar yet — dates above are set by hand."),
      h("div", { class: "row" }, file, h("button", { class: "btn ghost small", onclick: () => file.click() }, rot ? "Replace calendar (.ics)" : "Upload calendar (.ics)")),
    );
  }

  private build(s: Snapshot) {
    const set = s.settings as Snapshot["settings"] & { tails?: string[]; tailHistory?: { tail: string; from: number }[]; stealth?: Stealth; samTail?: string; ntfyTopic?: string };
    const stealth = (set.stealth ?? s.stealth) as Stealth;
    const seg = h("div", { class: "row", role: "radiogroup", "aria-label": "Stealth level" },
      (["OFF", "FUZZY", "FULL"] as Stealth[]).map((lv) => h("button", {
        class: "chip", role: "radio", "aria-pressed": String(lv === stealth), "aria-checked": String(lv === stealth),
        onclick: async () => { await this.send("settings", { patch: { stealth: lv } }, lv === "OFF" ? "Stealth off — everyone sees the radar." : lv === "FUZZY" ? "Fuzzy mode: country-level only, 2-hour delay." : "Full stealth: classified. No location, no alerts."); this.built = false; },
      }, lv === "OFF" ? "Visible" : lv === "FUZZY" ? "Fuzzy" : "Classified")));
    const dnd = h("input", { type: "checkbox", id: "crew-dnd", checked: s.settings.dnd });
    const dndMsg = h("input", { class: "input", id: "crew-dndmsg", maxlength: 80, placeholder: "e.g. Crew rest until 6 pm local", value: s.settings.dndMsg });
    const status = h("input", { class: "input", id: "crew-status", maxlength: 90, placeholder: "e.g. Espresso in hand, feeling fabulous", value: s.settings.status });
    const start = h("input", { class: "input", id: "crew-start", type: "datetime-local", value: toLocalInput(s.settings.rotationStart) });
    const end = h("input", { class: "input", id: "crew-end", type: "datetime-local", value: toLocalInput(s.settings.rotationEnd) });
    const homeName = h("input", { class: "input", id: "crew-home", maxlength: 40, value: s.settings.home.name });
    const tails = set.tails ?? [];
    const cur = set.samTail ?? set.tailHistory?.[set.tailHistory.length - 1]?.tail ?? "";
    const tailSel = h("select", { class: "input", id: "crew-tail" }, [...new Set([...tails, cur])].filter(Boolean).map((t) => h("option", { value: t, selected: t === cur }, t)));
    const tailNew = h("input", { class: "input", id: "crew-newtail", placeholder: "Other tail, e.g. N7510", maxlength: 6 });
    const pass = store.get("sr-pass");
    const share = pass ? `${location.origin}${location.pathname}#pass=${encodeURIComponent(pass)}` : "";

    this.body.replaceChildren(
      this.requestCard(),
      h("div", { class: "grid2" },
        h("section", { class: "card stack" },
          h("div", { class: "label" }, "Stealth"), seg,
          h("p", { class: "note" }, "Fuzzy shows only the country or ocean and hides the last two hours. Classified hides everything and pauses alerts. Josh's page always sees the real thing."),
          h("div", { class: "label" }, "Do Not Disturb"),
          h("label", { class: "row", for: "crew-dnd" }, dnd, "Turn the texting light red"),
          dndMsg,
          h("button", { class: "btn small", onclick: () => this.send("settings", { patch: { dnd: dnd.checked, dndMsg: dndMsg.value.trim() } }, dnd.checked ? "DND on." : "DND off.") }, "Save DND"),
          h("div", { class: "field" }, h("label", { for: "crew-status" }, "Status line"), status),
          h("button", { class: "btn small", onclick: () => this.send("settings", { patch: { status: status.value.trim() } }, "Status posted.") }, "Post status"),
        ),
        h("section", { class: "card stack" },
          h("div", { class: "label" }, "Rotation"),
          h("div", { class: "field" }, h("label", { for: "crew-start" }, "Started"), start),
          h("div", { class: "field" }, h("label", { for: "crew-end" }, "Home on"), end),
          h("div", { class: "field" }, h("label", { for: "crew-home" }, "Home base"), homeName),
          h("div", { class: "row" },
            h("button", { class: "btn small", onclick: () => this.send("settings", { patch: { rotationStart: fromLocalInput(start.value) ?? s.settings.rotationStart, rotationEnd: fromLocalInput(end.value), home: { ...s.settings.home, name: homeName.value.trim() || s.settings.home.name } } }, "Rotation saved.") }, "Save dates"),
            h("button", { class: "btn ghost small", onclick: async () => { await this.send("settings", { patch: { rotationEnd: Date.now() } }, "Welcome home! Your reel is ready to render."); this.go("reel"); } }, "I'm home 🏠"),
          ),
          this.calendarCard(s),
          h("div", { class: "label" }, "Scheduled next stop"),
          this.schedulePicker(s),
          h("div", { class: "label" }, "Which jet is Sam on?"),
          h("div", { class: "row" }, h("div", { style: "flex:1;min-width:140px" }, tailSel), h("div", { style: "flex:1;min-width:140px" }, tailNew)),
          h("button", { class: "btn small", onclick: () => {
            const t = (tailNew.value.trim() || tailSel.value).toUpperCase();
            if (!nNumberToHex(t)) { toast("Use a US tail like N123AB."); return; }
            if (t === cur) { toast(`Already tracking ${t}.`); return; }
            void this.send("switchTail", { tail: t }, `Switched to ${t}. Legs from now on follow that jet.`).then(() => (this.built = false));
          } }, "She switched planes"),
          h("p", { class: "note" }, `Tracking ${cur || "—"} (${cur ? nNumberToHex(cur) : ""}). The tail never appears on the public page.`),
        ),
      ),
      h("div", { class: "grid2" },
        h("section", { class: "card stack" },
          h("div", { class: "label" }, "Share"),
          share ? h("div", { class: "stack" },
            h("p", { class: "note" }, "Friends link (includes the passcode):"),
            h("input", { class: "input", readonly: true, value: share, id: "crew-share", onfocus: (e: Event) => (e.target as HTMLInputElement).select() }),
            h("button", { class: "btn small", onclick: () => navigator.clipboard.writeText(share).then(() => toast("Copied."), () => toast("Select the link and copy it.")) }, "Copy friends link"),
          ) : h("p", { class: "note" }, "On claude.ai, share this page from the Share menu. Friends without Claude can use the web version."),
          set.ntfyTopic ? h("p", { class: "note" }, "Push alerts: install the free ntfy app and subscribe to ", h("b", {}, set.ntfyTopic), " — or open ntfy.sh/" + set.ntfyTopic + " in a browser.") : null,
        ),
        h("section", { class: "card stack" },
          h("div", { class: "label" }, "Derby"),
          h("p", { class: "note" }, "Start a fresh season: clears every pick. Can't be undone."),
          h("button", { class: "btn ghost small", onclick: (e: Event) => {
            const b = e.currentTarget as HTMLButtonElement;
            if (b.dataset.armed) { void this.send("resetDerby", {}, "New season started."); delete b.dataset.armed; b.textContent = "Reset Derby season"; }
            else { b.dataset.armed = "1"; b.textContent = "Tap again to confirm"; }
          } }, "Reset Derby season"),
          this.backend.mode === "api" ? h("button", { class: "btn ghost small", onclick: () => { store.set("sr-pin", null); this.onPin(); toast("Crew Mode locked."); } }, "Lock Crew Mode") : null,
        ),
      ),
    );
  }
}
