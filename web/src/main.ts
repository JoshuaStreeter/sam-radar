import "./style.css";
import type { Snapshot } from "../../shared/types.ts";
import { chooseBackend, store, type Backend, DemoBackend, ApiBackend } from "./backend.ts";
import { RadarView } from "./radar.ts";
import { DerbyView } from "./derby.ts";
import { MailView } from "./mail.ts";
import { ReelView } from "./reel.ts";
import { CrewView } from "./crew.ts";
import { GuideView } from "./guide.ts";
import { h, svg, ICONS, ago, toast } from "./ui.ts";
import type { Live } from "./model.ts";

type Tab = "radar" | "derby" | "mail" | "reel" | "crew" | "guide";
const TABS: [Tab, string, string][] = [
  ["radar", "Radar", ICONS.radar], ["derby", "Derby", ICONS.derby], ["mail", "Mail", ICONS.mail], ["reel", "Reel", ICONS.reel],
];

const root = document.getElementById("app")!;

function gate(onPass: (p: string) => void, error = "") {
  const input = h("input", { class: "input", id: "gate-pass", placeholder: "three-word-passcode", autocomplete: "off", autocapitalize: "none", spellcheck: "false" });
  const submit = () => { const v = input.value.trim().toLowerCase(); if (v) onPass(v); };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
  root.replaceChildren(h("div", { class: "gate" }, h("div", { class: "card" },
    h("div", { class: "brand" }, h("b", {}, "SAM ", h("i", {}, "RADAR"))),
    h("p", { class: "muted", style: "margin:0" }, "Where in the world is Sam? Enter the passcode from the group chat."),
    h("div", { class: "field" }, h("label", { for: "gate-pass" }, "Passcode"), input),
    error ? h("div", { class: "note", style: "color:var(--red)" }, error) : null,
    h("div", { class: "row" }, h("button", { class: "btn", onclick: submit }, "Board"), h("button", { class: "btn ghost", onclick: () => boot(true) }, "Try the demo")),
  )));
  input.focus();
}

async function boot(forceDemo = false) {
  const demo = forceDemo || new URLSearchParams(location.search).has("demo") || location.hash === "#demo";
  const b = await chooseBackend(demo);
  if (b === "needs-pass") {
    gate((p) => { store.set("sr-pass", p); void boot(); });
    return;
  }
  start(b);
}

