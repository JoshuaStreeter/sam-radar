import type { Mail } from "../../shared/types.ts";
import { clock } from "../../shared/text.ts";
import { h, toast } from "./ui.ts";
import { store, type Backend } from "./backend.ts";
import type { Live } from "./model.ts";

const STAMPS = ["✈️", "💌", "🥂", "🌴", "🧳", "🌙", "☀️", "🐶", "🍕", "🦩"];

export class MailView {
  readonly el: HTMLElement;
  private name: HTMLInputElement;
  private body: HTMLTextAreaElement;
  private count = h("span", { class: "note" }, "0 / 280");
  private reel: HTMLInputElement;
  private stamp = STAMPS[0];
  private stampRow = h("div", { class: "stamps", role: "group", "aria-label": "Choose a stamp" });
  private sendBtn: HTMLButtonElement;
  private sealed = h("section", { class: "card stack" });
  private delivered = h("div", { class: "stack" });
  private formNote = h("div", { class: "note" });

  constructor(private backend: Backend, private onRead: (n: number) => void) {
    this.name = h("input", { class: "input", id: "mail-name", maxlength: 24, placeholder: "Your name", value: store.get("sr-me") ?? "" });
    this.body = h("textarea", { class: "input", id: "mail-body", rows: 4, maxlength: 280, placeholder: "Write it like a postcard. She'll read it on the ramp." });
    this.body.addEventListener("input", () => (this.count.textContent = `${this.body.value.length} / 280`));
    this.reel = h("input", { type: "checkbox", id: "mail-reel", checked: true });
    this.sendBtn = h("button", { class: "btn", onclick: () => this.send() }, "Seal & send");
    this.renderStamps();
    const honeypot = h("input", { type: "text", name: "website", tabindex: -1, autocomplete: "off", style: "position:absolute;left:-9999px", "aria-hidden": "true" });
    this.el = h("div", {},
      h("header", { class: "view-head" },
        h("h1", { class: "h1" }, "Landing Mail"),
        h("p", {}, "Write Sam a note. It stays sealed in the mail bag until her next wheels-down, then it's delivered with a postmark from wherever she lands."),
      ),
      h("div", { class: "grid2" },
        h("section", { class: "card stack" },
          h("div", { class: "label" }, "New note"),
          h("div", { class: "field" }, h("label", { for: "mail-name" }, "From"), this.name),
          h("div", { class: "field" }, h("label", { for: "mail-body" }, "Message"), this.body, this.count),
          h("div", { class: "field" }, h("label", {}, "Stamp"), this.stampRow),
          h("label", { class: "row note", for: "mail-reel" }, this.reel, "OK to feature a line in the Rotation Reel"),
          honeypot,
          h("div", { class: "row" }, this.sendBtn, this.formNote),
        ),
        this.sealed,
      ),
      h("div", { style: "height:16px" }),
      this.delivered,
    );
  }

  private renderStamps() {
    this.stampRow.replaceChildren(...STAMPS.map((s) => h("button", { type: "button", "aria-pressed": String(s === this.stamp), "aria-label": `Stamp ${s}`, onclick: () => { this.stamp = s; this.renderStamps(); } }, s)));
  }

  private async send() {
    const who = this.name.value.trim(), body = this.body.value.trim();
    if (!who) { this.name.focus(); toast("Add your name first."); return; }
    if (!body) { this.body.focus(); toast("Write something sweet (or rude)."); return; }
    store.set("sr-me", who);
    this.sendBtn.disabled = true;
    try {
      await this.backend.send("mail", { who, body, stamp: this.stamp, reelOk: this.reel.checked });
      this.body.value = "";
      this.count.textContent = "0 / 280";
      toast("Sealed! It'll be delivered at her next landing.");
    } catch (e) {
      toast((e as Error).message);
    } finally {
      this.sendBtn.disabled = !this.backend.canWrite;
    }
  }

  private key = "";

  update(live: Live) {
    const s = live.snap;
    const ok = this.backend.canWrite;
    const key = JSON.stringify([ok, this.backend.isAdmin(), s.mail.map((m) => [m.id, m.deliveredAt, m.hidden, m.body !== null])]);
    if (key === this.key) return;
    this.key = key;
    [this.name, this.body, this.sendBtn].forEach((el) => ((el as HTMLInputElement).disabled = !ok));
    this.formNote.textContent = ok ? "" : "Notes are sent from the web version of Sam Radar.";
    const admin = this.backend.isAdmin();
    const all = s.mail.filter((m) => admin || !m.hidden);
    const sealed = all.filter((m) => m.deliveredAt === null);
    const done = all.filter((m) => m.deliveredAt !== null).sort((a, b) => b.deliveredAt! - a.deliveredAt! || b.at - a.at);
    this.sealed.replaceChildren(h("div", {},
      h("div", { class: "label" }, "In the mail bag"),
      h("h2", { class: "h2" }, sealed.length ? `${sealed.length} note${sealed.length === 1 ? "" : "s"} waiting for wheels-down` : "Mail bag's empty"),
      sealed.length
        ? h("div", { class: "envelopes" }, sealed.map((m) => h("div", { class: "env", title: `From ${m.who}` }, h("i", {}, m.stamp))))
        : h("p", { class: "muted" }, "Be the note she reads on the ramp."),
      sealed.length ? h("p", { class: "note" }, `From ${[...new Set(sealed.map((m) => m.who))].join(", ")}. Sealed — no peeking, even for us.`) : null,
    ));
    this.onRead(done.filter((m) => (m.deliveredAt ?? 0) > s.now - 6 * 3_600_000).length);
    this.delivered.replaceChildren(
      h("div", { class: "label" }, `Delivered · ${done.length}`),
      done.length ? h("div", { class: "notes" }, done.map((m) => this.card(m, admin))) : h("div", { class: "empty" }, "Delivered notes show up here after she lands."),
    );
  }

  private card(m: Mail, admin: boolean): HTMLElement {
    const tz = m.deliveredTz ?? (m.deliveredTo ? Math.round(m.deliveredTo.lon / 15) * 3600 : 0);
    const when = new Date(m.deliveredAt! + tz * 1000);
    return h("article", { class: "note-card", style: m.hidden ? "opacity:.45" : "" },
      h("div", { class: "postmark", "aria-label": "Postmark" },
        h("div", {}, (m.deliveredTo?.city || m.deliveredTo?.icao || "Delivered").slice(0, 14), h("br"), when.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }), h("br"), clock(m.deliveredAt!, tz))),
      h("div", { class: "stamp", "aria-hidden": "true" }, m.stamp),
      h("p", {}, m.body ?? ""),
      h("div", { class: "who" }, `— ${m.who}`),
      admin ? h("button", { class: "btn ghost small hide", onclick: async () => {
        try { await this.backend.send("hideMail", { id: m.id, hidden: !m.hidden }); toast(m.hidden ? "Note restored." : "Note hidden."); } catch (e) { toast((e as Error).message); }
      } }, m.hidden ? "Unhide" : "Hide") : null,
    );
  }
}
