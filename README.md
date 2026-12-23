# Landing Shadow

**GRID tells you where utility was cast. Landing Shadow shows where it probably landed — and whether your clear route survives it.**

Category 1 (VALORANT Tactical Scouting / Utility Placement) prototype for the
Cloud9 × JetBrains "Sky's The Limit" 2026 hackathon.

**Live demo:** https://cakraegg.github.io/landing-shadow/

## Run it

Zero dependencies. Serve the folder (ES modules need http, not file://):

```bash
cd landing-shadow
python3 -m http.server 8000
# open http://localhost:8000
```

Tests:

```bash
node --test logic.test.js
```

## How it works

- The GRID feed records *that* an ability was used; the official ability
  supplement adds the caster's 3D position, aim direction, and velocity at
  the cast moment, joinable on `grid_event_id`, with map/round/agent/side in
  the feed's full state.
- **Landing locations are not provided by any feed.** Landing Shadow models
  each ability class with an explicit throw/placement prior (range + cone
  half-angle, stretched by aim pitch) and renders a probability cone with
  visible uncertainty — never a claimed exact landing point.
- Casts are aggregated into anonymized clusters (class + spatial bin). The
  round objective is stated on the page: clear from spawn to site A with
  a route that survives the inferred landing zone. This is a tactical
  coach prototype with tiered risk missions (levels, points, and a
  display-only round timer) — not an avatar game.
- The coach picks a cluster (the selected cluster always renders on top,
  so overlapping neighbours never hide it), sees its landing shadow, draws
  a clear route, and gets a graded 0–100 risk score — cone exposure, a
  heat falloff around the inferred landing centre, closest approach, and
  evidence count — plus per-segment feedback (safe / caution / danger).
- Schematic corridors and wall blocks are explicit geometry: a manual
  segment crossing a wall or leaving the walkable corridors is flagged
  invalid and never scored as safe. Routes must start at spawn; the
  straight/flank presets pathfind spawn → site A inside the corridors
  (straight via the inferred landing centre, flank minimising heat).
  On the largest cluster (recon-1, 27 casts) the straight preset scores
  41 (Risky) against the flank's 1 (Probably safe); across all 48
  clusters straight presets score 9–56 and flank presets 0–31.
- Interaction is split into explicit **Select cluster** / **Draw route**
  modes with a single map click handler (clusters never receive clicks),
  so draw-mode clicks always add route points — even exactly on a
  cluster; this contract is unit-tested. Changing the class filter
  never silently swaps the selected cluster. A legend explains cone,
  clusters, corridors, walls, segment levels, and spawn/site. The score
  formula panel is rendered from the same constants the code scores
  with (42% cone exposure, 36% landing heat, 14% closest approach, 8%
  evidence; verdict bands 65/38/15; walkable rule overrides).
- Tiered round missions: Level 1 risk under 25, Level 2 under 15,
  Level 3 under 8, with points for low risk + short routes and progress
  in localStorage; the round timer is display-only. A player marker can
  walk the route (play/pause, reduced-motion aware), sound effects are
  WebAudio-generated and off by default, and a dismissible 1-2-3
  tutorial sits above the map. Map and controls fit one desktop
  screen with a sticky toolbar.
- Credibility split, stated on the page: cast clusters are real GRID
  data (aggregated); the landing cone is model inference; per-class
  range/angle priors are hand-set assumptions, not fitted models. The
  cone is clipped at the map edge when it projects past it (4 of 48
  clusters at 100% uncertainty), flagged on the map, and scoring uses
  the same clipped cone that is drawn.

## Data & license

Match data comes from the official starter repository
`cloud9esports/stl-hackathon-2026-grid-starter` (GRID event feeds + ability
supplements), which is **proprietary hackathon data**: usable only to build,
test, demonstrate, submit, and have judged a hackathon project; no
redistribution, no commercial use, never commit the data files to a project
repository.

This demo therefore bundles **no raw GRID records** — no player names, team
names, timestamps, or map assets. `data.js` contains only aggregated,
anonymized cast-cluster statistics as a small excerpt to demonstrate the
project. Sample pipeline: 4,001 casts sampled across 5 series → 2,905
classified and joined to the feed → 733 of those fall in the 48 bundled
clusters shown (the rest fall in smaller clusters not included in this
excerpt). Score weights and verdict bands are hand-set heuristics, not
fitted or calibrated against landing ground truth. The full build
should aggregate across more series and load GRID data from the official
starter repository rather than bundling it. These aggregated statistics are
included solely as the small excerpt reasonably necessary to demonstrate
the project (Section 4(b) of the data license in the
[starter repository](https://github.com/cloud9esports/stl-hackathon-2026-grid-starter));
cluster means over spatial bins cannot reconstruct any individual cast,
player, or match record.

The map is an original schematic, not a recreation of any game map. No
Riot, Cloud9, or JetBrains logos or assets are used. VALORANT is a
trademark of Riot Games, Inc. Match data is provided by GRID. This project
is not affiliated with or endorsed by Riot Games, Cloud9, or JetBrains.

## Status / honesty box

- Prototype MVP: five sampled series aggregated; class priors are hand-set
  starting points, not fitted throw models yet.
- No ground-truth landing data exists to claim accuracy against; validation
  path is cluster consistency plus fitting per-ability models to GRID
  damage events.
- JetBrains tooling: developed with a Junie CLI pass (JetBrains AI) on
  23 Dec 2026 — Junie added edge-case tests for the geometry/path helpers
  (22 → 27 tests), surfaced a wall-intersection bug where a route merely
  grazing a wall corner was flagged as crossing, and fixed it with strict
  interior interval clipping plus regression tests. All 27 tests pass
  (`node --test logic.test.js`). No WebStorm/Air usage is claimed.
- Public repository and GitHub Pages demo are live; Devpost project page,
  demo video, and final submission are still to come.

## License

MIT — see [LICENSE](LICENSE). The MIT license covers this project's code
only; the underlying GRID match data remains proprietary hackathon data
under its own terms (see Data & license above).
