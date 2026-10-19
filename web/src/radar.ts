import type { AirportRef, Snapshot } from "../../shared/types.ts";
import { clock, duration, flag, sillySpeed, textLight } from "../../shared/text.ts";
import { gl7tCabinAlt, isaTempC, bearing } from "../../shared/geo.ts";
import { Pfd, bankFrom } from "./pfd.ts";
import { ProfileChart, profileOf } from "./profile.ts";
import { openRound } from "../../shared/legs.ts";
import { FlapRow, type Tone } from "./board.ts";
import { Globe } from "./globe.ts";
import { h, svg, ICONS, countdown, nf } from "./ui.ts";
import { countryName } from "./data.ts";
import {
  scheduledNext, flightTimeMs, type Live, EVEREST_FT, MI_PER_NM, currentLeg, dutyStart, fl, flightPhase, nowOf, offsetNow, planeNow, rotationLegs, stats, viewerOffsetSec, whereLabel, distanceFromHome,
} from "./model.ts";

const WX: [number[], string, string][] = [
  [[0], "☀️", "Clear"], [[1, 2], "🌤️", "Mostly clear"], [[3], "☁️", "Overcast"], [[45, 48], "🌫️", "Fog"],
  [[51, 53, 55, 56, 57, 61, 63, 65, 66, 67], "🌧️", "Rain"], [[71, 73, 75, 77, 85, 86], "🌨️", "Snow"], [[80, 81, 82], "🌦️", "Showers"], [[95, 96, 99], "⛈️", "Storms"],
];
export function wx(code: number, isDay: boolean): { icon: string; text: string } {
  const f = WX.find(([codes]) => codes.includes(code));
  if (!f) return { icon: "🌡️", text: "" };
  return { icon: code === 0 && !isDay ? "🌙" : f[1], text: f[2] };
}
const cToF = (c: number) => Math.round(c * 9 / 5 + 32);

/** "Scheduled for Kahului · departs Fri 9:00 am · ~5h 40m flight" (or an ETA while airborne). */
function schedLine(sc: { ap: AirportRef; at: number | null }, here: { lat: number; lon: number }, now: number, gs: number, airborne: boolean): string {
  const name = sc.ap.city || sc.ap.name;
  const tz = Math.round(sc.ap.lon / 15) * 3600;
  if (airborne) return `Scheduled for ${name} · ETA ~${clock(now + flightTimeMs(here.lat, here.lon, sc.ap, gs) - 20 * 60_000, tz)} local`;
  const when = sc.at ? `departs ${new Date(sc.at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })} your time · ` : "";
  return `Scheduled for ${name} · ${when}~${duration(flightTimeMs(here.lat, here.lon, sc.ap))} flight`;
}

export class RadarView {
  readonly el: HTMLElement;
  private globe: Globe;
  private rows: FlapRow[] = [];
  private whereBig = h("b");
  private whereSmall = h("span");
  private estNote = h("div", { class: "est-note", hidden: true }, "Estimated position — the jet is out of receiver range, so this is dead reckoning.");
  private followBtn: HTMLButtonElement;
  private lightCard = h("section", { class: "card text-light", "aria-live": "polite" });
  private detail = h("section", { class: "card" });
  private strip = h("section", { class: "strip" });
  private statusNote = h("div", { class: "status-note", hidden: true });
  private boardFoot = h("div", { class: "board-foot" });
  private silly = 0;
  private lastTarget = "";
  private live: Live | null = null;
  private pfd = new Pfd();
  private profile = new ProfileChart();
  private deckTitle = h("div", { class: "label" });
  private deckNote = h("div", { class: "note" });
  private deck = h("section", { class: "card stack", hidden: true }, h("div", { class: "row", style: "justify-content:space-between" }, this.deckTitle, this.deckNote), this.pfd.el, this.profile.el);
  private lastFix: { t: number; trk: number } | null = null;
  private bank = 0;