function start(backend: Backend) {
  let tab: Tab = (["derby", "mail", "reel", "crew", "guide"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "radar") as Tab;
  let live: Live | null = null;
  const pill = h("span", { class: "pill" });
  const crewBtn = h("button", { class: "iconbtn", "aria-label": "Crew Mode", title: "Crew Mode", onclick: () => go("crew") }, svg(ICONS.crew));
  // Sam's private Layover Guide: only on the claude.ai page, only for viewers who can read requests/_access
  const guideBtn = h("button", { class: "iconbtn", "aria-label": "Layover Guide", title: "Layover Guide", hidden: true, onclick: () => go("guide") }, svg(ICONS.guide));
  const demoBtn = h("button", { class: "chip", onclick: () => {
    backend.stop();
    if (backend.mode === "demo") { try { history.replaceState(null, "", location.pathname); } catch { /* sandboxed */ } }
    void boot(backend.mode !== "demo");
  } }, backend.mode === "demo" ? "Exit demo" : "Demo");

  const main = h("main", { id: "view" });
  const navButtons = new Map<Tab, HTMLButtonElement>();
  const mailBadge = h("span", { class: "badge", hidden: true });
  const nav = h("nav", { "aria-label": "Sections" }, TABS.map(([id, label, icon]) => {
    const btn = h("button", { onclick: () => go(id) }, svg(icon), label, id === "mail" ? mailBadge : null);
    navButtons.set(id, btn);
    return btn;
  }));

  const views = {
    radar: new RadarView((t) => go(t as Tab)),
    derby: new DerbyView(backend),
    mail: new MailView(backend, (n) => { mailBadge.hidden = n === 0; mailBadge.textContent = String(n); }),
    reel: new ReelView(),
    crew: new CrewView(backend, (t) => go(t as Tab), () => backend.refresh(), () => { crewBtn.hidden = backend.mode === "cache" && !views.crew.boxOk; guideBtn.hidden = !views.crew.boxOk; }),
    guide: backend.requests ? new GuideView(backend.requests.db) : backend instanceof ApiBackend ? new GuideView(backend.docs) : null,
  };

  if (backend instanceof DemoBackend) (window as unknown as { samRadarDemo: unknown }).samRadarDemo = backend.world;
  const demoBar = backend instanceof DemoBackend
    ? h("div", { class: "card row", style: "margin-bottom:14px;padding:10px 14px" },
        h("span", { class: "note", style: "flex:1;min-width:200px" }, "Demo mode: a pretend rotation where 1 second = 1 minute. Every name and note here is made up."),
        ...[1, 60, 600].map((x) => h("button", { class: "chip", "aria-pressed": String(x === 60), onclick: (e: Event) => {
          backend.world.setSpeed(x);
          (e.currentTarget as HTMLElement).parentElement!.querySelectorAll(".chip").forEach((c) => c.setAttribute("aria-pressed", String(c === e.currentTarget)));
        } }, x === 1 ? "Real time" : x === 60 ? "1 s = 1 min" : "1 s = 10 min")))
    : null;

  root.replaceChildren(
    h("div", { class: "app" },
      h("header", { class: "top" },
        h("div", { class: "brand" }, h("b", {}, "SAM ", h("i", {}, "RADAR")), h("small", {}, "where in the world")),
        pill, backend.mode === "demo" ? demoBtn : null, guideBtn, crewBtn),
      demoBar, main,
      h("footer", { class: "foot" }, "Positions: adsb.lol community receivers (ODbL) · Weather & time zones: Open-Meteo · Airports: OurAirports · Borders: Natural Earth. Private jets can go dark over oceans and on the ground — estimates are labeled."),
    ),
    h("div", { class: "tabs" }, nav),
  );

  function go(t: Tab) {
    tab = t;
    try { history.replaceState(null, "", t === "radar" ? location.pathname + location.search : `#${t}`); } catch { /* sandboxed */ }
    navButtons.forEach((b, id) => (id === t ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
    const v = views[t] ?? views.radar;
    main.replaceChildren(v.el);
    window.scrollTo({ top: 0 });
    if (live) paint();
  }

  function paint() {
    if (!live) return;
    const s = live.snap;
    if (tab === "radar") views.radar.update(live);
    else if (tab === "derby") views.derby.update(live);
    else if (tab === "reel") views.reel.update(s);
    else if (tab === "crew") views.crew.update(s);
    else if (tab === "guide") views.guide?.update(s);
    views.mail.update(live); // keeps the unread badge fresh
    const age = Date.now() - live.receivedAt + (s.demo ? 0 : Math.max(0, s.now - s.v));
    const label = backend.mode === "demo" ? "Demo" : [h("span", { class: "pill-k" }, backend.mode === "cache" ? "Shared copy · " : "Live · "), ago(age)];
    pill.className = "pill" + (backend.mode === "demo" ? " demo" : age > 6 * 60_000 ? " stale" : "");
    pill.replaceChildren(backend.mode === "demo" ? "" : h("span", { class: "dot" }), ...(Array.isArray(label) ? label : [label]));
    crewBtn.hidden = backend.mode === "cache" && !views.crew.boxOk;
    guideBtn.hidden = !(views.crew.boxOk || (backend.mode === "api" && !!s.admin));
  }

  backend.start(
    (s: Snapshot) => {
      // a shared copy can be an hour old: anchor it to when it was taken, not when it arrived
      live = { snap: s, receivedAt: backend.mode === "cache" ? Math.min(s.now, Date.now()) : Date.now() };
      paint();
    },
    (msg) => {
      if (msg === "401") { backend.stop(); gate((p) => { store.set("sr-pass", p); void boot(); }, "That passcode didn't work."); return; }
      if (!live) main.replaceChildren(h("div", { class: "empty", style: "margin-top:24px" }, msg, h("br"), h("button", { class: "btn small", style: "margin-top:12px", onclick: () => { backend.stop(); void boot(true); } }, "Watch the demo instead")));
      else toast(msg);
    },
  );
  window.setInterval(() => { if (live && !live.snap.demo) paint(); }, 5000);
  go(tab);
}

void boot();
