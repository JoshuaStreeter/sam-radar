/** Sam's rotation calendar: an .ics of "on rotation" blocks, possibly repeating (RRULE weekly, every N weeks). */

export interface RotationBlock { start: number; end: number }

const DAY = 86_400_000;

function icsDate(v: string): number | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?Z?)?/.exec(v.trim());
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
}

/** Expand every VEVENT (with its RRULE, weekly only) into date blocks, up to two years out. */
export function parseIcs(text: string, now = Date.now()): RotationBlock[] {
  const out: RotationBlock[] = [];
  const lines = text.replace(/\r\n[ \t]/g, "").split(/\r?\n/);
  let ev: Record<string, string> | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") { ev = {}; continue; }
    if (line === "END:VEVENT" && ev) {
      const start = icsDate(ev.DTSTART ?? "");
      const end = icsDate(ev.DTEND ?? "") ?? (start !== null ? start + DAY : null);
      if (start !== null && end !== null && end > start) {
        const rule = Object.fromEntries((ev.RRULE ?? "").split(";").filter(Boolean).map((p) => p.split("=") as [string, string]));
        const len = end - start;
        if (rule.FREQ === "WEEKLY") {
          const step = Math.max(1, Number(rule.INTERVAL ?? 1)) * 7 * DAY;
          const until = rule.UNTIL ? icsDate(rule.UNTIL)! + DAY : now + 2 * 365 * DAY;
          const count = rule.COUNT ? Number(rule.COUNT) : Infinity;
          for (let t = start, i = 0; t < until && i < count && i < 200; t += step, i++) out.push({ start: t, end: t + len });
        } else if (!rule.FREQ) {
          out.push({ start, end });
        }
      }
      ev = null;
      continue;
    }
    if (!ev) continue;
    const i = line.indexOf(":");
    if (i < 0) continue;
    ev[line.slice(0, i).split(";")[0]] = line.slice(i + 1);
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Where today falls: the block she's in (or the last one ended) and the next one. */
export function rotationNow(blocks: RotationBlock[], now: number): { current: RotationBlock | null; next: RotationBlock | null; last: RotationBlock | null } {
  const current = blocks.find((b) => b.start <= now && now < b.end) ?? null;
  const next = blocks.find((b) => b.start > now) ?? null;
  const last = [...blocks].reverse().find((b) => b.end <= now) ?? null;
  return { current, next, last };
}