  constructor(private go: (tab: string) => void) {
    const globeWrap = h("div", { class: "globe-wrap" });
    this.globe = new Globe(globeWrap);
    this.followBtn = h("button", { class: "chip", "aria-pressed": "true", onclick: () => this.toggleFollow() }, "Follow Sam");
    globeWrap.append(
      this.estNote,
      h("div", { class: "globe-tools" }, this.followBtn),
      h("div", { class: "globe-hud" }, h("div", { class: "where" }, this.whereBig, this.whereSmall)),
    );
    const board = h("section", { class: "board", "aria-label": "Departure board" },
      h("div", { class: "board-head" }, h("span", { class: "label" }, "Samantha · Cabin Crew"), h("span", { class: "label", id: "zulu" }, "")));
    const labels = ["Status", "Location", "Local time", "Next stop"];
    for (const l of labels) {
      const r = new FlapRow(16);
      this.rows.push(r);
      board.append(h("div", { class: "board-row" }, h("span", { class: "label" }, l), r.el));
    }
    board.append(this.boardFoot);
    new ResizeObserver(() => this.fitBoard(board)).observe(board);

    this.el = h("div", { class: "radar" },
      h("div", { class: "col col-globe" }, globeWrap),
      h("div", { class: "col" }, this.lightCard, board, this.statusNote, this.deck, this.detail, this.strip),
    );
    window.setInterval(() => { this.silly++; if (this.live) this.update(this.live); }, 6000);
  }

  private toggleFollow() {
    this.globe.follow = !this.globe.follow;
    this.followBtn.setAttribute("aria-pressed", String(this.globe.follow));
    this.lastTarget = "";
    if (this.live) this.update(this.live);
  }

  private fitBoard(board: HTMLElement) {
    const w = board.clientWidth - 24 - 74 - 8;
    const cw = w >= 460 ? 19 : w >= 330 ? 17 : 15;
    const n = Math.max(10, Math.min(24, Math.floor((w + 2) / (cw + 2))));
    board.style.setProperty("--cw", cw + "px");
    this.rows.forEach((r) => r.resize(n));
  }

