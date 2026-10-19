# Sam Radar
Where in the world is Sam? Live radar for Samantha's rotation: globe with day/night and contrails, split-flap departure board, "Can I text Sam?" light, cabin panel, layover card, Destination Derby, Landing Mail, auto postcards, stats and a one-tap Rotation Reel video. See CLAUDE.md for architecture and DECISIONS.md for trade-offs.

- Build: `npm i && node scripts/build.mjs` → `dist/index.html` (drop onto any static host) and `dist/sam-radar-artifact.html`.
- Test: `npx vitest run`; visual QA: `node scripts/qa.mjs`.
- Demo: open with `?demo=1` or tap "Demo".
