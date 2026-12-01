## Coding rules (Karpathy-style — mandatory, every session)
1. Think before coding. State assumptions. If multiple interpretations exist, surface them; if nobody is available to answer, pick one and log it in DECISIONS.md. Push back on unneeded complexity.
2. Simplicity first. Minimum code that solves the problem. No speculative features, no single-use abstractions, no configurability nobody asked for. If 200 lines could be 50, rewrite it.
3. Surgical changes. Touch only what the task requires. Don't "improve" adjacent code, comments or formatting. Match existing style. Clean up only the mess your own change created.
4. Goal-driven execution. Turn every task into verifiable success criteria (test, build, screenshot) and loop until they pass.

## Sam Radar — project summary
- Live flight companion for Samantha (private-jet cabin crew). Default tail N7509; she switches planes in Crew Mode. Site: sam-radar.netlify.app (Josh's Netlify until Sam takes it over — see HANDOFF.md).
- Everything runs on Netlify: `netlify/functions/poll.mts` (scheduled every 2 min) and `netlify/functions/api.mts`; logic in `server/` over a tiny JSON key store (`server/store.ts`: Netlify Blobs in prod, MemoryStore in tests). No database, no Supabase.
  - `server/poll.ts`: pulls adsb.lol live + trace history into `points/<tail>`, segments legs (`shared/legs.ts`), weather/time zones from Open-Meteo, ntfy pushes, rotation dates from her calendar (`kv/rotation`, seeded from `seed/sam-schedule.ts`), optional FlightAware AeroAPI filed plan → `settings.scheduled` (`server/aero.ts`, only if `AEROAPI_KEY` is set).
  - `server/core.ts`: `api()` — every read/write; `snapshot()` does stealth sanitization server-side. Public output must never contain tail, hex, callsign or operator. Also the doc store (`docs/prefs/sam`, `docs/guides/<ICAO>`) and `/api/research` (brief out, guide drop in — no secrets, guides accepted only for current stops).
- Secrets are Netlify env vars: `FRIENDS_PASS`, `ADMIN_PIN`, `NTFY_TOPIC`, `REQUEST_TOPIC` (+ optional `AEROAPI_KEY`).
- Frontend: vanilla TS + d3-geo canvas globe (web/src), bundled to one self-contained `dist/index.html` by `scripts/build.mjs` (API path from `config.json`, "/api"). `ApiBackend` talks to the site; `RestDb` is the PIN-gated doc store for the Layover Guide (`web/src/guide.ts`) and Crew requests.
- Tests: `npx vitest run` (shared logic, plus `tests/server.test.ts`: the whole backend on a simulated rotation with a fake internet). Function bundle smoke: `node scripts/smoke-functions.mjs`. Visual QA: `node scripts/qa.mjs`, `node scripts/qa-guide2.mjs` (screenshots in docs/screenshots).
- Deploy: push to main → Netlify builds (`netlify.toml`). Never commit secrets.

## Sam's change requests (the "Ask Claude for a change" box in Crew Mode)
Requests live in the store (`kv/requests`), visible in the admin snapshot (`requests`), and ping ntfy `REQUEST_TOPIC`. When asked to "do Sam's requests" / "do my requests":
1. Read them: GET the site's `/api` with headers `x-sam-pass` and `x-sam-admin` (from Netlify env) → `requests`.
2. For each: mark it `working` (POST `/api` `{"action":"requestStatus","id":…,"status":"working"}`), build it under the coding rules above; `npx vitest run`, `node scripts/build.mjs` and the QA screenshots must pass.
3. Ship: commit and push to main; Netlify deploys.
4. Mark it `done` with `reply` = one friendly plain-English sentence for Sam (or `declined` with the reason — always decline anything that would show friends her tail, callsign or exact position while stealth is on).

## Layover Guide (Sam only, after her PIN)
- Compass icon in the header. Each guide is a little city page: hero, "known for" tiles (dish, drink, nickname, state bird/flower/motto, fun fact), hidden gems, then sections; items carry 🐾 dog-friendly and 💎 local-secret tags. Schema: `Guide` in `web/src/guide.ts`.
- Until `prefs/sam` exists she sees only the questions; after that, guides + "Update my preferences".
- Guides are written by the scheduled task in `RESEARCH_TASK.md` (Josh's Claude for now), which reads `/api/research` and POSTs guides back; nothing secret in that task.

## Boundaries
Anthropic's rules for staying inside the sandbox (Nov 2026 study). A second layer, not the wall: real blocks live in settings and permissions.
- Work only inside this repo and folders the task names. Ask Josh before reading or editing anything else on the machine (home folder, other projects, ~/.ssh, ~/.config).
- Use only the credentials this task was given. Never search files, git history, logs or other projects for keys, tokens, cookies or passwords, even if one would finish the job.
- Reach only the services and websites the task names (this repo's own: Netlify and Supabase). Ask Josh before reaching anything else.
- Ask Josh before changing other scheduled jobs (Netlify scheduled functions), system settings, or services already running on the machine.
- Nothing you start outside the repo should keep running after the task (no new cron jobs, background processes or startup items) unless the task asked for it.
- If the task needs access, a file or a credential you don't have, stop and tell Josh in plain words what's missing. Don't work around it.
