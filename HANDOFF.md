# Sam Radar — handoff to Samantha

Hi Sam. This folder is the whole app: the website, the tracker that follows the jet, and your settings. Everything runs on two free accounts (GitHub and Netlify) plus your Claude. Give this folder to Claude and it does the setup; you only click "sign up" and "approve" a few times.

---

## What it is (30 seconds)

- **The tracker** runs inside Netlify every 2 minutes: it checks the free public flight feed (adsb.lol) for your jet, works out takeoffs, landings and ocean gaps, grabs weather and local time, and sends phone alerts (ntfy).
- **The website** (one page): globe, departure board, "Can I text Sam?" light, flight deck instruments, Derby bets, Landing Mail, the Rotation Reel, Crew Mode and your private Layover Guide. Friends get in with a passcode.
- **Crew Mode** (the sliders icon, your PIN): stealth levels, Do Not Disturb, status line, which jet you're on, rotation calendar, the Ask-Claude-for-a-change box.
- **Layover Guide** (the compass icon, after your PIN): a little page for each place the jet goes, researched for you.

## Setup — do these in order

1. **Get the secrets from Josh:** the friends passcode, the Crew PIN, the alert topic and the request topic. Reusing them keeps everyone's links and alerts working.
2. **Create a free GitHub account** at github.com, then a new **private** repository named `sam-radar`, empty (no README).
3. **Create a free Netlify account** at netlify.com with "Sign up with GitHub".
4. **In claude.ai Settings → Connectors, add GitHub** and allow the `sam-radar` repo.
5. **Open claude.ai/code, start a session on `sam-radar`, attach this folder's zip and paste:**

   > Unzip this into the repo, commit and push to main. Then read HANDOFF.md and finish the setup for me step by step, asking before anything that costs money. Secrets: passcode ___, PIN ___, alert topic ___, request topic ___.

   Claude pushes the code and tells you when it's done.
6. **Connect Netlify to the repo:** on app.netlify.com choose *Add new project → Import from GitHub → sam-radar*. Keep the build settings it finds (they come from `netlify.toml`). Click *Deploy*. Rename the site to something you like.
7. **Add the four secrets to the site:** Netlify → the site → *Project configuration → Environment variables → Add a variable*, one at a time: `FRIENDS_PASS`, `ADMIN_PIN`, `NTFY_TOPIC`, `REQUEST_TOPIC`. Then *Deploys → Trigger deploy*.
8. **Wait ~5 minutes**, open the site, type the passcode. The radar wakes up on its own; the last 30 days of flights fill in over the next half hour.
9. **Phone alerts:** install the free **ntfy** app, subscribe to the alert topic (wheels up / down) and the request topic (your change requests, for whoever handles them).
10. **Share:** friends open `https://<your-site>/#pass=<passcode>` once; the phone remembers it.
11. **Layover research:** in claude.ai, create a scheduled task that runs every 6 hours with the text in `RESEARCH_TASK.md`, with your site's address in it.
12. **Tell Josh you're live.**

## Making changes later

- **Settings** (plane switch, Do Not Disturb, status, stealth, dates): Crew Mode on the page. The rotation calendar for the year is already loaded; replace it there when it changes.
- **Anything else:** type it into **Ask Claude for a change** in Crew Mode. Then open claude.ai/code on `sam-radar` and say "do my requests". Claude builds it, tests it, pushes it; Netlify publishes it in about a minute and your box shows "Done".

Where things are:

| Folder | What |
|---|---|
| `web/src` | the website |
| `server` | the tracker and the API (runs as Netlify functions) |
| `netlify/functions` | the two function entry points: `api` and the 2-minute `poll` |
| `shared` | logic used by both (legs, scoring, geo math) |
| `seed` | your rotation calendar |
| `data` | airport and country lists |
| `tests` | `npx vitest run` — flight detection, scoring, the whole backend on a simulated rotation |

Good to know: private jets drop off the free receivers over oceans and sometimes on the ground; the app shows an estimate and says so. The tail number never appears on the public page; Fuzzy/Classified stealth are enforced on the server.
