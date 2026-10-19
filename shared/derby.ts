import type { AirportRef, Pick, Round } from "./types.ts";
import { distNm } from "./geo.ts";

export const KM_PER_NM = 1.852;

export interface Scored {
  pick: Pick;
  km: number;
  points: number;
  exact: boolean;
}

/** 1000·e^(−km/800), +500 for the exact airport, +250 within 40 km. */
export function score(km: number, exact: boolean): number {
  return Math.round(1000 * Math.exp(-km / 800)) + (exact ? 500 : km <= 40 ? 250 : 0);
}

export function scoreRound(round: Round, picks: Pick[], lookup: (icao: string) => AirportRef | null): Scored[] {
  if (!round.answer) return [];
  const ans = round.answer;
  return picks
    .filter((p) => p.round === round.id)
    .map((p) => {
      const ap = lookup(p.icao);
      const km = ap ? distNm(ap.lat, ap.lon, ans.lat, ans.lon) * KM_PER_NM : 20000;
      const exact = p.icao === ans.icao;
      return { pick: p, km, exact, points: score(km, exact) };
    })
    .sort((a, b) => b.points - a.points || a.pick.at - b.pick.at);
}

export interface Standing {
  who: string;
  points: number;
  rounds: number;
  wins: number;
  exacts: number;
}

/** Season leaderboard. Sam's "insider trading" picks are shown but never ranked. */
export function leaderboard(rounds: Round[], picks: Pick[], lookup: (icao: string) => AirportRef | null): Standing[] {
  const table = new Map<string, Standing>();
  for (const r of rounds) {
    const scored = scoreRound(r, picks, lookup).filter((s) => !s.pick.insider);
    scored.forEach((s, i) => {
      const key = s.pick.who.trim().toLowerCase();
      const row = table.get(key) ?? { who: s.pick.who, points: 0, rounds: 0, wins: 0, exacts: 0 };
      row.points += s.points;
      row.rounds += 1;
      if (i === 0) row.wins += 1;
      if (s.exact) row.exacts += 1;
      table.set(key, row);
    });
  }
  return [...table.values()].sort((a, b) => b.points - a.points || b.wins - a.wins);
}

export const DAY_MS = 86_400_000;

/** Local calendar day (days since epoch) of an instant, for a UTC offset in seconds. */
export function localDay(ms: number, offsetSec: number): number {
  return Math.floor((ms + offsetSec * 1000) / DAY_MS);
}

/** Homecoming bet: exact day 1,000 points, halved for every day off. Closest first; ties go to whoever called it earlier. */
export function scoreBack(picks: Pick[], answerDay: number): { pick: Pick; off: number; points: number }[] {
  return picks
    .filter((p) => typeof p.guessDay === "number")
    .map((p) => {
      const off = Math.abs((p.guessDay as number) - answerDay);
      return { pick: p, off, points: Math.round(1000 / 2 ** off) };
    })
    .sort((a, b) => a.off - b.off || a.pick.at - b.pick.at);
}