  update(live: Live) {
    this.live = live;
    const s = live.snap;
    const now = nowOf(live);
    const sam = s.sam;
    const plane = planeNow(sam, now);
    const where = whereLabel(s, plane);
    const phase = flightPhase(sam);
    const off = offsetNow(s);

    // globe
    const legs = rotationLegs(s);
    const sched = scheduledNext(s);
    const here = plane ?? (sam?.phase === "PARKED" && sam.airport ? sam.airport : null);
    this.globe.set({ now, legs, plane, parked: sam?.phase === "PARKED" ? sam.airport ?? null : null, home: s.settings.home, planned: sched && here ? { from: here, to: sched.ap } : null });
    const focus = plane ?? (sam?.airport ? { lat: sam.airport.lat, lon: sam.airport.lon } : null);
    if (focus && this.globe.follow) {
      const key = `${focus.lat.toFixed(1)},${focus.lon.toFixed(1)}`;
      if (key !== this.lastTarget) {
        this.globe.lookAt(focus.lat, focus.lon, this.lastTarget ? undefined : 1.3);
        this.lastTarget = key;
      }
    }
    this.whereBig.textContent = where.big;
    this.whereSmall.textContent = where.small;
    this.estNote.hidden = sam?.phase !== "DARK";

    // board
    const leg = currentLeg(s);
    const round = openRound(s.rounds, now);
    const bets = round ? s.picks.filter((p) => p.round === round.id).length : 0;
    let status = "STANDING BY", tone: Tone = "hl";
    if (phase === "CLIMB") status = `CLIMBING ${nf(sam!.pos!.alt ?? 0)} FT`;
    else if (phase === "CRUISE") status = `CRUISE ${fl(sam!.pos!.alt)}`;
    else if (phase === "DESCENT") status = `DESCENDING ${fl(sam!.pos!.alt)}`;
    else if (phase === "APPROACH") status = "ON APPROACH";
    else if (phase === "TAXI") status = "TAXIING";
    else if (phase === "DARK") { status = "OUT OF RADAR RANGE"; tone = "stop"; }
    else if (phase === "PARKED") { status = `ON GROUND ${duration(now - sam!.since).toUpperCase()}`; tone = "go"; }
    else if (phase === "CLASSIFIED") { status = "CLASSIFIED"; tone = "stop"; }
    else if (phase === "UNKNOWN") status = "RADAR QUIET";
    const locText = sam?.phase === "PARKED" && sam.airport && !sam.fuzzy ? `${sam.airport.city || sam.airport.name} ${sam.airport.icao}` : where.big;
    const placeForTime = sam?.phase === "PARKED" && sam.airport?.city ? sam.airport.city : "";
    const timeText = `${off.approx ? "~" : ""}${clock(now, off.sec)}${placeForTime ? " " + placeForTime : ""}`;
    let next = "PLACE YOUR BETS";
    if (sam?.phase === "PARKED") next = round ? `?? ${bets} BET${bets === 1 ? "" : "S"} PLACED` : "TBD";
    if (sched) next = `${sched.ap.city || sched.ap.name} ${sched.ap.iata || sched.ap.icao}`;
    if (phase === "CLASSIFIED") next = "CLASSIFIED";
    const texts: [string, Tone][] = [[status, tone], [locText, ""], [timeText, ""], [next, "hl"]];
    texts.forEach(([t, tn], i) => this.rows[i].set(t, tn));
    const z = document.getElementById("zulu");
    if (z) z.textContent = `${clock(now, 0, false)}Z`;
    this.boardFoot.replaceChildren(...[
      h("span", {}, sched && here ? schedLine(sched, here, now, plane ? sam?.pos?.gs ?? 480 : 480, !!plane) : leg?.from && sam?.phase !== "PARKED" ? `From ${leg.from.city || leg.from.icao} · ${duration(now - leg.offAt)} ago` : sam?.lastSeen ? `Last transponder fix ${duration(now - sam.lastSeen)} ago` : ""),
      phase !== "CLASSIFIED" ? h("button", { class: "linkish", onclick: () => this.go("derby") }, round ? "Place a bet →" : "Derby →") : null,
    ].filter((x): x is HTMLElement => !!x));

    // can I text?
    const t = textLight(sam, s.settings, s.stealth, now, off.sec, where.big);
    this.lightCard.replaceChildren(
      h("div", { class: "lamp", "aria-hidden": "true" },
        h("i", { class: t.light === "RED" ? "on r" : "" }), h("i", { class: t.light === "AMBER" ? "on a" : "" }), h("i", { class: t.light === "GREEN" ? "on g" : "" })),
      h("div", {}, h("div", { class: "q" }, "Can I text Sam?"), h("div", { class: "a" }, t.headline), h("div", { class: "d" }, t.detail)),
    );

    this.statusNote.hidden = !s.settings.status;
    this.statusNote.textContent = s.settings.status ? `“${s.settings.status}” — Sam` : "";

    this.updateDeck(s, now);

    // detail card
    if (sam && (sam.phase === "AIR" || sam.phase === "DARK") && sam.pos) this.renderCabin(s, now);
    else if (sam?.phase === "PARKED" && sam.airport) this.renderLayover(s, now);
    else this.detail.replaceChildren(h("div", { class: "label" }, "Standing by"), h("p", { class: "muted" }, sam?.phase === "CLASSIFIED" ? "Sam has gone full secret agent. The radar will be back when she says so." : "No fresh transponder data. Private jets often go quiet on the ground — the board updates the moment she moves."));

    // rotation strip
    const st = stats(s);
    const end = s.settings.rotationEnd;
    this.strip.replaceChildren(
      h("div", { class: "fact" }, h("div", { class: "label" }, "Home in"), h("div", { class: "v" }, end ? countdown(end - now) : "—"), h("div", { class: "s" }, end ? new Date(end).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : "Set in Crew Mode")),
      h("div", { class: "fact" }, h("div", { class: "label" }, "This rotation"), h("div", { class: "v" }, `${nf(st.miles)}`), h("div", { class: "s" }, `miles · ${st.legs} leg${st.legs === 1 ? "" : "s"}`)),
      h("div", { class: "fact" }, h("div", { class: "label" }, "Countries"), h("div", { class: "v" }, String(st.countries.length)), h("div", { class: "s" }, st.countries.map(flag).join(" ") || "—")),
    );
  }

