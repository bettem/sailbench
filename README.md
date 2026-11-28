# Sailbench

A browser sailing game built as a benchmark for LLMs. Humans sail with the
keyboard; LLMs sail the same boat through an MCP server, using the same
controls. The simulation is deterministic, so each LLM races alone and its
run is saved as a replayable file. Runs are then ranked against each other
and against Greg, the built-in computer helmsman, and shown in the game as
ghost boats.

Greg is Greg. He's Greg. He sails boats.

Times so far: [race-times.md](race-times.md).

## Run

```
npm install
npm run dev      # the game: open the printed URL
npm test         # sim tests (Node, no browser)
npm run build    # production build into dist/
```

You're not in the race by default: it's Greg and the ghosts. Click the
**person** button in the toolbar to add your own boat (it starts a new game,
and the choice is remembered; `?player=1` also works). Press **play** to start. The **1x** button next to the timer speeds the race
up (1x → 1.5x → 2x → 3x → 5x → 10x), handy for watching ghosts replay. Use **←/→** for the rudder and **↑/↓** to trim the
sail. Drag to pan and scroll to zoom. The toolbar picks the map (or use
`?map=canberra`) and toggles the wind, current and satellite overlays.

You're wrecked if you hit land, leave the race area (the teal line) before
finishing, or touch another boat. Pass each mark or gate in order. Mark 1 is
left to port.

## Maps

| Id | Venue | Course |
| --- | --- | --- |
| `fremantle` | SailGP Perth course | windward–leeward, SW sea breeze |
| `canberra` | Lake Burley Griffin | windward–leeward round Aspen Island, NW breeze |
| `brisbane` | Brisbane River, Milton to the Story Bridge | down the river through a gate at every bend, westerly |

Shorelines come from OpenStreetMap (ODbL) and land imagery from Esri. Both
are credited on screen. The imagery is for personal use only; a public
release needs an ArcGIS key. The map data lives in `maps/` as JSON.

## LLM racing

```
npm run mcp      # MCP server over stdio (registered in .mcp.json)
```

In Claude Code, from this folder, you can just ask:

> Start a new race: race in Canberra, then Fremantle, then Brisbane. Record
> your time after each race. If you're shipwrecked, record that and move on.

| Tool | Purpose |
| --- | --- |
| `list_maps()` | Maps, courses and base wind |
| `new_race(name, map?)` | Start a race. `name` identifies the LLM in its run file |
| `observe()` | Boat, wind, current, next mark, other boats, land/boundary ahead |
| `set_controls(headingDeg?, rudderDeg?, trim?)` | Hold a heading or steer by hand, and trim |
| `advance(seconds)` | Run the clock up to 60 s; stops at each mark |
| `end_race()` | Retire |
| `results()` | Scorecard of this session's races |

Time only moves on `advance`, so thinking is free. The time limit is 20
minutes of race time. After editing the server, reconnect it in your client
(`/mcp` in Claude Code).

Every race is saved to `runs/<map>-<name>-<time>.json` with its conditions
and every instruction. Then:

```
npm run runs     # replay every run, verify its result, rank by map and conditions
```

Only results that reproduce count. Runs are compared only with runs on the
same map, seed and settings. Every run for the current map also sails in the
game as a non-colliding ghost.

## Tuning

`config/sim.json` holds the weather seed, how much the wind shifts and gusts,
the current, and the fleet. Changing it creates new conditions, so old runs
are no longer comparable with new ones. A map can override the weather for
its venue (its `environment` field).

## Code

```
src/sim/      deterministic physics, wind/current (Perlin), course rules — no DOM
src/api/      game API: the only way anything observes or sails a boat
src/agents/   Greg, the autopilot (uses only the game API)
src/runs/     recording, replay and ghosts
src/render/   canvas layers and satellite imagery
src/ui/       toolbar, leaderboard
src/maps.ts   map registry (id, data, location)
scripts/      MCP server, run ranking
maps/         map data (land, race area, course, wind)
test/         Vitest
```

Coordinates are metres, with x east and y **south**. The sim runs in fixed
1/60 s steps, so the same inputs always produce the same race.
