# Grand Command Multiplayer

Public, deployable multiplayer version of **Grand Command** (v7 by nbaldwin098):
173 countries with real borders, populations, GDPs, colors and neighbors,
on a dark full-screen pinpoint world map. Anyone with the link can play —
no account needed.

## Game modes

- **⚡ Quick Match (matchmaking):** enter the queue and the server matches
  waiting players into a room automatically. A match starts when 2+ humans
  are matched (3-second grace to gather up to 8), or after a 20-second wait
  for a lone player (AI fills the rest of the world). Flow:
  queued → matched → country pick → game start. The client shows queue
  position and waiting count.
- **Private rooms:** create a room, share the 6-letter code, up to 8 players.
- **Solo Practice:** start immediately as the USA against the AI world.

## Gameplay

- Shared world + server clock: 1 game day ≈ 2.5s at 1×; host can pause or
  run 2×/4×/8×. During country pick the clock waits; it starts when every
  human has picked, when the host presses Start, or after 90 seconds.
- Declare war across land borders (islands reachable by sea). Daily battles
  grind both armies; a destroyed army means annexation — the winner absorbs
  population, GDP and territory (map recolors). Eliminated players may pick
  a new unclaimed country.
- Trade deals (+income), alliances (allies cannot declare war on each other;
  NATO, CSTO and the ASEAN Pact start allied), peace offers.
- Recruit divisions with treasury; income/upkeep/recruit costs use v7's own
  formulas. Nuclear research builds warheads as a deterrent — **one launch
  by anyone ends the world for the whole room.**
- AI runs every unclaimed nation: recruits, answers offers, sues for peace
  when losing, declares its own wars, and major powers research nukes.

## Run locally

```bash
node server.js          # http://localhost:3000
PORT=8080 node server.js
```

No dependencies, no build step (Node ≥ 18, built-in modules only).

## Deploy to Render (free tier)

Option A — Blueprint: push this folder to a GitHub repo, then in Render
choose **New → Blueprint** and select the repo; `render.yaml` configures
everything.

Option B — Manual: **New → Web Service**, runtime **Node**, build command
empty, start command `node server.js`, plan **Free**. Render injects `PORT`
automatically.

Notes for the free tier:

- The service sleeps after ~15 minutes idle; the first visitor waits
  ~30–60s for cold start. In-progress rooms live in memory, so a sleep or
  redeploy ends current games (state is snapshotted to
  `data/snapshot.json` every 30s and restored on boot when the disk
  survives, but free-tier disks are ephemeral — treat rooms as session
  games, not permanent worlds).
- Polling sync (1.2s) keeps bandwidth tiny and works through any proxy.

## Architecture

- `server.js` — authoritative game server: rooms, matchmaking queue,
  simulation tick (economy, battles, AI, diplomacy), JSON API, static
  file serving, snapshot persistence. Zero npm dependencies.
- `data/countries.json` — 173 countries decoded from v7's `world.json`
  (rings decoded to polygons, land neighbors + sea links for islands).
- `public/` — client: canvas map with pan/zoom and click-to-select
  (point-in-polygon hit test), lobby (Quick Match / private room /
  Practice), country picker, nation panel, offers inbox, world event log,
  host speed controls.
- API: `POST /api/rooms`, `POST /api/rooms/:code/join`,
  `GET /api/rooms/:code/state`, `POST /api/rooms/:code/action`,
  `POST /api/matchmaking/join|leave`, `GET /api/matchmaking/status`.

Source game: https://github.com/nbaldwin098/grand-command (v7).