  /** Cockpit instruments + altitude/speed profile while flying; the last flight's profile while parked. */
  private updateDeck(s: Snapshot, now: number) {
    const sam = s.sam;
    const flying = !!sam && (sam.phase === "AIR" || sam.phase === "DARK") && !!sam.pos;
    const leg = flying ? currentLeg(s) : [...s.legs].reverse().find((l) => l.status === "landed" && l.path.length > 1) ?? null;
    this.deck.hidden = !leg || sam?.phase === "CLASSIFIED" || !!sam?.fuzzy;
    if (this.deck.hidden || !leg) return;
    this.pfd.el.hidden = !flying;
    const route = `${leg.from?.iata || leg.from?.icao || "?"} → ${leg.to ? leg.to.iata || leg.to.icao : "?"}`;
    if (flying) {
      const p = sam!.pos!;
      const live = sam!.phase === "AIR";
      if (this.lastFix && p.t !== this.lastFix.t && p.trk !== null) {
        const dt = (p.t - this.lastFix.t) / 1000;
        const dTrk = ((p.trk - this.lastFix.trk + 540) % 360) - 180;
        if (dt >= 5 && dt <= 300) this.bank = bankFrom(dTrk / dt, p.gs ?? 450);
      }
      if (p.trk !== null && (!this.lastFix || p.t !== this.lastFix.t)) this.lastFix = { t: p.t, trk: p.trk };
      const dtMin = live ? Math.min(Math.max(0, now - p.t), 180_000) / 60_000 : 0;
      const alt = Math.max(0, Math.min(51000, (p.alt ?? 0) + (p.vr ?? 0) * dtMin));
      const sched = scheduledNext(s);
      const plane = planeNow(sam, now);
      this.pfd.set({
        gs: p.gs ?? 0, alt, vr: live ? p.vr ?? 0 : 0, trk: p.trk ?? 0, bank: live ? this.bank : 0, lost: !live,
        bug: sched && plane ? bearing(plane.lat, plane.lon, sched.ap.lat, sched.ap.lon) : null,
      });
      this.deckTitle.textContent = `Flight deck · ${route}`;
      this.deckNote.textContent = live ? "Pitch & bank reconstructed from ADS-B · speed is ground speed" : "Out of receiver range — frozen at the last fix";
      this.profile.set(profileOf(leg, { t: live ? now : p.t, alt, gs: p.gs }));
    } else {
      this.deckTitle.textContent = `Last flight · ${route}`;
      this.deckNote.textContent = leg.onAt ? `Landed ${duration(now - leg.onAt)} ago · ${nf(leg.distNm * MI_PER_NM)} mi` : "";
      this.profile.set(profileOf(leg));
    }
  }

  private renderCabin(s: Snapshot, now: number) {
    const sam = s.sam!;
    const p = sam.pos!;
    const alt = p.alt ?? 0;
    const vr = p.vr ?? 0;
    const belt = Math.abs(vr) > 500 || alt < 10000;
    const mph = (p.gs ?? 0) * MI_PER_NM;
    const duty = dutyStart(s);
    const leg = currentLeg(s);
    const gl7t = (sam.type ?? "").toUpperCase() === "GL7T";
    const dark = sam.phase === "DARK";
    this.detail.replaceChildren(
      h("div", { class: "cabin" },
        h("div", { class: "seatbelt" + (belt ? " on" : "") }, svg(ICONS.seatbelt), h("div", {}, h("b", {}, belt ? "Fasten seatbelt" : "Seatbelt sign off"), h("div", { class: "note" }, belt ? (vr > 500 ? "Climbing out — cabin service on hold." : vr < -500 ? "Descending — cabin secured, tray tables up." : "Low altitude — everybody buckled.") : "Smooth cruise. Probably plating something beautiful right now."))),
        h("div", { class: "gauges" },
          h("div", { class: "gauge" }, h("div", { class: "label" }, dark ? "Last altitude" : "Altitude"), h("div", { class: "v" }, nf(alt), h("small", {}, "ft")), h("div", { class: "s" }, `= ${(alt / EVEREST_FT).toFixed(1)} Mount Everests`)),
          h("div", { class: "gauge" }, h("div", { class: "label" }, "Ground speed"), h("div", { class: "v" }, nf(p.gs ?? 0), h("small", {}, "kt")), h("div", { class: "s" }, `${nf(mph)} mph ≈ ${sillySpeed(mph, this.silly)}`)),
          h("div", { class: "gauge" }, h("div", { class: "label" }, "Outside air"), h("div", { class: "v" }, `${Math.round(isaTempC(alt))}°`, h("small", {}, "C")), h("div", { class: "s" }, `${cToF(isaTempC(alt))}°F out there (standard atmosphere)`)),
          gl7t
            ? h("div", { class: "gauge" }, h("div", { class: "label" }, "Cabin altitude"), h("div", { class: "v" }, `≈${nf(Math.round(gl7tCabinAlt(alt) / 100) * 100)}`, h("small", {}, "ft")), h("div", { class: "s" }, "Approx. — the Global 7500 keeps it Aspen-level up here"))
            : h("div", { class: "gauge" }, h("div", { class: "label" }, "Time aloft"), h("div", { class: "v" }, leg ? duration(now - leg.offAt) : "—"), h("div", { class: "s" }, leg?.from ? `since ${leg.from.city || leg.from.icao}` : "")),
          h("div", { class: "gauge" }, h("div", { class: "label" }, "Est. duty day"), h("div", { class: "v" }, duty ? duration(now - duty) : "—"), h("div", { class: "s" }, "Estimate: report time ≈ 1 h before first takeoff")),
          h("div", { class: "gauge" }, h("div", { class: "label" }, "From home"), h("div", { class: "v" }, nf(distanceFromHome(s, p.lat, p.lon)), h("small", {}, "mi")), h("div", { class: "s" }, `as the crow flies from ${s.settings.home.name}`)),
        ),
      ),
    );
  }

