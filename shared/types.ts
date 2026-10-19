/** One position report (UTC epoch ms). alt in feet (null = unknown), gs knots, trk degrees, vr ft/min. */
export interface Pt {
  t: number;
  lat: number;
  lon: number;
  alt: number | null;
  gnd: boolean;
  gs: number | null;
  trk: number | null;
  vr: number | null;
}

export interface AirportRef {
  icao: string;
  iata: string;
  name: string;
  city: string;
  cc: string;
  lat: number;
  lon: number;
}

export type LegStatus = "enroute" | "landed" | "lost";

/** path rows: [lat, lon, altitude in hundreds of feet, minutes since offAt] */
export type PathRow = [number, number, number, number];

export interface Leg {
  id: string;
  from: AirportRef | null;
  to: AirportRef | null;
  offAt: number;
  onAt: number | null;
  status: LegStatus;
  maxAlt: number;
  distNm: number;
  /** true when part of the leg was inferred across a coverage gap */
  gap: boolean;
  path: PathRow[];
  /** destination UTC offset in seconds, when known */
  toTz?: number | null;
}

export type Phase = "AIR" | "DARK" | "PARKED" | "UNKNOWN" | "CLASSIFIED";

export interface Weather {
  tempC: number;
  code: number;
  isDay: boolean;
  sunrise: number;
  sunset: number;
  utcOffsetSec: number;
  tz: string;
  at: number;
}

export interface SamState {
  phase: Phase;
  /** last real position */
  pos?: { lat: number; lon: number; alt: number | null; gs: number | null; trk: number | null; vr: number | null; t: number };
  /** dead-reckoned estimate while DARK */
  est?: { lat: number; lon: number; radiusNm: number; t: number };
  airport?: AirportRef | null;
  since: number;
  legId?: string | null;
  type?: string | null;
  weather?: Weather | null;
  lastSeen: number;
  fuzzy?: boolean;
}

export type Stealth = "OFF" | "FUZZY" | "FULL";

/** A destination Josh or Sam already knows about ("she's scheduled for Maui"). */
export interface Scheduled {
  icao: string;
  /** planned departure, when known */
  at: number | null;
  /** when it was set; landing there after this clears it */
  setAt: number;
}

export interface PublicSettings {
  dnd: boolean;
  dndMsg: string;
  status: string;
  rotationStart: number;
  rotationEnd: number | null;
  home: { name: string; lat: number; lon: number };
  scheduled?: Scheduled | null;
  /** "When is she back at …?" bet: target airport and when betting opened */
  backBet?: { icao: string; since: number } | null;
}

export interface Pick {
  id: string;
  round: string;
  who: string;
  icao: string;
  at: number;
  insider: boolean;
  /** homecoming bet: guessed landing day (days since 1970-01-01, destination local date) */
  guessDay?: number | null;
}

export interface Mail {
  id: string;
  who: string;
  /** null while sealed */
  body: string | null;
  stamp: string;
  reelOk: boolean;
  at: number;
  hidden?: boolean;
  deliveredAt: number | null;
  deliveredTo: AirportRef | null;
  deliveredTz: number | null;
}

export interface Round {
  id: string;
  /** airport Sam was parked at when the round opened */
  from: AirportRef | null;
  openedAt: number;
  /** null while she is still parked */
  closesAt: number | null;
  /** set once the next leg lands */
  answer: AirportRef | null;
}

/** Sam's change request, typed in Crew Mode and handled by Claude. */
export interface ChangeRequest { id: number | string; body: string; at: number; status: "new" | "working" | "done" | "declined"; reply: string | null }

export interface Snapshot {
  v: number;
  now: number;
  stealth: Stealth;
  sam: SamState | null;
  legs: Leg[];
  settings: PublicSettings;
  picks: Pick[];
  mail: Mail[];
  rounds: Round[];
  admin?: boolean;
  demo?: boolean;
  /** crew only */
  requests?: ChangeRequest[];
}
