# Grand Command v7 — Multiplayer

Nicholas's v7 game, unchanged, with a multiplayer layer added around it.

## What changed in his files

Nothing. Every file from `nbaldwin098/grand-command` (`index.html`, `css/`, `js/`,
`data/world.json`, `v1.html`, `v2.html`, `v3/`, `v4/`, `README.md`) is byte-identical
to the repo. The server injects one extra script tag into `index.html` **at serve
time only**; the file on disk is untouched.

Added files (all new):

- `server.js` — static file server + rooms/matchmaking/snapshot/action APIs (Node, no dependencies)
- `mp.js` — the multiplayer client layer (lobby, sync, order relay)
- `package.json`, `render.yaml` — deployment config (`node server.js`)

## How it works

- **Host-authoritative.** The host's browser runs Nicholas's simulation exactly as
  written. Guests pause their local sim (his frame loop skips sim when paused) and
  render the shared world.
- **Sync.** The host sends a full snapshot in his own save format every game day and
  after orders; guests apply it with his save loader and repaint. Between snapshots,
  lightweight position updates (every 400 ms) plus his own movement code keep armies,
  ships, and wings gliding smoothly.
- **Orders.** A guest's clicks on his real controls (recruit, build, research, market,
  diplomacy, war, map taps, sliders) are captured and sent to the host, which runs
  them through his action code as that guest's nation, then broadcasts the result.
  The host's order of execution resolves conflicts.
- **Seats.** Players pick countries on his real pick screen. Human nations have
  `ai=false` on the host; everyone else is his AI. Late joiners spectate until they
  pick a free country. If your country is wiped out or its government falls, you
  pick a new one with his repick flow.
- **Rooms.** 6-letter codes, up to 8 humans. Quick Match pairs waiting players
  (a lone player starts solo vs AI after 20 seconds).
- **Host migration.** If the host disconnects for 20+ seconds, the next player takes
  over running the world from the last shared state.
- **Market portfolios** are kept per player (his save format has one shared
  portfolio; the layer swaps each player's in and out around their trades).

## Run it

```
node server.js        # PORT env var optional, default 3000
```

Open the page, create a room or Quick Match, pick your country on the map, press
"Lead". The host presses Start when everyone is seated (Quick Match starts on its
own once everyone has picked).

## Known limits (honest list)

- His event system (peace demands, alliance offers, aid requests, story events) is
  written for a single human (`G.me`). In multiplayer those events fire for the
  host. Guests get the world consequences plus toasts derived from world changes
  (wars declared on them, provinces lost, research finished, elections, economy
  shifts, battle results), but they do not receive their own peace-demand/alliance
  offer popups. Guest-initiated diplomacy (justify, declare, ally, NAP, trade,
  sanctions, bases) all works.
- Host speed controls the game for everyone (guests cannot change speed/pause).
  The world keeps running while the host reads panels; it pauses while the host
  answers an event popup, exactly like single-player.
- If the host's connection drops mid-day, orders sent during the outage can be
  lost; the world resumes from the last shared snapshot under the new host.
- Randomness is the host's (his RNG is not serialized), so after a host migration
  the world's dice roll differently than they would have — the world state itself
  is preserved.
- Rooms live in server memory; a server restart ends all rooms (Render free tier
  restarts on deploy/sleep). Start a new room after a restart.
- His save/continue (localStorage) is single-player only; in a room, "New game"
  and "Load" are disabled — leave the room to start over.
- Sound effects play on the machine that caused them; guests hear their own
  actions' feedback via result toasts, not host audio.
