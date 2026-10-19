import type { Config } from "@netlify/functions";
import { poll } from "../../server/poll.ts";
import { blobStore } from "../../server/blobs.ts";
import { envFrom } from "../../server/store.ts";
import airports from "../../data/airports.json";
import type { AirportRow } from "../../shared/airports.ts";
import { SAM_ICS } from "../../seed/sam-schedule.ts";

export default async () => {
  const { log } = await poll({ store: blobStore(), env: envFrom(process.env), airports: airports as AirportRow[], seedIcs: SAM_ICS });
  console.log(log.join(" | "));
  return new Response(JSON.stringify({ log }), { headers: { "content-type": "application/json" } });
};

export const config: Config = { schedule: "*/2 * * * *" };