  private renderLayover(s: Snapshot, now: number) {
    const sam = s.sam!;
    const a = sam.airport!;
    const off = offsetNow(s);
    const w = sam.weather;
    const diffH = (off.sec - viewerOffsetSec()) / 3600;
    const diffText = diffH === 0 ? "Same time as you" : `${Math.abs(diffH)} hr${Math.abs(diffH) === 1 ? "" : "s"} ${diffH > 0 ? "ahead of" : "behind"} you`;
    let sky: { label: string; v: string; s: string } = { label: "Sky", v: "—", s: "" };
    if (w && w.sunset > 0) {
      const toRise = w.sunrise - now, toSet = w.sunset - now, toRise2 = w.sunrise + 86_400_000 - now;
      if (toRise > 0) sky = { label: "Sunrise in", v: duration(toRise), s: `at ${clock(w.sunrise, off.sec)}` };
      else if (toSet > 0) sky = { label: "Sunset in", v: duration(toSet), s: `at ${clock(w.sunset, off.sec)}` };
      else if (toRise2 > 0) sky = { label: "Sunrise in", v: duration(toRise2), s: `at ${clock(w.sunrise + 86_400_000, off.sec)}` };
    }
    const cw = w ? wx(w.code, w.isDay) : null;
    const fuzzy = !!sam.fuzzy;
    this.detail.replaceChildren(
      h("div", { class: "layover" },
        h("div", { class: "label" }, "Layover"),
        h("div", { class: "city" }, fuzzy ? countryName(a.cc) : (a.city || a.name)),
        h("div", { class: "codes" }, `${flag(a.cc)}  ${fuzzy ? "Fuzzy mode — exact spot hidden" : `${a.icao}${a.iata ? " · " + a.iata : ""} · ${countryName(a.cc)}`}`),
        (() => {
          const sc = scheduledNext(s);
          return sc ? h("div", { class: "status-note", style: "margin-top:12px;font-style:normal" },
            `Next up: ${flag(sc.ap.cc)} ${sc.ap.city || sc.ap.name} (${sc.ap.iata || sc.ap.icao}) — scheduled${sc.at ? `, departs ${new Date(sc.at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })} your time` : ""}.`) : null;
        })(),
        h("div", { class: "facts" },
          h("div", { class: "fact" }, h("div", { class: "label" }, "Her time"), h("div", { class: "v" }, `${off.approx ? "~" : ""}${clock(now, off.sec)}`), h("div", { class: "s" }, diffText)),
          h("div", { class: "fact" }, h("div", { class: "label" }, "Weather"), h("div", { class: "v" }, cw ? `${cw.icon} ${cToF(w!.tempC)}°F` : "—"), h("div", { class: "s" }, w ? `${w.tempC}°C · ${cw!.text}` : "No reading yet")),
          h("div", { class: "fact" }, h("div", { class: "label" }, "On the ground"), h("div", { class: "v" }, duration(now - sam.since)), h("div", { class: "s" }, `landed ${clock(sam.since, off.sec)} local`)),
          h("div", { class: "fact" }, h("div", { class: "label" }, sky.label), h("div", { class: "v" }, sky.v), h("div", { class: "s" }, sky.s)),
        ),
      ),
    );
  }
}
